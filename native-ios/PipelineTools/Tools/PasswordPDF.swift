import Foundation
import WebKit

enum PasswordPDF {
    static func run(_ step: Step, on value: PipeValue) async throws -> PipeValue {
        guard let url = value.url, !step.password.isEmpty else {
            throw PipelineError.failed("Enter the PDF password in the editor. Passwords aren’t saved in flows.")
        }
        let input = try Data(contentsOf: url, options: .mappedIfSafe)
        guard input.count <= 32 * 1024 * 1024 else {
            throw PipelineError.failed("Password operations are limited to 32 MiB.")
        }
        let result = try await process(input.base64EncodedString(), password: step.password, decrypt: step.toolID == "pdf.remove-password")
        try Task.checkCancellation()
        guard let bytes = Data(base64Encoded: result), bytes.starts(with: Data("%PDF-".utf8)) else {
            throw PipelineError.failed("Invalid PDF result.")
        }
        let target = Temp.url(ext: "pdf")
        try bytes.write(to: target, options: .atomic)
        return .file(target, type: .pdf)
    }

    @MainActor
    private static func process(_ input: String, password: String, decrypt: Bool) async throws -> String {
        guard let library = Bundle.main.url(forResource: "ios-password", withExtension: "js") else {
            throw PipelineError.failed("Missing PDF password component.")
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        let source = try String(contentsOf: library, encoding: .utf8)
        do {
            let output = try await view.callAsyncJavaScript(
                source + "\nreturn await globalThis.processPDF(inputPDF, passphrase, decryptPDF);",
                arguments: ["inputPDF": input, "passphrase": password, "decryptPDF": decrypt],
                in: nil, contentWorld: .defaultClient)
            guard let result = output as? String else { throw PipelineError.failed("No PDF output.") }
            return result
        } catch {
            throw PipelineError.failed("PDF operation failed. Check the file and password.")
        }
    }
}
