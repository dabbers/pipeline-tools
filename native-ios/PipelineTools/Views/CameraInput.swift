import AVFoundation
import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Capturing a flow's input with the camera or the microphone.
///
/// Permission follows App Review guideline 5.1.1 and the HIG:
/// - A system prompt only appears after the person taps Camera or Record Audio themselves.
/// - Before it, a short explainer says what the hardware is used for. Its only button is
///   "Continue", which always leads to the system prompt: nothing on it accepts, declines,
///   or skips on the person's behalf, and it doesn't mimic the system alert.
/// - If access was turned off, the app says so plainly and offers a way to Settings,
///   without nagging or blocking the rest of the app.
enum Capture: Hashable {
    case camera, microphone

    enum Access { case unavailable, notAsked, allowed, denied, restricted }

    var isAvailable: Bool {
        switch self {
        case .camera: UIImagePickerController.isSourceTypeAvailable(.camera)
        case .microphone: AVAudioSession.sharedInstance().isInputAvailable
        }
    }

    var access: Access {
        guard isAvailable else { return .unavailable }
        switch self {
        case .camera:
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .notDetermined: return .notAsked
            case .authorized: return .allowed
            case .restricted: return .restricted
            default: return .denied
            }
        case .microphone:
            switch AVAudioApplication.shared.recordPermission {
            case .undetermined: return .notAsked
            case .granted: return .allowed
            default:
                // The microphone has no separate "restricted" state; Screen Time shows as denied.
                return .denied
            }
        }
    }

    /// Shows the system prompt. For the camera, the microphone is asked next (for sound in
    /// videos); without it videos record silently. Returns whether capture can go ahead.
    func request() async -> Bool {
        switch self {
        case .camera:
            let camera = await AVCaptureDevice.requestAccess(for: .video)
            if camera, AVAudioApplication.shared.recordPermission == .undetermined {
                _ = await AVAudioApplication.requestRecordPermission()
            }
            return camera
        case .microphone:
            return await AVAudioApplication.requestRecordPermission()
        }
    }
}

/// A screen shown before capture when permission isn't settled yet, or is off.
enum CapturePrompt: Identifiable, Hashable {
    case explain(Capture)
    case off(Capture, restricted: Bool)
    var id: Self { self }
}

/// Shown once, right before a system permission prompt.
struct CaptureExplainer: View {
    let capture: Capture
    let onContinue: () -> Void

    private var symbol: String { capture == .camera ? "camera.fill" : "mic.fill" }
    private var title: String { capture == .camera ? "Take a Photo or Video" : "Record Audio" }
    private var summary: String {
        capture == .camera
            ? "Pipeline uses the camera so you can capture something and run a flow on it right away."
            : "Pipeline uses the microphone so you can record a voice memo or other sound and run a flow on it right away."
    }
    private var points: [(String, String)] {
        switch capture {
        case .camera:
            [("camera", "The camera is only on while you're taking a photo or video."),
             ("mic", "The microphone records sound for videos. Without it, videos are silent."),
             ("lock", "What you capture stays on this device. Nothing is uploaded.")]
        case .microphone:
            [("mic", "The microphone is only on while you're recording, and iOS shows an indicator when it is."),
             ("lock", "Recordings stay on this device. Nothing is uploaded.")]
        }
    }

