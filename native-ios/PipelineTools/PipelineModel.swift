import ImageIO
import Photos
import SwiftUI
import UniformTypeIdentifiers

/// One file (or piece of text) waiting to go through the pipeline.
struct InputItem: Identifiable {
    let id = UUID()
    let value: PipeValue
    var video: VideoInfo?
    var thumbnail: UIImage?
}

struct PipelineOutput: Identifiable {
    let id = UUID()
    let values: [PipeValue]
    /// Set when the only output is a video.
    let video: VideoInfo?
    let inputBytes: Int64
    let inputTypes: Set<DataType>
    let elapsed: Double

    var bytes: Int64 { values.reduce(0) { $0 + $1.byteCount } }

    /// How much smaller the output is, when comparing like with like.
    var savedFraction: Double? {
        guard inputTypes.count == 1, let type = inputTypes.first, type != .text, inputBytes > 0,
              values.allSatisfy({ $0.type == type }) else { return nil }
        return 1 - Double(bytes) / Double(inputBytes)
    }
}

/// A named pipeline, saved to run again from the app or the share sheet.
struct SavedFlow: Identifiable, Codable {
    var id = UUID()
    var name: String
    var steps: [Step]
    /// Index into `FlowStyle.colors`.
    var color: Int?
    var symbol: String?
    /// A shortcut to run with the results after the flow finishes in the app.
    var thenShortcut: String?
}

@MainActor
@Observable
final class PipelineModel {
    private static let stepsKey = "pipeline.steps"
    private static let autoRunKey = "pipeline.autoRunShared"
    nonisolated private static let flowsKey = "pipeline.flows"

    /// The steps of the open flow. Edits are saved into the flow straight away.
    var steps: [Step] = [] { didSet { syncCurrentFlow() } }
    /// Every flow, shown on the home screen and in the share sheet.
    var flows: [SavedFlow] { didSet { saveFlows() } }
    private(set) var currentFlowID: UUID?
    /// Navigation: the flow open in the editor, if any.
    var path: [UUID] = []
    /// Set when a flow was started without input; the editor then offers the sources.
    var askForInput = false
    var runWhenInputArrives = false
    /// Run the pipeline as soon as something is shared into the app.
    var autoRunShared: Bool { didSet { UserDefaults.standard.set(autoRunShared, forKey: Self.autoRunKey) } }

    var usesTextInput = false
    var inputText = ""
    private(set) var inputItems: [InputItem] = []

    var isLoading = false
    var progress: Double?
    var output: PipelineOutput?
    var errorMessage: String?

    private var runTask: Task<Void, Never>?

    init() {
        let defaults = UserDefaults.standard
        var saved = defaults.data(forKey: Self.flowsKey).flatMap { try? JSONDecoder().decode([SavedFlow].self, from: $0) } ?? []
        if saved.isEmpty {
            // First launch of this version: keep the earlier single pipeline, or start with examples.
            if let data = defaults.data(forKey: Self.stepsKey),
               let steps = try? JSONDecoder().decode([Step].self, from: data), !steps.isEmpty {
                saved = [SavedFlow(name: "My Pipeline", steps: steps, color: 0)]
            } else {
                saved = [
                    SavedFlow(name: "Compress Video", steps: [Step(toolID: "video.compress")], color: 0),
                    SavedFlow(name: "Images to PDF", steps: [Step(toolID: "pdf.create")], color: 5),
                ]
            }
        }
        flows = saved
        autoRunShared = defaults.object(forKey: Self.autoRunKey) as? Bool ?? true
        Temp.purge()
        saveFlows()
    }

    // MARK: Derived state

    var isRunning: Bool { progress != nil }

    /// Everything that will go through the pipeline, in order.
    var inputs: [PipeValue] {
        usesTextInput ? (inputText.isEmpty ? [] : [.text(inputText)]) : inputItems.map(\.value)
    }

    var inputTypes: Set<DataType> { usesTextInput ? [.text] : Set(inputItems.map(\.value.type)) }

