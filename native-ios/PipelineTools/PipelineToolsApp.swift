import SwiftUI

@main
struct PipelineToolsApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = PipelineModel()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(model)
                .onOpenURL { url in
                    Task {
                        if url.isFileURL {
                            // "Open in Pipeline" from Files or another app.
                            await model.importFiles([url], shared: true)
                        } else {
                            await model.importFromInbox()
                        }
                    }
                }
                .onChange(of: scenePhase, initial: true) { _, phase in
                    // Also catches shares made while the app couldn't be opened directly.
                    if phase == .active { Task { await model.importFromInbox() } }
                }
                .task {
                    #if DEBUG
                    // Testing hooks:
                    // `-steps video.resize,video.compress -sampleInput /path/file -sampleText hello -autoRun YES`
                    let defaults = UserDefaults.standard
                    if let cases = defaults.string(forKey: "selfTest") {
                        await SelfTest.run(cases: cases, assets: defaults.string(forKey: "selfAssets") ?? "",
                                           out: defaults.string(forKey: "selfOut") ?? NSTemporaryDirectory(), model: model)
                        exit(0)
                    }
                    if let list = defaults.string(forKey: "steps") {
                        let steps = list.split(separator: ",").map { item -> Step in
                            // `tool.id:key=value:key=value`
                            let parts = item.split(separator: ":")
                            var step = Step(toolID: String(parts[0]))
                            for pair in parts.dropFirst() {
                                let kv = pair.split(separator: "=", maxSplits: 1)
                                if kv.count == 2 { step[String(kv[0])] = String(kv[1]) }
                            }
                            return step
                        }
                        model.upsertFlow(named: defaults.string(forKey: "saveFlow") ?? "Test", steps: steps)
                        if defaults.bool(forKey: "home") { model.path = [] }
                    }
                    if let text = defaults.string(forKey: "sampleText") {
                        model.usesTextInput = true
                        model.inputText = text
                    } else if let paths = defaults.string(forKey: "sampleInput") {
                        // Comma-separated for several inputs.
                        let copies = paths.split(separator: ",").compactMap { try? Temp.copy(URL(fileURLWithPath: String($0))) }
                        await model.setInput(fileURLs: copies)
                    }
                    if defaults.bool(forKey: "autoRun") { model.run() }
                    #endif
                }
        }
    }
}
