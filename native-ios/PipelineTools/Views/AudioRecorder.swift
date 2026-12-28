import AVFoundation
import Observation
import SwiftUI

/// Records from the microphone to an AAC (.m4a) file in the app's temp folder.
@MainActor @Observable
final class AudioRecorder: NSObject {
    enum Phase { case idle, recording, recorded }

    private(set) var phase = Phase.idle
    private(set) var elapsed: TimeInterval = 0
    /// Recent input levels, 0...1, newest last, for the live waveform.
    private(set) var levels: [Float] = []
    private(set) var isPlaying = false
    private(set) var url: URL?
    var errorMessage: String?

    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var timer: Timer?
    private var interruption: NSObjectProtocol?
    static let maxBars = 48

    func start() {
        discard()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)
            let url = Self.newURL()
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 128_000,
                AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
            ]
            let recorder = try AVAudioRecorder(url: url, settings: settings)
            recorder.isMeteringEnabled = true
            guard recorder.record() else { throw RecorderError.couldNotStart }
            self.recorder = recorder
            self.url = url
            levels = []
            elapsed = 0
            phase = .recording
            UIApplication.shared.isIdleTimerDisabled = true
            // A phone call or Siri ends the recording; what was captured so far is kept.
            interruption = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.stop() }
            }
            timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 20, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.tick() }
            }
        } catch {
            errorMessage = "Couldn't start recording. \(error.localizedDescription)"
            teardown()
        }
    }

    func stop() {
        guard phase == .recording else { return }
        recorder?.stop()
        recorder = nil
        phase = .recorded
        teardown()
    }

    func togglePlayback() {
        if isPlaying {
            player?.stop()
            isPlaying = false
            return
        }
        guard let url else { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback)
            try AVAudioSession.sharedInstance().setActive(true)
            let player = try AVAudioPlayer(contentsOf: url)
            player.delegate = self
            player.play()
            self.player = player
            isPlaying = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Deletes the current recording, if any.
    func discard() {
        recorder?.stop()
        recorder = nil
        player?.stop()
        player = nil
        isPlaying = false
        if let url { try? FileManager.default.removeItem(at: url) }
        url = nil
        phase = .idle
        elapsed = 0
        levels = []
        teardown()
    }

    /// Hands the recording over; the caller now owns the file.
    func take() -> URL? {
        player?.stop()
        isPlaying = false
        let taken = url
        url = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return taken
    }

    private func tick() {
        guard let recorder else { return }
        recorder.updateMeters()
        elapsed = recorder.currentTime
        // -50 dB and below reads as silence.
        let db = recorder.averagePower(forChannel: 0)
        let level = max(0, min(1, (db + 50) / 50))
        levels.append(level)
        if levels.count > Self.maxBars { levels.removeFirst(levels.count - Self.maxBars) }
    }

    private func teardown() {
        timer?.invalidate()
        timer = nil
        if let interruption { NotificationCenter.default.removeObserver(interruption) }
        interruption = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private static func newURL() -> URL {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd 'at' HH-mm-ss"
        return FileManager.default.temporaryDirectory
            .appendingPathComponent("input-\(UUID().uuidString.prefix(8))-Recording \(f.string(from: Date())).m4a")
    }

    enum RecorderError: LocalizedError {
        case couldNotStart
        var errorDescription: String? { "The microphone may be in use by another app." }
    }
}

extension AudioRecorder: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.isPlaying = false }
    }
}

/// A simple voice-memo style recorder: record, stop, listen back, then use it as the input.
struct AudioRecorderView: View {
    let onRecorded: (URL) -> Void
    @State private var recorder = AudioRecorder()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 32) {
                Spacer()
                Text(Self.format(recorder.elapsed))
                    .font(.system(size: 56, weight: .light, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText())
                waveform
                    .frame(height: 90)
                    .padding(.horizontal)
                Text(caption)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Spacer()
                controls
            }
            .padding(24)
            .navigationTitle("Record Audio")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        recorder.discard()
                        dismiss()
                    }
                }
            }
            .alert("Recording Problem", isPresented: .init(
                get: { recorder.errorMessage != nil },
                set: { if !$0 { recorder.errorMessage = nil } })
            ) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(recorder.errorMessage ?? "")
            }
        }
        .interactiveDismissDisabled(recorder.phase != .idle)
        .onDisappear { if recorder.phase == .recording { recorder.discard() } }
    }

    private var caption: String {
        switch recorder.phase {
        case .idle: "Tap the button to start recording."
        case .recording: "Recording… tap to stop."
        case .recorded: "Listen back, record again, or use this recording."
        }
    }

    private var waveform: some View {
        GeometryReader { geo in
            let count = AudioRecorder.maxBars
            let spacing: CGFloat = 3
            let width = max(1, (geo.size.width - spacing * CGFloat(count - 1)) / CGFloat(count))
            let levels = recorder.levels
            HStack(alignment: .center, spacing: spacing) {
                ForEach(0..<count, id: \.self) { i in
                    let offset = count - levels.count
                    let level = i >= offset ? CGFloat(levels[i - offset]) : 0
                    Capsule()
                        .fill(recorder.phase == .recording ? Color.red : Color.secondary.opacity(0.5))
                        .frame(width: width, height: max(4, level * geo.size.height))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .animation(.linear(duration: 0.05), value: levels)
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var controls: some View {
        switch recorder.phase {
        case .idle, .recording:
            Button {
                recorder.phase == .recording ? recorder.stop() : recorder.start()
            } label: {
                ZStack {
                    Circle().stroke(.primary.opacity(0.25), lineWidth: 4).frame(width: 84, height: 84)
                    RoundedRectangle(cornerRadius: recorder.phase == .recording ? 8 : 35)
                        .fill(.red)
                        .frame(width: recorder.phase == .recording ? 34 : 70,
                               height: recorder.phase == .recording ? 34 : 70)
                }
                .animation(.spring(duration: 0.25), value: recorder.phase)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(recorder.phase == .recording ? "Stop recording" : "Start recording")
        case .recorded:
            VStack(spacing: 16) {
                HStack(spacing: 16) {
                    Button(recorder.isPlaying ? "Stop" : "Play",
                           systemImage: recorder.isPlaying ? "stop.fill" : "play.fill") {
                        recorder.togglePlayback()
                    }
                    Button("Record Again", systemImage: "arrow.counterclockwise") { recorder.start() }
                }
                .buttonStyle(.bordered)
                Button {
                    if let url = recorder.take() { onRecorded(url) }
                    dismiss()
                } label: {
                    Text("Use Recording").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
            }
        }
    }

    private static func format(_ t: TimeInterval) -> String {
        let tenths = Int((t * 10).rounded(.down))
        return String(format: "%d:%02d.%d", tenths / 600, (tenths / 10) % 60, tenths % 10)
    }
}