    /// Details of the input when it is a single video.
    var inputVideo: VideoInfo? {
        !usesTextInput && inputItems.count == 1 ? inputItems[0].video : nil
    }

    var check: (issues: [UUID: String], output: DataType?) {
        PipelineRunner.check(steps: steps, input: inputTypes)
    }

    var needsInput: Bool { inputs.isEmpty && steps.first?.generatesText != true }
    var canRun: Bool { !needsInput && !steps.isEmpty && check.issues.isEmpty && !isRunning }

    /// The step, if any, that merges several inputs into one result.
    var combiningStep: Step? { steps.first { ToolRegistry.combining.contains($0.toolID) } }

    /// `video | resize 720p | compress medium hevc`
    var pipeText: String {
        let types = inputTypes
        let head: String
        if inputs.count > 1 {
            head = "\(inputs.count) " + (types.count == 1 ? "\(types.first!.rawValue)s" : "files")
        } else {
            head = types.first?.rawValue ?? "input"
        }
        return ([head] + steps.map(\.pipeText)).joined(separator: " | ")
    }

    /// What the first step wants, shown before any input is chosen.
    /// What the first step accepts; anything, before there are steps.
    var acceptedInput: Set<DataType> { steps.first?.tool?.inputs ?? DataType.all }
    var acceptsText: Bool { acceptedInput.contains(.text) }
    var acceptsFiles: Bool { !acceptedInput.subtracting([.text]).isEmpty }
    func accepts(any types: Set<DataType>) -> Bool { !acceptedInput.isDisjoint(with: types) }

    /// Switches between File and Text to match what the first step takes. Leaves an input
    /// that's already there alone; the flow check points out the mismatch instead.
    func alignInputMode() {
        guard inputs.isEmpty else { return }
        if usesTextInput, !acceptsText { usesTextInput = false }
        else if !usesTextInput, !acceptsFiles { usesTextInput = true }
    }

    /// File types to offer in the Files browser, matching how inputs are classified.
    var importableTypes: [UTType] {
        let accepted = acceptedInput
        if accepted.contains(.binary) { return [.item] }
        var types: [UTType] = []
        if accepted.contains(.video) { types += [.movie, .video] }
        if accepted.contains(.image) { types.append(.image) }
        if accepted.contains(.audio) { types.append(.audio) }
        if accepted.contains(.pdf) { types.append(.pdf) }
        if accepted.contains(.text) { types += [.text, .json, .xml] }
        return types.isEmpty ? [.item] : types
    }

    var expectedInput: String? {
        steps.first?.tool.map { PipelineRunner.describe($0.inputs) }
    }

    /// Size estimate, available when the whole pipeline is one video encode.
    var videoPlan: Result<TranscodePlan, Error>? {
        guard let inputVideo, !steps.isEmpty,
              steps.allSatisfy({ ToolRegistry.foldable.contains($0.toolID) }) else { return nil }
        return Result { try TranscodePlan(steps: steps, info: inputVideo) }
    }

    // MARK: Flows

    var currentFlow: SavedFlow? { flows.first { $0.id == currentFlowID } }

    func add(_ tool: Tool) {
        steps.append(Step(toolID: tool.id))
    }

    /// Opens a flow for editing and running.
    func open(_ flow: SavedFlow) {
        currentFlowID = flow.id
        steps = flow.steps
        discardOutput()
        if path != [flow.id] { path = [flow.id] }
    }

    /// The play button on a flow's card: run it on the current input, or ask for one first.
    func play(_ flow: SavedFlow) {
        open(flow)
        if !check.issues.isEmpty { clearInput() } // the input on hand doesn't suit this flow
        if canRun {
            run()
        } else if !steps.isEmpty {
            runWhenInputArrives = true
            askForInput = true
        }
    }

    func newFlow() {
        var name = "New Flow"
        var number = 2
        while flows.contains(where: { $0.name == name }) {
            name = "New Flow \(number)"
            number += 1
        }
        let flow = SavedFlow(name: name, steps: [], color: flows.count % FlowStyle.colors.count)
        flows.append(flow)
        open(flow)
    }

