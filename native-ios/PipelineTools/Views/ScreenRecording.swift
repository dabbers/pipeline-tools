import ReplayKit
import SwiftUI

/// An explicit, app-only recording. Never start capture from an intent or saved step.
@MainActor
protocol ScreenSource: AnyObject {
    var available: Bool { get }
    var interrupted: ((String) -> Void)? { get set }
    func begin() async throws
    func finish(at url: URL) async throws
}

@MainActor
final class AppScreenSource: NSObject, ScreenSource, RPScreenRecorderDelegate {
    private let recorder = RPScreenRecorder.shared()
    var available: Bool { recorder.isAvailable && !recorder.isRecording }
    var interrupted: ((String) -> Void)?

    func begin() async throws {
        guard available else { throw PipelineError.failed("Screen recording is unavailable.") }
        recorder.delegate = self
        recorder.isCameraEnabled = false
        recorder.isMicrophoneEnabled = false
        try await withCheckedThrowingContinuation { (completion: CheckedContinuation<Void, Error>) in
            recorder.startRecording { error in
                if let error { completion.resume(throwing: error) }
                else { completion.resume() }
            }
        }
    }

    func finish(at url: URL) async throws {
        defer { recorder.delegate = nil }
        try await recorder.stopRecording(withOutput: url)
    }

    nonisolated func screenRecorder(_ screenRecorder: RPScreenRecorder,
        didStopRecordingWith previewViewController: RPPreviewViewController?, error: Error?) {
        let message = error?.localizedDescription ?? "Screen recording was interrupted."
        Task { @MainActor in self.interrupted?(message) }
    }
}

@MainActor @Observable
final class ScreenRecording {
    enum Phase { case idle, starting, recording, saving }
    private(set) var phase = Phase.idle
    private let source: ScreenSource
    private var cancelled = false
    var available: Bool { phase == .idle && source.available }
    init(source: ScreenSource) { self.source = source }

    func begin(in model: PipelineModel) async {
        guard phase == .idle else { return }
        cancelled = false
        phase = .starting
        source.interrupted = { [weak self, weak model] message in
            guard let self, self.phase == .recording || self.phase == .starting else { return }
            self.phase = .idle
            model?.runWhenInputArrives = false
            model?.errorMessage = message
        }
        do {
            try await source.begin()
            guard phase == .starting else { return }
            phase = .recording
            if cancelled { await finish(in: model, discard: true) }
        } catch {
            model.runWhenInputArrives = false
            model.errorMessage = error.localizedDescription
            phase = .idle
        }
    }

    func finish(in model: PipelineModel, discard: Bool = false) async {
        if discard { cancelled = true }
        guard phase == .recording else { return }
        phase = .saving
        let output = Temp.url(ext: "mp4", prefix: "Screen")
        var imported = false
        defer {
            source.interrupted = nil
            if !imported {
                model.runWhenInputArrives = false
                try? FileManager.default.removeItem(at: output)
            }
            phase = .idle
        }
        do {
            try await source.finish(at: output)
            if cancelled { return }
            let info = try await VideoInfo.load(url: output, thumbnail: false)
            guard info.duration.isFinite, info.duration > 0 else { throw PipelineError.failed("No frames recorded.") }
            guard !cancelled else { return }
            await model.setInput(fileURLs: [output], append: true)
            imported = true
        } catch {
            if !cancelled { model.errorMessage = error.localizedDescription }
        }
    }
}
