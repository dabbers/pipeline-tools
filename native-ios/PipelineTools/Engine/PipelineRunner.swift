import Foundation

enum PipelineRunner {
    /// Follows the data types through the steps and reports any step that can't
    /// accept what reaches it. `input` is empty when no input is chosen yet.
    static func check(steps: [Step], input: Set<DataType>) -> (issues: [UUID: String], output: DataType?) {
        var issues: [UUID: String] = [:]
        var current = input
        for step in steps {
            guard let tool = step.tool else {
                issues[step.id] = "This tool isn't available in the app."
                current = []
                continue
            }
            if let type = DataType.allCases.first(where: { current.contains($0) && !tool.inputs.contains($0) }) {
                issues[step.id] = "Needs \(describe(tool.inputs)), but receives \(type.noun)."
            }
            if ToolRegistry.variableOutput.contains(step.toolID) {
                // What comes out depends on the file, so later steps can't be checked ahead of time.
                current = []
            } else if !ToolRegistry.passthrough.contains(step.toolID) {
                current = [tool.output]
            }
        }
        return (issues, current.count == 1 ? current.first : nil)
    }

    static func describe(_ types: Set<DataType>) -> String {
        if types == DataType.all { return "any input" }
        let names = DataType.allCases.filter(types.contains).map(\.noun)
        return names.count > 2 ? "a file" : names.joined(separator: " or ")
    }

    /// Runs every step in order. Each input goes through the steps on its own until a
    /// combining step (such as `pdf create`) merges them into one; a splitting step (such
    /// as `pdf split`) turns one into several. Consecutive video-to-video steps are folded
    /// into one encode.
    static func run(steps: [Step], inputs: [PipeValue],
                    progress: @escaping @Sendable (Double) -> Void) async throws -> [PipeValue] {
        var values: [PipeValue] = inputs.isEmpty && steps.first?.generatesText == true ? [.text("")] : inputs
        var intermediates: [URL] = []
        let count = Double(steps.count)
        var index = 0

        do {
            while index < steps.count {
                if Task.isCancelled { throw PipelineError.cancelled }
                let step = steps[index]
                guard let tool = step.tool else { throw PipelineError.failed("Unknown tool \(step.toolID).") }
                if let wrong = values.first(where: { !tool.inputs.contains($0.type) }) {
                    throw PipelineError.failed(
                        "Step \(index + 1) (\(tool.name)) needs \(describe(tool.inputs)), but receives \(wrong.type.noun).")
                }

                var next = index + 1
                var results: [PipeValue] = []
                let first = Double(index)
                if ToolRegistry.combining.contains(step.toolID) {
                    var result = try await combine(step, values) { fraction in progress((first + fraction) / count) }
                    // Named after the first input unless the step chose a name.
                    if result.title == nil, let lead = values.first { result = result.titled(lead.stem, exact: lead.keepsName) }
                    results = [result]
                } else {
                    let foldable = ToolRegistry.foldable.contains(step.toolID)
                    if foldable {
                        while next < steps.count, ToolRegistry.foldable.contains(steps[next].toolID) { next += 1 }
                    }
                    let (span, total) = (Double(next - index), Double(values.count))
                    for (number, value) in values.enumerated() {
                        if Task.isCancelled { throw PipelineError.cancelled }
                        let done = Double(number)
                        let report: @Sendable (Double) -> Void = { fraction in
                            progress((first + (done + min(1, fraction)) / total * span) / count)
                        }
                        var produced: [PipeValue]
                        if foldable, let url = value.url {
                            let info = try await VideoInfo.load(url: url, thumbnail: false)
                            let plan = try TranscodePlan(steps: Array(steps[index..<next]), info: info)
                            produced = [.file(try await VideoTranscoder.run(info: info, plan: plan, progress: report), type: .video)]
                        } else {
                            produced = try await perform(step, tool: tool, on: value, number: number + 1, progress: report)
                        }
                        for position in produced.indices where produced[position].title == nil {
                            // Results keep the name of what they were made from.
                            produced[position] = produced[position].titled(value.stem, exact: value.keepsName)
                        }
                        results += produced
                        intermediates.append(contentsOf: produced.compactMap(\.url))
                        report(1)
                    }
                }

                intermediates.append(contentsOf: results.compactMap(\.url))
                // Every step promises a type (that is what lets the editor check a flow before it
                // runs); hold it to that, so a broken promise stops here instead of confusing a later step.
                let promised: DataType? = ToolRegistry.variableOutput.contains(step.toolID) ? nil
                    : ToolRegistry.passthrough.contains(step.toolID) ? values.first?.type : tool.output
                if let promised, let wrong = results.first(where: { $0.type != promised }) {
                    throw PipelineError.failed(
                        "Step \(index + 1) (\(tool.name)) should give \(promised.noun) but gave \(wrong.type.noun). This is a bug in the app.")
                }
                values = results
                index = next
                progress(Double(index) / count)
            }
        } catch {
            intermediates.forEach { try? FileManager.default.removeItem(at: $0) }
            throw error
        }

        // Keep only the final files.
        let final = Set(values.compactMap(\.url))
        for url in Set(intermediates) where !final.contains(url) {
            try? FileManager.default.removeItem(at: url)
        }
        return values
    }

    private static func combine(_ step: Step, _ values: [PipeValue],
                                progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        switch step.toolID {
        case "pdf.create": try PDFTools.combine(step, values)
        case "image.stack": try ImageTools.stack(step, values)
        case "image.join": try ImageTools.join(step, values)
        case "image.make-gif": try ImageTools.makeGIF(step, values)
        case "video.join": try await VideoTools.join(step, values, progress: progress)
        case "audio.join": try await AudioTools.join(step, values, progress: progress)
        case "file.duplicates", "file.storage": try FileTools.report(step, values)
        case "file.zip": try FileTools.zip(step, values)
        default: throw PipelineError.failed("Unknown tool \(step.toolID).")
        }
    }

    private static func perform(_ step: Step, tool: Tool, on value: PipeValue, number: Int,
                                progress: @escaping @Sendable (Double) -> Void) async throws -> [PipeValue] {
        switch step.toolID {
        case "video.frames": return try await VideoTools.frames(step, value, progress: progress)
        case "pdf.add-password", "pdf.remove-password": return [try await PasswordPDF.run(step, on: value)]
        case "pdf.split": return try PDFTools.split(step, value)
        case "pdf.to-images": return try PDFTools.images(step, value)
        case "file.unzip": return try FileTools.unzip(value)
        default: break
        }
        switch tool.category {
        case .video: return [try await VideoTools.run(step, on: value, progress: progress)]
        case .audio: return [try await AudioTools.run(step, on: value, progress: progress)]
        case .image: return [try ImageTools.run(step, on: value)]
        case .pdf: return [try PDFTools.run(step, on: value)]
        case .text: return [try await TextTools.run(step, on: value, progress: progress)]
        case .file: return [try await FileTools.run(step, on: value, number: number)]
        }
    }
}
