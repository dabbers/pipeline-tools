import Foundation
import FoundationModels
import Speech

@main
struct AppleCommand {
    static func main() async {
        do {
            guard CommandLine.arguments.count == 2 else { throw PipelineError.failed("Expected an action.") }
            let action = CommandLine.arguments[1]
            if action == "capabilities" {
                var features = ["vision"]
                if #available(macOS 26, *) {
                    features.append("translation")
                    if SystemLanguageModel.default.isAvailable { features.append("language") }
                    if SpeechTranscriber.isAvailable, !(await SpeechTranscriber.installedLocales).isEmpty {
                        features.append("speech")
                    }
                }
                print(features.joined(separator: ","))
                return
            }
            let data = try await process(action)
            try data.write(to: URL(fileURLWithPath: "result"), options: .atomic)
        } catch {
            FileHandle.standardError.write(Data(error.localizedDescription.utf8))
            exit(1)
        }
    }

    static func process(_ action: String) async throws -> Data {
        let input = URL(fileURLWithPath: "source0")
        if ["ocr", "blur-faces", "pixelate-faces", "block-faces", "scan-page", "scan-gray",
            "remove-background", "background-white", "background-black"].contains(action) {
            return try VisionTools.process(action, data: Data(contentsOf: input))
        }
        let params = try JSONDecoder().decode([String:String].self, from: Data(contentsOf: URL(fileURLWithPath: "params.json")))
        if action == "transcribe", #available(macOS 26, *) {
            let transcript = try await SpeechTools.transcribe(URL(fileURLWithPath: "audio.wav"),
                language: params["language"] ?? "en-US", format: params["format"] ?? "text")
            return Data(transcript.utf8)
        }
        let text = try String(contentsOf: input, encoding: .utf8)
        switch action {
        case "translate":
            if params["batch"] == "yes" {
                let parts = try JSONDecoder().decode([String].self, from: Data(text.utf8))
                return try await JSONEncoder().encode(LanguageTools.translateParts(parts, from: params["from"] ?? "", to: params["to"] ?? ""))
            }
            return Data(try await LanguageTools.translate(text, from: params["from"] ?? "", to: params["to"] ?? "").utf8)
        case "abstract", "answer":
            let output = try await LanguageTools.run(instruction: action == "answer" ? params["question"] ?? "" : nil,
                style: params["style"] ?? "paragraph", length: params["length"] ?? "short", text: text, progress: { _ in })
            return Data(output.utf8)
        default:
            throw PipelineError.failed("Unsupported Apple action.")
        }
    }
}
