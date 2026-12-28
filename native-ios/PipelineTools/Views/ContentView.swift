import PhotosUI
import SwiftUI

/// A photo or video chosen in the photo picker, copied into the app's temp directory.
struct PickedMedia: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { PickedMedia(url: try Temp.copy($0.file)) }
        FileRepresentation(importedContentType: .image) { PickedMedia(url: try Temp.copy($0.file)) }
    }
}

/// One flow, laid out like a shortcut: what it receives, its actions as cards,
/// then the result, with a floating bar to add actions and run.
struct FlowEditorView: View {
    @Environment(PipelineModel.self) private var model
    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var showURL = false
    @State private var capturePrompt: CapturePrompt?
    @State private var showCamera = false
    @State private var showRecorder = false
    @State private var screen = ScreenRecording(source: AppScreenSource())
    @Environment(\.scenePhase) private var phase

    private func startScreen() { Task { await screen.begin(in: model) } }

    @ViewBuilder private var bottomBar: some View {
        if screen.phase == .idle {
            ActionBar(showTools: $showTools, editing: editing)
        } else {
            HStack {
                if screen.phase == .recording {
                    Button("Discard", role: .destructive) { Task { await screen.finish(in: model, discard: true) } }
                    Spacer()
                    Button("Stop and Use", systemImage: "stop.circle.fill") { Task { await screen.finish(in: model) } }
                        .tint(.red)
                } else {
                    ProgressView(screen.phase == .starting ? "Starting…" : "Saving recording…")
                }
            }
            .padding().background(.regularMaterial, in: Capsule()).padding(.horizontal)
        }
    }
    @State private var showTools = false
    @State private var urlText = ""
    @State private var renaming: SavedFlow?
    /// A flow only changes while this is on; otherwise the screen is for running it.
    @State private var editMode = EditMode.inactive

    private var editing: Bool { editMode.isEditing }

    /// Opens the camera or recorder, first explaining it if iOS hasn't asked yet,
    /// or saying how to turn it back on.
    private func open(_ capture: Capture) {
        switch capture.access {
        case .unavailable: break
        case .notAsked: capturePrompt = .explain(capture)
        case .allowed: present(capture)
        case .denied: capturePrompt = .off(capture, restricted: false)
        case .restricted: capturePrompt = .off(capture, restricted: true)
        }
    }

    /// Only offer photos, videos, or both, depending on what the first step takes.
    private var photoFilter: PHPickerFilter {
        switch (model.acceptedInput.contains(.image), model.acceptedInput.contains(.video)) {
        case (true, false): .images
        case (false, true): .videos
        default: .any(of: [.videos, .images])
        }
    }

    private func present(_ capture: Capture) {
        switch capture {
        case .camera: showCamera = true
        case .microphone: showRecorder = true
        }
    }