    var body: some View {
        VStack(spacing: 28) {
            Spacer()
            Image(systemName: symbol)
                .font(.system(size: 52))
                .foregroundStyle(.white)
                .frame(width: 104, height: 104)
                .background(LinearGradient(colors: [Color(red: 0.20, green: 0.62, blue: 1.0),
                                                    Color(red: 0.42, green: 0.30, blue: 0.95)],
                                           startPoint: .topLeading, endPoint: .bottomTrailing),
                            in: RoundedRectangle(cornerRadius: 26))
            VStack(spacing: 12) {
                Text(title).font(.title2.bold())
                Text(summary)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 16) {
                ForEach(points, id: \.1) { point in
                    HStack(alignment: .top, spacing: 14) {
                        Image(systemName: point.0)
                            .font(.title3)
                            .foregroundStyle(.tint)
                            .frame(width: 28)
                        Text(point.1).font(.subheadline)
                    }
                }
            }
            .padding(.horizontal, 8)
            Spacer()
            Text("iOS will ask for permission next. You can change this at any time in Settings.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button(action: onContinue) {
                Text("Continue").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        }
        .padding(28)
        // The only way forward is the system prompt, as App Review asks.
        .interactiveDismissDisabled()
    }
}

/// Shown when camera or microphone access is off.
struct CaptureOff: View {
    let capture: Capture
    let restricted: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    private var message: String {
        switch (capture, restricted) {
        case (.camera, true):
            "The camera can't be used on this device, possibly because of Screen Time or a device profile. You can still choose photos and files."
        case (.camera, false):
            "To take photos and videos in Pipeline, turn on Camera for Pipeline in Settings. You can still choose photos and files."
        case (.microphone, _):
            "To record audio in Pipeline, turn on Microphone for Pipeline in Settings. You can still choose audio files."
        }
    }

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: capture == .camera ? "camera.badge.ellipsis" : "mic.slash")
                .font(.system(size: 48))
                .foregroundStyle(.secondary)
            Text(capture == .camera ? "Camera Access Is Off" : "Microphone Access Is Off").font(.title3.bold())
            Text(message)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            if !restricted {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    dismiss()
                }
                .buttonStyle(.borderedProminent)
            }
            Button("Close") { dismiss() }
        }
        .padding(28)
        .presentationDetents([.medium])
    }
}

/// The system camera, for photos and videos. Hands back a file in the app's temp folder.
struct CameraPicker: UIViewControllerRepresentable {
    var accepted: Set<DataType> = [.image, .video]
    let onCapture: (URL) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        var types: [String] = []
        if accepted.contains(.image) { types.append(UTType.image.identifier) }
        if accepted.contains(.video) { types.append(UTType.movie.identifier) }
        picker.mediaTypes = types.isEmpty ? [UTType.image.identifier, UTType.movie.identifier] : types
        picker.videoQuality = .typeHigh
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let stamp = Self.stamp()
            if let movie = info[.mediaURL] as? URL, let copy = try? Temp.copy(movie, named: "Video \(stamp)") {
                parent.onCapture(copy)
            } else if let image = info[.originalImage] as? UIImage,
                      let url = Self.write(image, metadata: info[.mediaMetadata] as? [String: Any], name: "Photo \(stamp)") {
                parent.onCapture(url)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }

        private static func stamp() -> String {
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd 'at' HH-mm-ss"
            return f.string(from: Date())
        }

        /// Saves the photo as HEIC (JPEG if HEIC isn't available), keeping the camera's
        /// metadata — capture date, exposure, lens, and orientation — rather than re-drawing it.
        private static func write(_ image: UIImage, metadata: [String: Any]?, name: String) -> URL? {
            guard let cg = image.cgImage else { return nil }
            var properties = metadata ?? [:]
            if properties[kCGImagePropertyOrientation as String] == nil {
                properties[kCGImagePropertyOrientation as String] = Self.exif(image.imageOrientation)
            }
            properties[kCGImageDestinationLossyCompressionQuality as String] = 0.9
            for (type, ext) in [(UTType.heic, "heic"), (UTType.jpeg, "jpg")] {
                let url = FileManager.default.temporaryDirectory
                    .appendingPathComponent("input-\(UUID().uuidString.prefix(8))-\(name).\(ext)")
                guard let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else { continue }
                CGImageDestinationAddImage(dest, cg, properties as CFDictionary)
                if CGImageDestinationFinalize(dest) { return url }
            }
            return nil
        }

        private static func exif(_ o: UIImage.Orientation) -> Int {
            switch o {
            case .up: 1
            case .upMirrored: 2
            case .down: 3
            case .downMirrored: 4
            case .leftMirrored: 5
            case .right: 6
            case .rightMirrored: 7
            case .left: 8
            @unknown default: 1
            }
        }
    }
}
