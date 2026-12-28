import SwiftUI
import VisionKit

struct InputSection: View {
    @Environment(PipelineModel.self) private var model
    @State private var scanning = false
    @Binding var showPhotos: Bool
    @Binding var showFiles: Bool
    @Binding var showURL: Bool
    var recordScreen: (() -> Void)?
    var onCapture: (Capture) -> Void = { _ in }

    var body: some View {
        @Bindable var model = model
        Section {
            // Only offer the kinds the first step can take.
            if model.acceptsText, model.acceptsFiles || !model.usesTextInput {
                Picker("Input kind", selection: $model.usesTextInput) {
                    Text("File").tag(false)
                    Text("Text").tag(true)
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
            }

            if model.usesTextInput {
                TextEditor(text: $model.inputText)
                    .font(.body.monospaced())
                    .frame(minHeight: 110, maxHeight: 220)
                    .overlay(alignment: .topLeading) {
                        if model.inputText.isEmpty {
                            Text("Enter text here…")
                                .foregroundStyle(.tertiary)
                                .padding(.top, 8)
                                .padding(.leading, 5)
                                .allowsHitTesting(false)
                        }
                    }
                HStack {
                    Text("\(model.inputText.count) chars · \(model.inputText.utf8.count) bytes")
                        .font(.footnote.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Spacer()
                    // A text file's contents land in the box above.
                    Button("Open File") { showFiles = true }
                        .buttonStyle(.borderless)
                    Button("Paste") {
                        if let text = UIPasteboard.general.string { model.inputText = text }
                    }
                    .buttonStyle(.borderless)
                    if !model.inputText.isEmpty {
                        Button("Clear", role: .destructive) { model.inputText = "" }
                            .buttonStyle(.borderless)
                    }
                }
            } else if !model.inputItems.isEmpty {
                ForEach(model.inputItems) { item in
                    FileRow(file: item.value, video: item.video, thumbnail: item.thumbnail,
                            showName: model.inputItems.count > 1)
                }
                .onDelete { model.removeInputs(at: $0) }
                .onMove { model.moveInputs(from: $0, to: $1) }
                Menu {
                    sourceButtons
                } label: {
                    Label("Add More", systemImage: "plus.circle")
                }
                Button("Remove All", systemImage: "trash", role: .destructive) {
                    withAnimation { model.clearInput() }
                }
            } else {
                sourceButtons
            }
        } header: {
            Text("Receive")
        } footer: {
            if model.inputs.isEmpty, !model.usesTextInput, let expected = model.expectedInput {
                Text("This flow expects \(expected). You can choose several, or share them into Pipeline from another app.")
            } else if !model.usesTextInput, model.inputItems.count > 1 {
                if let step = model.combiningStep, let tool = step.tool {
                    Text("All \(model.inputItems.count) inputs are combined at the \(tool.name) step, in this order. Tap Edit to reorder.")
                } else {
                    Text("Each of the \(model.inputItems.count) inputs runs through the flow separately.")
                }
            }
        }
        .disabled(model.isRunning)
        .fullScreenCover(isPresented: $scanning) {
            PageScanner { result in
                scanning = false
                switch result {
                case .success(let pages):
                    Task { await model.setInput(fileURLs: pages, append: true) }
                case .failure(let error):
                    model.errorMessage = error.localizedDescription
                }
            }
            .ignoresSafeArea()
        }
        .onChange(of: model.acceptedInput, initial: true) { model.alignInputMode() }
    }

    static func cameraTitle(_ accepted: Set<DataType>) -> String {
        switch (accepted.contains(.image), accepted.contains(.video)) {
        case (true, false): "Take Photo"
        case (false, true): "Record Video"
        default: "Take Photo or Video"
        }
    }

    @ViewBuilder
    private var sourceButtons: some View {
        let photos = model.accepts(any: [.image, .video])
        if model.accepts(any: [.image]), VNDocumentCameraViewController.isSupported {
            Button("Scan Document", systemImage: "doc.viewfinder") { scanning = true }
        }
        if photos, Capture.camera.isAvailable {
            Button(Self.cameraTitle(model.acceptedInput), systemImage: "camera") { onCapture(.camera) }
        }
        if model.accepts(any: [.video]), let recordScreen {
            Button("Record App Screen", systemImage: "record.circle", action: recordScreen)
        }
        if model.accepts(any: [.audio]), Capture.microphone.isAvailable {
            Button("Record Audio", systemImage: "mic") { onCapture(.microphone) }
        }
        if photos {
            Button("Choose from Photos", systemImage: "photo.on.rectangle") { showPhotos = true }
        }
        Button("Browse Files", systemImage: "folder") { showFiles = true }
        Button("Fetch from URL", systemImage: "link") { showURL = true }
    }
}

/// Import corrected pages in camera order, one temporary file at a time.
private struct PageScanner: UIViewControllerRepresentable {
    let complete: (Result<[URL], Error>) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(complete) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let camera = VNDocumentCameraViewController()
        camera.delegate = context.coordinator
        return camera
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let complete: (Result<[URL], Error>) -> Void
        init(_ complete: @escaping (Result<[URL], Error>) -> Void) { self.complete = complete }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
            complete(.success([]))
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            complete(.failure(error))
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            var pages = [URL]()
            do {
                for index in 0..<scan.pageCount {
                    try autoreleasepool {
                        guard let data = scan.imageOfPage(at: index).jpegData(compressionQuality: 0.92) else {
                            throw PipelineError.failed("Could not encode scanned page.")
                        }
                        let url = Temp.url(ext: "jpg", prefix: "scan-\(index + 1)")
                        try data.write(to: url, options: .atomic)
                        pages.append(url)
                    }
                }
                complete(.success(pages))
            } catch {
                for url in pages { try? FileManager.default.removeItem(at: url) }
                complete(.failure(error))
            }
        }
    }
}

private struct FileRow: View {
    let file: PipeValue
    let video: VideoInfo?
    let thumbnail: UIImage?
    var showName = false

    var body: some View {
        HStack(spacing: 14) {
            Group {
                if let thumbnail {
                    Image(uiImage: thumbnail).resizable().scaledToFill()
                } else {
                    Image(systemName: file.type.symbol)
                        .font(.title)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(.quaternary)
                }
            }
            .frame(width: showName ? 48 : 72, height: showName ? 48 : 72)
            .clipShape(RoundedRectangle(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 4) {
                if showName {
                    Text(file.displayName).font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                }
                Text(Format.bytes(file.byteCount))
                    .font(showName ? .subheadline : .title3.weight(.semibold))
                if let video {
                    Text("\(Format.resolution(video.size)) · \(Int(video.fps.rounded())) fps · \(Format.duration(video.duration))")
                    Text("\(video.codecName) · \(Format.bitrate(video.videoBitrate))\(video.hasAudio ? "" : " · no audio")")
                } else {
                    Text(file.type.rawValue.capitalized)
                    if let thumbnail, file.type == .image, let url = file.url, let size = ImageSize.of(url) {
                        let _ = thumbnail
                        Text(Format.resolution(size))
                    }
                }
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

enum ImageSize {
    /// Pixel size of an image file, read from its header.
    static func of(_ url: URL) -> CGSize? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
              let height = properties[kCGImagePropertyPixelHeight] as? CGFloat else { return nil }
        let rotated = [5, 6, 7, 8].contains(properties[kCGImagePropertyOrientation] as? Int ?? 1)
        return rotated ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    }
}
