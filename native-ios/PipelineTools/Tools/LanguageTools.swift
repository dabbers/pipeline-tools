import Foundation
import Translation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Summaries and rewrites from the language model built into the device. Nothing is sent anywhere.
enum LanguageTools {
    static func translate(_ text: String, from: String, to: String) async throws -> String {
        let results = try await translateParts([text], from: from, to: to)
        return results[0]
    }

    static func translateParts(_ strings: [String], from: String, to: String) async throws -> [String] {
        guard #available(iOS 26, macOS 26, *) else { throw PipelineError.failed("Translation needs iOS or macOS 26.") }
        guard !from.isEmpty, !to.isEmpty, !strings.isEmpty, strings.allSatisfy({ !$0.isEmpty }) else { throw PipelineError.failed("Enter text and both language codes.") }
        let source = Locale.Language(identifier: from)
        let target = Locale.Language(identifier: to)
        guard await LanguageAvailability().status(from: source, to: target) == .installed else {
            throw PipelineError.failed("This language pair isn't installed. Choose downloaded languages in system translation settings.")
        }
        let session = TranslationSession(installedSource: source, target: target)
        var results = [String]()
        for text in strings {
            try Task.checkCancellation()
            results.append(try await session.translate(text).targetText)
        }
        return results
    }

    static func run(instruction: String?, style: String, length: String, text: String, progress: @escaping @Sendable (Double) -> Void) async throws -> String {
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { throw PipelineError.failed("There is no text to work on.") }
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            return try await OnDevice.run(instruction: instruction, style: style, length: length, text: input, progress: progress)
        }
        #endif
        throw PipelineError.failed("This step needs Apple Intelligence, which requires iOS or macOS 26.")
    }
}

#if canImport(FoundationModels)
@available(iOS 26.0, macOS 26.0, *)
private enum OnDevice {
    static func run(instruction: String?, style: String, length: String, text: String, progress: @escaping @Sendable (Double) -> Void) async throws -> String {
        let model = SystemLanguageModel.default
        switch model.availability {
        case .available: break
        case .unavailable(.deviceNotEligible):
            throw PipelineError.failed("This device doesn't support Apple Intelligence, which this step needs.")
        case .unavailable(.appleIntelligenceNotEnabled):
            throw PipelineError.failed("Turn on Apple Intelligence in Settings to use this step.")
        case .unavailable(.modelNotReady):
            throw PipelineError.failed("The Apple Intelligence model is still downloading. Try again in a little while.")
        case .unavailable:
            throw PipelineError.failed("Apple Intelligence isn't available right now.")
        }
        // Roughly half of what the model can hold, leaving room for its answer.
        let budget = max(2000, min(model.contextSize, 16_000) * 3 / 2)

        if let instruction {
            let instruction = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !instruction.isEmpty else { throw PipelineError.failed("Tell this step what to do with the text.") }
            guard text.count <= budget else {
                throw PipelineError.failed(
                    "The text is too long for the on-device model (\(text.count.formatted()) characters; about \(budget.formatted()) fit). Summarize or cut it down first.")
            }
            return try await respond(
                instructions: "Follow the user's instruction using the text they give you. Reply with the result only: no introduction, no explanation.",
                prompt: "Instruction: \(instruction)\n\nText:\n\(text)")
        }

        let bullets = style == "bullets"
        let shape = switch (length, bullets) {
        case ("one-line", _): "in one sentence of at most 25 words"
        case ("detailed", true): "as up to ten bullet points, each starting with \"- \", keeping the important names and numbers"
        case ("detailed", false): "in a few paragraphs that cover every main point and keep the important names and numbers"
        case (_, true): "as three to five short bullet points, each starting with \"- \""
        default: "in two or three sentences, at most 70 words"
        }
        let ask = "Summarize the text \(shape). Be much shorter than the text. Use the language of the text. Reply with the summary only."

        // Long text is summarized piece by piece, then the pieces are summarized together.
        var pieces = chunks(text, limit: budget)
        var round = 0
        while pieces.count > 1, round < 4 {
            var notes: [String] = []
            for (index, piece) in pieces.enumerated() {
                if Task.isCancelled { throw PipelineError.cancelled }
                notes.append(try await respond(
                    instructions: "Summarize the part of a longer text you are given. Keep the important facts, names and numbers. Reply with the summary only.",
                    prompt: piece))
                progress((Double(round) + Double(index + 1) / Double(pieces.count)) / Double(round + 2))
            }
            pieces = chunks(notes.joined(separator: "\n\n"), limit: budget)
            round += 1
        }
        let summary = try await respond(instructions: ask, prompt: pieces.first ?? text)
        guard bullets, length != "one-line" else { return summary }
        // The model's bullets come back in mixed styles ("- -", "•", "*"); make them uniform.
        return summary.components(separatedBy: "\n").compactMap { line -> String? in
            let item = line.drop { "-*•–· \t".contains($0) }.trimmingCharacters(in: .whitespaces)
            return item.isEmpty ? nil : "- \(item)"
        }.joined(separator: "\n")
    }

    private static func respond(instructions: String, prompt: String) async throws -> String {
        do {
            // A fresh session each time: earlier pieces must not use up the model's memory.
            let session = LanguageModelSession(instructions: instructions)
            return try await session.respond(to: prompt).content.trimmingCharacters(in: .whitespacesAndNewlines)
        } catch {
            let detail = String(describing: error).lowercased()
            if detail.contains("contextsize") || detail.contains("contextwindow") {
                throw PipelineError.failed("The text is too long for the on-device model. Summarize or cut it down first.")
            }
            if detail.contains("guardrail") || detail.contains("refusal") {
                throw PipelineError.failed("The on-device model declined to work on this text.")
            }
            if detail.contains("unsupportedlanguage") {
                throw PipelineError.failed("The on-device model doesn't support the language of this text.")
            }
            throw PipelineError.failed("The on-device model failed: \(error.localizedDescription)")
        }
    }

    /// Cuts text into pieces of at most `limit` characters, at paragraph or sentence ends where possible.
    static func chunks(_ text: String, limit: Int) -> [String] {
        var pieces: [String] = []
        var current = ""
        func add(_ part: Substring) {
            if current.count + part.count > limit, !current.isEmpty {
                pieces.append(current)
                current = ""
            }
            current += part
        }
        for paragraph in text.split(separator: "\n", omittingEmptySubsequences: false) {
            var rest = paragraph[...]
            // A single paragraph longer than the limit is cut at sentence ends, or anywhere as a last resort.
            while rest.count > limit {
                let window = rest.prefix(limit)
                let cut = window.lastIndex(where: { ".!?。".contains($0) }).map { rest.index(after: $0) } ?? window.endIndex
                add(rest[..<cut])
                rest = rest[cut...]
            }
            add(rest + "\n")
        }
        if !current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { pieces.append(current) }
        return pieces
    }
}
#endif
