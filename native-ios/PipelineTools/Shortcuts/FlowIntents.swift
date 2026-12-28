import AppIntents
import UniformTypeIdentifiers

/// A saved flow, as Shortcuts sees it.
struct FlowEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Flow"
    static let defaultQuery = FlowQuery()

    let id: UUID
    let name: String
    let summary: String

    init(_ flow: SavedFlow) {
        id = flow.id
        name = flow.name
        summary = PipelineModel.summary(flow.steps)
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: summary.isEmpty ? nil : "\(summary)")
    }
}

struct FlowQuery: EntityStringQuery {
    func entities(for identifiers: [UUID]) async throws -> [FlowEntity] {
        PipelineModel.storedFlows().filter { identifiers.contains($0.id) }.map(FlowEntity.init)
    }

    func suggestedEntities() async throws -> [FlowEntity] {
        PipelineModel.storedFlows().map(FlowEntity.init)
    }

    func entities(matching string: String) async throws -> [FlowEntity] {
        PipelineModel.storedFlows().filter { $0.name.localizedCaseInsensitiveContains(string) }.map(FlowEntity.init)
    }
}

/// Runs a saved flow from Shortcuts, without opening the app, and hands back what it made.
struct RunFlowIntent: AppIntent, ProgressReportingIntent {
    static let title: LocalizedStringResource = "Run Flow"
    static let description = IntentDescription(
        "Runs a Pipeline flow on files or text, entirely on this device, and returns the results as files.",
        categoryName: "Flows")
    static let openAppWhenRun = false

    @Parameter(title: "Flow")
    var flow: FlowEntity

    @Parameter(title: "Files", supportedTypeIdentifiers: ["public.item"])
    var files: [IntentFile]?

    @Parameter(title: "Text", inputOptions: String.IntentInputOptions(multiline: true))
    var text: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Run \(\.$flow) on \(\.$files)") {
            \.$text
        }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> {
        guard let saved = PipelineModel.storedFlows().first(where: { $0.id == flow.id }) else {
            throw PipelineError.failed("The flow \"\(flow.name)\" no longer exists in Pipeline.")
        }
        guard !saved.steps.isEmpty else { throw PipelineError.failed("\"\(saved.name)\" has no actions yet.") }

        var inputs: [PipeValue] = []
        if let text, !text.isEmpty {
            inputs = [.text(text)]
        } else {
            for file in files ?? [] {
                let url = try store(file)
                inputs.append(.load(fileURL: url))
            }
        }
        guard !inputs.isEmpty || saved.steps.first?.generatesText == true else {
            throw PipelineError.failed("Give \"\(saved.name)\" some files or text to work on.")
        }

        // The same check the editor makes, so a mismatch reads the same way here.
        let issues = PipelineRunner.check(steps: saved.steps, input: Set(inputs.map(\.type))).issues
        if let (index, step) = saved.steps.enumerated().first(where: { issues[$0.element.id] != nil }) {
            throw PipelineError.failed("Step \(index + 1) (\(step.tool?.name ?? step.toolID)): \(issues[step.id] ?? "")")
        }

        progress.totalUnitCount = 100
        let report = progress
        let results = try await PipelineRunner.run(steps: saved.steps, inputs: inputs) { fraction in
            report.completedUnitCount = Int64(min(1, max(0, fraction)) * 100)
        }
        let named = PipelineModel.name(results, inputs: inputs, flow: saved.name)
        return .result(value: named.map { value in
            if let url = value.url {
                return IntentFile(fileURL: url, filename: url.lastPathComponent,
                                  type: UTType(filenameExtension: url.pathExtension) ?? .data)
            }
            return IntentFile(data: Data((value.text ?? "").utf8), filename: "\(saved.name).txt", type: .plainText)
        })
    }

    /// Copies what Shortcuts passed in to a file of our own, keeping its name.
    private func store(_ file: IntentFile) throws -> URL {
        if let url = file.fileURL {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            return try Temp.copy(url, named: file.filename)
        }
        let ext = (file.filename as NSString).pathExtension
        let written = Temp.url(ext: ext.isEmpty ? (file.type?.preferredFilenameExtension ?? "dat") : ext, prefix: "shortcut")
        try file.data.write(to: written)
        defer { try? FileManager.default.removeItem(at: written) }
        return try Temp.copy(written, named: file.filename.isEmpty ? nil : file.filename)
    }
}

struct PipelineShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: RunFlowIntent(),
                    phrases: ["Run \(\.$flow) in \(.applicationName)", "Run a \(.applicationName) flow"],
                    shortTitle: "Run Flow", systemImageName: "play.circle")
    }
}
