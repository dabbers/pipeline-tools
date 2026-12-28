import Foundation

/// What the share sheet needs to know about a saved flow.
struct FlowSummary: Codable, Identifiable {
    var id: UUID
    var name: String
    /// `resize 720p | compress medium hevc`
    var summary: String
}

/// The list of saved flows, kept where both the app and the share extension can read it.
enum FlowIndex {
    private static let flowsKey = "flows.index"
    private static let currentKey = "flows.current"
    private static let pendingKey = "inbox.flow"
    /// Chosen in the share sheet to run whatever pipeline the app has open.
    static let currentPipeline = "current"

    private static var defaults: UserDefaults? { UserDefaults(suiteName: SharedInbox.groupID) }

    static func write(_ flows: [FlowSummary], currentSummary: String) {
        defaults?.set(try? JSONEncoder().encode(flows), forKey: flowsKey)
        defaults?.set(currentSummary, forKey: currentKey)
    }

    static func read() -> (flows: [FlowSummary], currentSummary: String) {
        let flows = defaults?.data(forKey: flowsKey).flatMap { try? JSONDecoder().decode([FlowSummary].self, from: $0) }
        return (flows ?? [], defaults?.string(forKey: currentKey) ?? "")
    }

    /// The flow picked in the share sheet for the item waiting in the inbox.
    static var pendingFlow: String? {
        get { defaults?.string(forKey: pendingKey) }
        set { defaults?.set(newValue, forKey: pendingKey) }
    }
}
