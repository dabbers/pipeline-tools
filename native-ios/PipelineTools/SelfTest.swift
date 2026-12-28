#if DEBUG
import Foundation

/// Runs pipelines without the interface, for checking the tools from the command line:
/// `-selfTest <cases file> -selfAssets <folder> -selfOut <folder>`.
///
/// Each line of the cases file is `name | inputs | steps`. Inputs are file names in the assets
/// folder, `text:…` for typed text, or `@name` for the results of an earlier case, separated by
/// commas. Steps are separated by ` > `, each `tool.id key=value;key=value`.
enum SelfTest {
    @MainActor
    static func run(cases: String, assets: String, out: String, model: PipelineModel) async {
        let outFolder = URL(fileURLWithPath: out)
        try? FileManager.default.createDirectory(at: outFolder, withIntermediateDirectories: true)
        let log = outFolder.appendingPathComponent("results.txt")
        try? "".write(to: log, atomically: true, encoding: .utf8)
        func report(_ line: String) {
            print("SELFTEST \(line)")
            if let handle = try? FileHandle(forWritingTo: log) {
                _ = try? handle.seekToEnd()
                try? handle.write(contentsOf: Data((line + "\n").utf8))
                try? handle.close()
            }
        }

        let lines = ((try? String(contentsOfFile: cases, encoding: .utf8)) ?? "").components(separatedBy: "\n")
        for line in lines where !line.trimmingCharacters(in: .whitespaces).isEmpty && !line.hasPrefix("#") {
            let parts = line.components(separatedBy: " | ")
            guard parts.count == 3 else {
                report("BAD LINE \(line)")
                continue
            }
            let name = parts[0].trimmingCharacters(in: .whitespaces)
            let folder = outFolder.appendingPathComponent(name)
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

            var inputs: [PipeValue] = []
            for item in parts[1].components(separatedBy: ",").map({ $0.trimmingCharacters(in: .whitespaces) }) where !item.isEmpty {
                if item.hasPrefix("text:") {
                    inputs.append(.text(String(item.dropFirst(5)).replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\c", with: ",")))
                } else if item.hasPrefix("@") {
                    let source = outFolder.appendingPathComponent(String(item.dropFirst()))
                    let files = ((try? FileManager.default.contentsOfDirectory(at: source, includingPropertiesForKeys: nil)) ?? [])
                        .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
                    for file in files {
                        if let copy = try? Temp.copy(file) { inputs.append(.load(fileURL: copy)) }
                    }
                } else if let copy = try? Temp.copy(URL(fileURLWithPath: assets).appendingPathComponent(item)) {
                    inputs.append(.load(fileURL: copy))
                } else {
                    report("FAIL \(name) :: missing input \(item)")
                }
            }

            let steps = parts[2].components(separatedBy: " > ").map { text -> Step in
                let text = text.trimmingCharacters(in: .whitespaces)
                let space = text.firstIndex(of: " ") ?? text.endIndex
                var step = Step(toolID: String(text[..<space]))
                for pair in text[space...].components(separatedBy: ";") {
                    let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                    if kv.count == 2 { step[kv[0].trimmingCharacters(in: .whitespaces)] = String(kv[1]) }
                }
                return step
            }

            for step in steps where !step.password.isEmpty {
                let saved = try? JSONEncoder().encode(step)
                if saved?.range(of: Data(step.password.utf8)) != nil || step.pipeText.contains(step.password) ||
                    saved.flatMap({ try? JSONDecoder().decode(Step.self, from: $0) })?.password != "" {
                    report("FAIL \(name) :: password included in saved step or preview")
                }
                if step.toolID == "pdf.remove-password", let pdf = inputs.first {
                    var wrong = step
                    wrong.password += "-wrong"
                    do {
                        _ = try await PasswordPDF.run(wrong, on: pdf)
                        report("FAIL \(name) :: accepted incorrect password")
                    } catch {
                        report("PASS rejected wrong PDF password and excluded password from saved action")
                    }
                }
            }

            let issues = PipelineRunner.check(steps: steps, input: Set(inputs.map(\.type))).issues
            if !issues.isEmpty {
                report("CHECK \(name) :: \(issues.values.joined(separator: " / "))")
            }
            let started = Date()
            do {
                let results = try await PipelineRunner.run(steps: steps, inputs: inputs) { _ in }
                let named = PipelineModel.name(results, inputs: inputs, flow: name)
                report("PASS \(name) :: \(named.count) output(s) in \(String(format: "%.1f", Date().timeIntervalSince(started))) s")
                for (index, value) in named.enumerated() {
                    if let url = value.url {
                        try? FileManager.default.copyItem(at: url, to: folder.appendingPathComponent(url.lastPathComponent))
                        let facts = (try? await FileTools.run(Step(toolID: "file.info", params: ["format": "json"]), on: value, number: 1).text) ?? ""
                        report("    \(value.type.rawValue) " + facts.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: " "))
                    } else if let text = value.text {
                        try? text.write(to: folder.appendingPathComponent("output-\(index + 1).txt"), atomically: true, encoding: .utf8)
                        let shown = text.count > 400 ? text.prefix(400) + "…" : text[...]
                        report("    text (\(text.count) chars): " + shown.replacingOccurrences(of: "\n", with: "⏎"))
                    }
                }
            } catch {
                report("FAIL \(name) :: \(error.localizedDescription)")
            }
            inputs.compactMap(\.url).forEach { try? FileManager.default.removeItem(at: $0) }
        }
        if UserDefaults.standard.bool(forKey: "checkScreenImport") {
            do {
                let sample = URL(fileURLWithPath: assets).appendingPathComponent("clip.mp4")
                try await screenImport(sample, model: model)
                report("PASS screen import and discard using a fixture recording")
            } catch { report("FAIL screen import :: \(error.localizedDescription)") }
        }
        report("DONE")
    }
    // The simulator cannot provide a real ReplayKit permission and capture session.
    @MainActor private final class Fixture: ScreenSource {
        var available = true
        var interrupted: ((String) -> Void)?
        var sample: URL
        var last: URL?
        init(_ url: URL) { sample = url }
        func begin() async throws {
            guard available else { throw PipelineError.failed("Capture unavailable") }
        }
        func finish(at url: URL) async throws {
            last = url
            try FileManager.default.copyItem(at: sample, to: url)
        }
    }

    @MainActor private static func screenImport(_ url: URL, model: PipelineModel) async throws {
        let source = Fixture(url)
        let screen = ScreenRecording(source: source)
        model.clearInput()
        await screen.begin(in: model)
        guard screen.phase == .recording else { throw PipelineError.failed("Did not start") }
        await screen.finish(in: model, discard: true)
        guard let last = source.last, screen.phase == .idle, model.inputItems.isEmpty,
              !FileManager.default.fileExists(atPath: last.path) else { throw PipelineError.failed("Discard failed") }
        await screen.begin(in: model)
        await screen.finish(in: model)
        guard let item = model.inputItems.first, let movie = item.video,
              movie.duration > 0, item.thumbnail != nil, let path = item.value.url,
              try Data(contentsOf: path) == Data(contentsOf: url) else { throw PipelineError.failed("Video import failed") }
        model.clearInput()
        await screen.begin(in: model)
        source.interrupted?("Test interruption")
        guard model.errorMessage == "Test interruption", screen.phase == .idle else {
            throw PipelineError.failed("Interruption did not reset capture")
        }
        model.errorMessage = nil
    }
}
#endif
