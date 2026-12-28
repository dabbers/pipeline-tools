import Foundation
import JavaScriptCore
import Security

enum SharedAction {
    static func run(_ action: String, data: String, params: [String: String]) throws -> String {
        guard let context = JSContext(),
              let library = Bundle.main.url(forResource: "native-actions", withExtension: "js") else {
            throw PipelineError.failed("Missing local component library.")
        }
        // Limit this context to the input, tool parameters, and a bounded OS
        // random source for UUIDs and passwords. Never evaluate input as code.
        let random: @convention(block) (Int) -> String = { count in
            guard (1...65536).contains(count) else { return "" }
            var bytes = [UInt8](repeating: 0, count: count)
            guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return "" }
            return Data(bytes).base64EncodedString()
        }
        context.setObject(random, forKeyedSubscript: "nativeRandom" as NSString)
        context.evaluateScript(try String(contentsOf: library, encoding: .utf8))
        if let error = context.exception { throw PipelineError.failed(error.toString() ?? "Could not load action.") }
        context.objectForKeyedSubscript("runComponent")?.call(withArguments: [data, action, params])
        if let error = context.exception ?? context.objectForKeyedSubscript("failure"), !error.isUndefined {
            throw PipelineError.failed(error.toString() ?? "Component error.")
        }
        guard let result = context.objectForKeyedSubscript("output"), result.isString, let output = result.toString() else {
            throw PipelineError.failed("The local action returned no output.")
        }
        return output
    }
}