    var body: some View {
        @Bindable var model = model
        ScrollViewReader { proxy in
            List {
                if model.steps.first?.generatesText == true && model.inputs.isEmpty {
                    Section("Receive") {
                        Label("No input needed", systemImage: "sparkles").foregroundStyle(.secondary)
                    }
                } else {
                    InputSection(showPhotos: $showPhotos, showFiles: $showFiles, showURL: $showURL,
                        recordScreen: screen.available ? startScreen : nil, onCapture: open)
                        .disabled(screen.phase != .idle)
                }
                stepsSection
                if let flow = model.currentFlow, editing || flow.thenShortcut != nil {
                    ThenShortcutSection(flow: flow, editing: editing)
                }
                if let plan = model.videoPlan, let source = model.inputVideo {
                    Section("Estimate") {
                        switch plan {
                        case .success(let plan): EstimateRows(plan: plan, source: source)
                        case .failure(let error):
                            Label(error.localizedDescription, systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.orange)
                        }
                    }
                }
                if let output = model.output {
                    OutputSection(output: output).id("output")
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: model.output?.id) { _, id in
                guard id != nil else { return }
                withAnimation { proxy.scrollTo("output", anchor: .top) }
            }
        }
        .navigationTitle(model.currentFlow?.name ?? "Flow")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarTitleMenu {
            if let flow = model.currentFlow { FlowActions(flow: flow, renaming: $renaming) }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                EditButton().disabled(model.isRunning)
            }
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                }
            }
        }
        .safeAreaInset(edge: .bottom) { bottomBar }
        .onChange(of: phase) { _, newValue in
            if newValue == .background { Task { await screen.finish(in: model, discard: true) } }
        }
        .environment(\.editMode, $editMode)
        .onAppear {
            // A flow with nothing in it yet opens ready to be built.
            if model.steps.isEmpty { editMode = .active }
            #if DEBUG
            // Lets the explainer and the camera-off sheet be checked in the simulator, which has no camera.
            if let preview = UserDefaults.standard.string(forKey: "previewCameraSheet") {
                let capture: Capture = preview.hasPrefix("mic") ? .microphone : .camera
                capturePrompt = preview.hasSuffix("off") ? .off(capture, restricted: false)
                    : preview == "recorder" ? nil : .explain(capture)
                if preview == "recorder" { showRecorder = true }
            }
            #endif
        }
        .overlay {
            if model.isLoading {
                ProgressView("Loading…")
                    .padding(24)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            }
        }
        .renameAlert($renaming)
        .onDisappear {
            model.runWhenInputArrives = false
            Task { await screen.finish(in: model, discard: true) }
        }
        .confirmationDialog("Choose what to run this flow on", isPresented: $model.askForInput, titleVisibility: .visible) {
            if model.accepts(any: [.image, .video]) {
                if Capture.camera.isAvailable {
                    Button(InputSection.cameraTitle(model.acceptedInput)) { open(.camera) }
                }
                if model.accepts(any: [.video]), screen.available {
                    Button("Record App Screen", action: startScreen)
                }
                Button("Photos") { showPhotos = true }
            }
            if model.accepts(any: [.audio]), Capture.microphone.isAvailable {
                Button("Record Audio") { open(.microphone) }
            }
            Button("Files") { showFiles = true }
            if model.acceptsText {
                Button("Paste Text") { model.useText(UIPasteboard.general.string ?? "") }
            }
            Button("From URL") { showURL = true }
            Button("Cancel", role: .cancel) { model.runWhenInputArrives = false }
        }
        .photosPicker(isPresented: $showPhotos, selection: $pickerItems, selectionBehavior: .ordered,
                      matching: photoFilter, preferredItemEncoding: .current)
        .fileImporter(isPresented: $showFiles, allowedContentTypes: model.importableTypes, allowsMultipleSelection: true) { result in
            if case .success(let urls) = result {
                Task { await model.importFiles(urls, append: true) }
            }
        }
        .onChange(of: pickerItems) { _, items in
            guard !items.isEmpty else { return }
            pickerItems = []
            Task {
                model.isLoading = true
                var urls: [URL] = []
                for item in items {
                    do {
                        if let media = try await item.loadTransferable(type: PickedMedia.self) { urls.append(media.url) }
                    } catch {
                        model.errorMessage = error.localizedDescription
                    }
                }
                await model.setInput(fileURLs: urls, append: true)
                model.isLoading = false
            }
        }
        .sheet(item: $capturePrompt) { prompt in
            switch prompt {
            case .explain(let capture):
                CaptureExplainer(capture: capture) {
                    Task {
                        let allowed = await capture.request()
                        capturePrompt = nil
                        guard allowed else { return }
                        // Let the explainer finish closing before capture opens.
                        try? await Task.sleep(for: .milliseconds(450))
                        present(capture)
                    }
                }
            case .off(let capture, let restricted):
                CaptureOff(capture: capture, restricted: restricted)
            }
        }
        .sheet(isPresented: $showRecorder) {
            AudioRecorderView { url in
                Task { await model.setInput(fileURLs: [url], append: true) }
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker(accepted: model.acceptedInput) { url in
                Task { await model.setInput(fileURLs: [url], append: true) }
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showTools) {
            ToolPicker(upstream: model.check.output) { tool in
                withAnimation { model.add(tool) }
            }
        }
        .alert("Fetch from URL", isPresented: $showURL) {
            TextField("https://example.com/file.mp4", text: $urlText)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Fetch") { Task { await model.fetch(urlText) } }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Something went wrong", isPresented: .init(
            get: { model.errorMessage != nil },
            set: { if !$0 { model.errorMessage = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.errorMessage ?? "")
        }
    }

    private var stepsSection: some View {
        @Bindable var model = model
        let issues = model.check.issues
        return Section {
            // Rows look their step up by id: a row that is on its way out after a
            // removal must not reach into the list by its old position.
            ForEach(model.steps) { step in
                let id = step.id
                StepCard(step: Binding(
                    get: { model.steps.first { $0.id == id } ?? step },
                    set: { new in
                        if let index = model.steps.firstIndex(where: { $0.id == id }) { model.steps[index] = new }
                    }), issue: issues[id])
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .onDelete { model.steps.remove(atOffsets: $0) }
            .onMove { model.steps.move(fromOffsets: $0, toOffset: $1) }
            .deleteDisabled(!editing)
        } header: {
            Text("Actions")
        } footer: {
            if model.steps.isEmpty {
                Text(editing ? "Search for actions below to build this flow. It saves as you go and appears in the share sheet."
                     : "This flow has no actions yet. Tap Edit to add some.")
            } else {
                Text(model.pipeText)
                    .font(.footnote.monospaced())
                    .textSelection(.enabled)
            }
        }
        .disabled(model.isRunning)
    }
}

/// What happens after the flow finishes: optionally, a shortcut runs with the results.
private struct ThenShortcutSection: View {
    @Environment(PipelineModel.self) private var model
    let flow: SavedFlow
    let editing: Bool
    @State private var name = ""

    var body: some View {
        Section {
            if editing {
                LabeledContent("Shortcut") {
                    TextField("None", text: $name)
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { model.setThenShortcut(name, for: flow.id) }
                }
                .onAppear { name = flow.thenShortcut ?? "" }
                .onDisappear { model.setThenShortcut(name, for: flow.id) }
                .onChange(of: name) { _, new in model.setThenShortcut(new, for: flow.id) }
            } else if let shortcut = flow.thenShortcut {
                Label("Then runs the shortcut “\(shortcut)”", systemImage: "square.2.layers.3d")
            }
        } header: {
            Text("When Done")
        } footer: {
            if editing {
                Text("Type the exact name of a shortcut to run it with the results. Files are passed through the clipboard, so set the shortcut to use the clipboard as its input. Flows can also be run from Shortcuts with the Run Flow action.")
            }
        }
    }
}

private struct EstimateRows: View {
    let plan: TranscodePlan
    let source: VideoInfo

    var body: some View {
        let saved = source.fileSize > 0 ? 1 - Double(plan.estimatedBytes) / Double(source.fileSize) : 0
        LabeledContent("Estimated size") {
            HStack(spacing: 8) {
                Text("≈ \(Format.bytes(plan.estimatedBytes))")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                if saved > 0.005 {
                    Text("−\(Int((saved * 100).rounded()))%")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(.green.opacity(0.18), in: Capsule())
                        .foregroundStyle(.green)
                }
            }
        }
        LabeledContent("Format") {
            Text(plan.reencode
                 ? "\(Format.resolution(plan.outputSize)) · \(Int(plan.fps.rounded())) fps · \(plan.codec.title)"
                 : "Copied without re-encoding")
        }
    }
}

/// The floating bar at the bottom of the editor: search for actions, and run.
private struct ActionBar: View {
    @Environment(PipelineModel.self) private var model
    @Binding var showTools: Bool
    let editing: Bool

    var body: some View {
        VStack(spacing: 10) {
            if let progress = model.progress {
                HStack(spacing: 12) {
                    ProgressView(value: progress)
                    Text("\(Int(progress * 100))%")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .frame(width: 44, alignment: .trailing)
                }
                .padding(.horizontal, 6)
            }
            HStack(spacing: 12) {
                if !editing {
                    Text(model.steps.isEmpty ? "No actions yet" : "\(model.steps.count) action\(model.steps.count == 1 ? "" : "s")")
                        .foregroundStyle(.secondary)
                        .padding(.leading, 10)
                    Spacer()
                } else {
                Button {
                    showTools = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                        Text("Search actions")
                        Spacer()
                        Image(systemName: "plus")
                    }
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 14)
                    .frame(height: 44)
                    .background(.quaternary, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(model.isRunning)
                .accessibilityLabel("Add action")
                }

                if model.isRunning {
                    Button(action: model.cancel) {
                        Image(systemName: "stop.fill").frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Cancel")
                } else {
                    Button(action: model.run) {
                        Image(systemName: "play.fill").font(.title3).frame(width: 44, height: 44)
                    }
                    .disabled(!model.canRun)
                    .accessibilityLabel("Run flow")
                }
            }
            if let hint, !model.isRunning {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 30))
        .overlay(RoundedRectangle(cornerRadius: 30).strokeBorder(.quaternary))
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
    }

    private var hint: String? {
        if model.steps.isEmpty { return editing ? "Add an action to get started." : "Tap Edit to add actions." }
        if !model.check.issues.isEmpty { return "Fix the highlighted action to continue." }
        if model.needsInput { return "Choose an input above, or share one into the app." }
        return nil
    }
}