    func rename(_ id: UUID, to name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, let index = flows.firstIndex(where: { $0.id == id }) else { return }
        flows[index].name = name
    }

    func setThenShortcut(_ name: String, for id: UUID) {
        guard let index = flows.firstIndex(where: { $0.id == id }) else { return }
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        flows[index].thenShortcut = name.isEmpty ? nil : name
    }

    func setColor(_ color: Int, for id: UUID) {
        guard let index = flows.firstIndex(where: { $0.id == id }) else { return }
        flows[index].color = color
    }

    func duplicate(_ flow: SavedFlow) {
        guard let index = flows.firstIndex(where: { $0.id == flow.id }) else { return }
        flows.insert(SavedFlow(name: flow.name + " Copy", steps: flow.steps, color: flow.color, symbol: flow.symbol),
                     at: index + 1)
    }

    func delete(_ flow: SavedFlow) {
        if flow.id == currentFlowID {
            currentFlowID = nil
            steps = []
            path = []
            discardOutput()
        }
        flows.removeAll { $0.id == flow.id }
    }

    /// Creates or replaces a flow by name and opens it.
    func upsertFlow(named name: String, steps: [Step]) {
        if let index = flows.firstIndex(where: { $0.name == name }) {
            flows[index].steps = steps
        } else {
            flows.append(SavedFlow(name: name, steps: steps, color: flows.count % FlowStyle.colors.count))
        }
        if let flow = flows.first(where: { $0.name == name }) { open(flow) }
    }

    /// Keeps the open flow in step with edits; flows save themselves.
    private func syncCurrentFlow() {
        guard let index = flows.firstIndex(where: { $0.id == currentFlowID }) else { return }
        var saved = steps
        for i in saved.indices where !saved[i].password.isEmpty { saved[i].password = "" }
        if flows[index].steps != saved { flows[index].steps = saved }
    }

    private func saveFlows() {
        if let data = try? JSONEncoder().encode(flows) {
            UserDefaults.standard.set(data, forKey: Self.flowsKey)
        }
        FlowIndex.write(flows.map { FlowSummary(id: $0.id, name: $0.name, summary: Self.summary($0.steps)) },
                        currentSummary: "")
        // Siri and Spotlight learn the flow names for "Run … in Pipeline".
        PipelineShortcuts.updateAppShortcutParameters()
    }

    /// The saved flows, read straight from storage, for Shortcuts actions that run without the interface.
    nonisolated static func storedFlows() -> [SavedFlow] {
        UserDefaults.standard.data(forKey: flowsKey).flatMap { try? JSONDecoder().decode([SavedFlow].self, from: $0) } ?? []
    }

    nonisolated static func summary(_ steps: [Step]) -> String {
        steps.map(\.pipeText).joined(separator: " | ")
    }

    func useText(_ text: String) {
        discardInput()
        discardOutput()
        usesTextInput = true
        inputText = text
        let wanted = runWhenInputArrives
        runWhenInputArrives = false
        if wanted, canRun { run() }
    }

    // MARK: Input

    func setInput(fileURL: URL, shared: Bool = false) async {
        await setInput(fileURLs: [fileURL], shared: shared)
    }

    /// Takes ownership of files already in the app's temp directory.
    /// `append` adds them to the current inputs instead of replacing them.
    func setInput(fileURLs: [URL], shared: Bool = false, alwaysRun: Bool = false, append: Bool = false) async {
        guard !fileURLs.isEmpty else { return }
        isLoading = true
        defer { isLoading = false }
        let values = fileURLs.map(PipeValue.load)
        let adding = append && !usesTextInput && !inputItems.isEmpty
        if !adding { discardInput() }
        discardOutput()

        if !adding, values.count == 1, values[0].type == .text {
            usesTextInput = true
            inputText = values[0].text ?? ""
            try? FileManager.default.removeItem(at: fileURLs[0])
        } else {
            usesTextInput = false
            for (value, url) in zip(values, fileURLs) {
                var item = InputItem(value: value)
                switch value.type {
                case .video:
                    item.video = try? await VideoInfo.load(url: url)
                    item.thumbnail = item.video?.thumbnail
                case .image:
                    item.thumbnail = Self.thumbnail(of: url)
                case .text:
                    try? FileManager.default.removeItem(at: url) // already read into memory
                default: break
                }
                inputItems.append(item)
            }
        }
        let wanted = runWhenInputArrives
        runWhenInputArrives = false
        if (shared && (autoRunShared || alwaysRun)) || wanted, canRun { run() }
    }

    /// Copies files from outside the app (Files, "Open in") and uses them as input.
    func importFiles(_ urls: [URL], shared: Bool = false, append: Bool = false) async {
        var copies: [URL] = []
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                copies.append(try Temp.copy(url))
            } catch {
                errorMessage = error.localizedDescription
            }
        }
        await setInput(fileURLs: copies, shared: shared, append: append)
    }

    /// Picks up whatever the share extension left for the app.
    func importFromInbox() async {
        let shared = SharedInbox.all()
        guard !isRunning, !shared.isEmpty else { return }
        do {
            // The extension numbers the files to keep their order.
            let copies = try shared.map { url in
                try Temp.copy(url, named: url.lastPathComponent.replacingOccurrences(
                    of: #"^\d{2,}-"#, with: "", options: .regularExpression))
            }
            SharedInbox.clear()
            // A flow picked in the share sheet replaces the pipeline and always runs.
            let picked = FlowIndex.pendingFlow.flatMap { id in flows.first { $0.id.uuidString == id } }
            FlowIndex.pendingFlow = nil
            if let picked { open(picked) }
            await setInput(fileURLs: copies, shared: true, alwaysRun: picked != nil)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func fetch(_ address: String) async {
        guard let url = URL(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
            errorMessage = "Enter a web address starting with http:// or https://."
            return
        }
        isLoading = true
        do {
            let (downloaded, response) = try await URLSession.shared.download(from: url)
            if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                throw PipelineError.failed("The server answered with status \(http.statusCode).")
            }
            let name = response.suggestedFilename ?? url.lastPathComponent
            let named = FileManager.default.temporaryDirectory
                .appendingPathComponent("input-\(UUID().uuidString.prefix(8))-\(name.isEmpty ? "download" : name)")
            try FileManager.default.moveItem(at: downloaded, to: named)
            await setInput(fileURLs: [named], append: true)
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }

    func clearInput() {
        discardInput()
        inputText = ""
    }

    func removeInputs(at offsets: IndexSet) {
        for index in offsets { delete(inputItems[index]) }
        inputItems.remove(atOffsets: offsets)
    }

    func moveInputs(from source: IndexSet, to destination: Int) {
        inputItems.move(fromOffsets: source, toOffset: destination)
    }

    func useOutputAsInput() {
        guard let values = output?.values, !values.isEmpty else { return }
        output = nil // keep the files: they become the input
        discardInput()
        if values.allSatisfy({ $0.text != nil }) {
            usesTextInput = true
            inputText = values.compactMap(\.text).joined(separator: "\n")
        } else {
            Task { await setInput(fileURLs: values.compactMap(\.url)) }
        }
    }

    // MARK: Running

    func run() {
        guard canRun else { return }
        let steps = steps
        for i in self.steps.indices where !self.steps[i].password.isEmpty { self.steps[i].password = "" }
        let inputs = inputs
        progress = 0
        runTask = Task {
            let started = Date()
            do {
                let results = try await PipelineRunner.run(steps: steps, inputs: inputs) { fraction in
                    Task { @MainActor [weak self] in
                        if self?.progress != nil { self?.progress = fraction }
                    }
                }
                let values = Self.name(results, inputs: inputs, flow: currentFlow?.name)
                var video: VideoInfo?
                if values.count == 1, values[0].type == .video, let url = values[0].url {
                    video = try? await VideoInfo.load(url: url)
                }
                discardOutput()
                output = PipelineOutput(values: values, video: video,
                                        inputBytes: inputs.reduce(0) { $0 + $1.byteCount },
                                        inputTypes: Set(inputs.map(\.type)), elapsed: Date().timeIntervalSince(started))
                if let shortcut = currentFlow?.thenShortcut { handOff(values, to: shortcut) }
            } catch PipelineError.cancelled {
            } catch {
                errorMessage = error.localizedDescription
            }
            progress = nil
        }
    }

    /// Opens Shortcuts and runs the named shortcut with the results: text goes along directly,
    /// files go by way of the clipboard, which is how Shortcuts takes input from another app.
    private func handOff(_ values: [PipeValue], to shortcut: String) {
        var items = [URLQueryItem(name: "name", value: shortcut)]
        if values.allSatisfy({ $0.type == .text }) {
            items += [URLQueryItem(name: "input", value: "text"),
                      URLQueryItem(name: "text", value: values.compactMap(\.text).joined(separator: "\n"))]
        } else {
            UIPasteboard.general.setItems(values.compactMap { value -> [String: Any]? in
                if let text = value.text { return [UTType.utf8PlainText.identifier: text] }
                guard let url = value.url, let data = try? Data(contentsOf: url),
                      let type = UTType(filenameExtension: url.pathExtension) else { return nil }
                return [type.identifier: data]
            })
            items.append(URLQueryItem(name: "input", value: "clipboard"))
        }
        var link = URLComponents(string: "shortcuts://run-shortcut")!
        link.queryItems = items
        if let url = link.url { UIApplication.shared.open(url) }
    }

    /// Gives each finished file a readable name: the one a step chose, or the input's name
    /// with `-pipeline` added so it can't be mistaken for the original.
    nonisolated static func name(_ results: [PipeValue], inputs: [PipeValue], flow: String?) -> [PipeValue] {
        let inputURLs = Set(inputs.compactMap(\.url))
        var used: [String: Int] = [:]
        return results.map { value in
            guard var url = value.url else { return value }
            // A file that is still the untouched input is copied, never moved.
            if inputURLs.contains(url), let copy = try? Temp.link(url) { url = copy }
            var stem = value.keepsName ? value.stem : "\(value.stem)-pipeline"
            // Text has no file name to build on, so the flow lends its own.
            if !value.keepsName, value.stem == "output", let flow, !flow.isEmpty { stem = flow }
            let key = "\(stem).\(url.pathExtension)".lowercased()
            used[key, default: 0] += 1
            if let count = used[key], count > 1 { stem += " \(count)" }
            guard let named = try? Temp.finish(url, named: stem) else { return value }
            var result = PipeValue.file(named, type: value.type)
            result.title = value.title
            return result
        }
    }

    func cancel() {
        runTask?.cancel()
    }

    func discardOutput() {
        let inputURLs = Set(inputItems.compactMap(\.value.url))
        for url in output?.values.compactMap(\.url) ?? [] where !inputURLs.contains(url) {
            // Finished outputs live in their own `output-…` folder.
            let folder = url.deletingLastPathComponent()
            try? FileManager.default.removeItem(at: folder.lastPathComponent.hasPrefix("output-") ? folder : url)
        }
        output = nil
    }

    /// Saves images and videos to the photo library. Returns whether all of them were saved.
    func saveToPhotos(_ values: [PipeValue]) async -> Bool {
        guard await PHPhotoLibrary.requestAuthorization(for: .addOnly) != .denied else {
            errorMessage = "Photo library access is turned off for this app in Settings."
            return false
        }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                for value in values {
                    guard let url = value.url else { continue }
                    if value.type == .video {
                        PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
                    } else {
                        PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
                    }
                }
            }
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    private func discardInput() {
        inputItems.forEach(delete)
        inputItems = []
    }

    private func delete(_ item: InputItem) {
        // Only delete copies the app made; never a file it was pointed at directly.
        let outputURLs = Set(output?.values.compactMap(\.url) ?? [])
        if let url = item.value.url, Temp.isTemp(url), !outputURLs.contains(url) {
            let folder = url.deletingLastPathComponent()
            try? FileManager.default.removeItem(at: folder.lastPathComponent.hasPrefix("output-") ? folder : url)
        }
    }

    private static func thumbnail(of url: URL) -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 480,
              ] as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}
