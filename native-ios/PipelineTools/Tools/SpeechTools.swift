import AVFoundation
import NaturalLanguage
import Speech

/// Speech to text and text to speech, both done on the device.
enum SpeechTools {
    /// One recognised word. `text` carries whatever spacing came before it, so words join by plain concatenation.
    private struct Word {
        let text: String
        let start: Double
        let end: Double
    }

    private struct Utterance {
        let text: String
        let words: [Word]
    }

    #if os(iOS)
    private final class Transcript {
        var utterances: [Utterance] = []
        var lastText = ""
        var done = false
    }

    static func transcribe(_ step: Step, url: URL, isVideo: Bool,
                           progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        let language = step["language"].trimmingCharacters(in: .whitespaces)
        let locale = language.isEmpty ? Locale.current : Locale(identifier: language)

        var audio = url
        var scratch: URL?
        if isVideo {
            // The recognizers want a sound file.
            scratch = try await VideoTools.audioFile(from: url)
            audio = scratch ?? url
        }
        defer { if let scratch { try? FileManager.default.removeItem(at: scratch) } }
        let length = max(0.1, (try? await AVURLAsset(url: audio).load(.duration).seconds) ?? 0.1)

        var utterances: [Utterance]?
        var newerFailure: Error?
        if #available(iOS 26.0, *) {
            // The newer engine handles long recordings and is more accurate; the older one covers the rest.
            do {
                utterances = try await analyze(audio, locale: locale, length: length, progress: progress)
            } catch let error as PipelineError {
                throw error
            } catch {
                if Task.isCancelled { throw PipelineError.cancelled }
                newerFailure = error
            }
        }
        if utterances == nil {
            do {
                utterances = try await recognize(audio, locale: locale, length: length, progress: progress)
            } catch {
                if Task.isCancelled { throw PipelineError.cancelled }
                if let newerFailure {
                    throw PipelineError.failed("Transcribing couldn't start. The first use of a language downloads its speech model from Apple, so check the connection and try again. (\(newerFailure.localizedDescription))")
                }
                throw error
            }
        }
        if Task.isCancelled { throw PipelineError.cancelled }
        return .text(try format(utterances, as: step["format"]))
    }
    #elseif os(macOS)
    @available(macOS 26, *)
    static func transcribe(_ url: URL, language: String, format: String) async throws -> String {
        let locale = Locale(identifier: language)
        let result = try await analyze(url, locale: locale, length: 1, progress: { _ in })
        guard let result else { throw PipelineError.failed("Speech recognition unavailable for this language.") }
        return try self.format(result, as: format)
    }
    #endif

    private static func format(_ utterances: [Utterance]?, as format: String) throws -> String {
        let spoken = (utterances ?? []).filter { !$0.text.isEmpty }
        guard !spoken.isEmpty else { throw PipelineError.failed("No speech was found in the recording.") }

        switch format {
        case "timestamps":
            return spoken.map { "[\(clock($0.words.first?.start ?? 0))] \($0.text)" }.joined(separator: "\n")
        case "srt":
            return subtitles(spoken)
        default:
            return spoken.map(\.text).joined(separator: " ")
        }
    }

    private static func tidy(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// iOS 26's transcriber. Returns nil when it doesn't cover this device or language.
    @available(iOS 26.0, macOS 26.0, *)
    private static func analyze(_ url: URL, locale: Locale, length: Double,
                                progress: @escaping @Sendable (Double) -> Void) async throws -> [Utterance]? {
        guard SpeechTranscriber.isAvailable, let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { return nil }
        let transcriber = SpeechTranscriber(locale: supported, transcriptionOptions: [], reportingOptions: [],
                                            attributeOptions: [.audioTimeRange])
        // The first use of a language fetches its model from Apple; the audio itself stays on the device.
        var listened = 0.0
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            #if os(macOS)
            throw PipelineError.failed("Install the speech language in System Settings before transcribing.")
            #else
            listened = 0.3
            let watch = request.progress.observe(\.fractionCompleted) { download, _ in progress(download.fractionCompleted * 0.3) }
            defer { watch.invalidate() }
            try await request.downloadAndInstall()
            #endif
        }
        let base = listened
        let file = try AVAudioFile(forReading: url)
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let collector = Task { () -> [Utterance] in
            var utterances: [Utterance] = []
            for try await result in transcriber.results {
                var words: [Word] = []
                var spacing = ""
                for run in result.text.runs {
                    let piece = String(result.text[run.range].characters)
                    guard !piece.allSatisfy(\.isWhitespace) else {
                        spacing += piece
                        continue
                    }
                    let range = run.audioTimeRange ?? result.range
                    words.append(Word(text: spacing + piece, start: range.start.seconds, end: range.end.seconds))
                    spacing = ""
                }
                let text = tidy(String(result.text.characters))
                if !text.isEmpty { utterances.append(Utterance(text: text, words: words)) }
                progress(base + (1 - base) * min(1, result.range.end.seconds / length))
            }
            return utterances
        }
        do {
            try await withTaskCancellationHandler {
                if let end = try await analyzer.analyzeSequence(from: file) {
                    try await analyzer.finalizeAndFinish(through: end)
                } else {
                    await analyzer.cancelAndFinishNow()
                }
            } onCancel: {
                Task { await analyzer.cancelAndFinishNow() }
            }
        } catch {
            collector.cancel()
            throw error
        }
        return try await collector.value
    }

    #if os(iOS)
    /// The older recognizer, kept on the device.
    private static func recognize(_ url: URL, locale: Locale, length: Double,
                                  progress: @escaping @Sendable (Double) -> Void) async throws -> [Utterance] {
        let status = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard status == .authorized else {
            throw PipelineError.failed(
                "Speech recognition is turned off for Pipeline. Allow it in Settings → Privacy & Security → Speech Recognition.")
        }
        let name = Locale.current.localizedString(forIdentifier: locale.identifier) ?? locale.identifier
        guard let recognizer = SFSpeechRecognizer(locale: locale) else {
            throw PipelineError.failed("Speech recognition doesn't support \(name). Set the step's language, for example en-US.")
        }
        // The audio never leaves the device, so the language has to be installed on it.
        guard recognizer.supportsOnDeviceRecognition else {
            throw PipelineError.failed(
                "\(name) can't be transcribed on this device yet. Turn on Dictation for it in Settings → General → Keyboard, then try again.")
        }
        guard recognizer.isAvailable else { throw PipelineError.failed("Speech recognition isn't available right now.") }

        let request = SFSpeechURLRecognitionRequest(url: url)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true

        let transcript = Transcript()
        var task: SFSpeechRecognitionTask?
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                task = recognizer.recognitionTask(with: request) { result, error in
                    guard !transcript.done else { return }
                    if let heard = result?.bestTranscription.segments.last {
                        progress(min(1, (heard.timestamp + heard.duration) / length))
                    }
                    if let result, result.isFinal || result.speechRecognitionMetadata != nil {
                        // Long recordings arrive as a series of finished utterances.
                        let text = tidy(result.bestTranscription.formattedString)
                        if !text.isEmpty, text != transcript.lastText {
                            transcript.lastText = text
                            transcript.utterances.append(Utterance(text: text, words: result.bestTranscription.segments.map {
                                Word(text: " " + $0.substring, start: $0.timestamp, end: $0.timestamp + $0.duration)
                            }))
                        }
                    }
                    if let error {
                        transcript.done = true
                        // "No speech detected" after some speech just means the recording ended.
                        if transcript.utterances.isEmpty { continuation.resume(throwing: error) } else { continuation.resume() }
                    } else if result?.isFinal == true {
                        transcript.done = true
                        continuation.resume()
                    }
                }
            }
        } onCancel: {
            task?.cancel()
        }
        return transcript.utterances
    }

    #endif

    private static func clock(_ seconds: Double) -> String {
        let total = Int(seconds)
        return total >= 3600
            ? String(format: "%d:%02d:%02d", total / 3600, (total % 3600) / 60, total % 60)
            : String(format: "%d:%02d", total / 60, total % 60)
    }

    /// Short subtitle cues: a new one after a pause, or when a line gets long.
    private static func subtitles(_ utterances: [Utterance]) -> String {
        var cues: [[Word]] = []
        for utterance in utterances {
            var cue: [Word] = []
            for word in utterance.words {
                if let last = cue.last, let first = cue.first {
                    let length = cue.reduce(0) { $0 + $1.text.count }
                    if word.start - last.end > 0.7 || length + word.text.count > 42 || word.end - first.start > 5 {
                        cues.append(cue)
                        cue = []
                    }
                }
                cue.append(word)
            }
            if !cue.isEmpty { cues.append(cue) }
        }
        func stamp(_ seconds: Double) -> String {
            let ms = Int((max(0, seconds) * 1000).rounded())
            return String(format: "%02d:%02d:%02d,%03d", ms / 3_600_000, (ms / 60_000) % 60, (ms / 1000) % 60, ms % 1000)
        }
        return cues.enumerated().map { index, cue in
            let end = max(cue.last?.end ?? 0, (cue.first?.start ?? 0) + 0.5)
            return "\(index + 1)\n\(stamp(cue.first?.start ?? 0)) --> \(stamp(end))\n\(tidy(cue.map(\.text).joined()))\n"
        }.joined(separator: "\n")
    }

    #if os(iOS)
    // MARK: Text to speech

    private final class Recording: NSObject, AVSpeechSynthesizerDelegate {
        let synthesizer = AVSpeechSynthesizer()
        var file: AVAudioFile?
        var continuation: CheckedContinuation<Void, Error>?

        func finish(_ error: Error? = nil) {
            guard let continuation else { return }
            self.continuation = nil
            file = nil // closes the file
            if let error { continuation.resume(throwing: error) } else { continuation.resume() }
        }

        func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) { finish() }
        func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
            finish(PipelineError.cancelled)
        }
    }

    static func speak(_ step: Step, text: String, progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw PipelineError.failed("There is no text to read aloud.")
        }
        let utterance = AVSpeechUtterance(string: text)
        var language = step["language"].trimmingCharacters(in: .whitespaces)
        if language.isEmpty { language = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? "" }
        guard let voice = AVSpeechSynthesisVoice(language: language.isEmpty ? nil : language)
                ?? AVSpeechSynthesisVoice(language: nil) else {
            throw PipelineError.failed("No voice is installed for \(language).")
        }
        utterance.voice = voice
        utterance.rate = ["slow": 0.42, "fast": 0.57][step["rate"]] ?? AVSpeechUtteranceDefaultSpeechRate

        let raw = Temp.url(ext: "caf", prefix: "text")
        defer { try? FileManager.default.removeItem(at: raw) }
        let recording = Recording()
        recording.synthesizer.delegate = recording
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                recording.continuation = continuation
                recording.synthesizer.write(utterance) { buffer in
                    guard let pcm = buffer as? AVAudioPCMBuffer, recording.continuation != nil else { return }
                    // An empty buffer marks the end.
                    guard pcm.frameLength > 0 else { return recording.finish() }
                    do {
                        if recording.file == nil {
                            recording.file = try AVAudioFile(forWriting: raw, settings: pcm.format.settings,
                                                             commonFormat: pcm.format.commonFormat,
                                                             interleaved: pcm.format.isInterleaved)
                        }
                        try recording.file?.write(from: pcm)
                    } catch {
                        recording.finish(error)
                    }
                }
            }
        } onCancel: {
            recording.synthesizer.stopSpeaking(at: .immediate)
        }

        let source = try await AudioSource.load(raw)
        let job = AudioTools.Render(source, output: .aac(bitrate: 64_000 * min(2, source.channels)))
        return .file(try await AudioTools.render(job, progress: progress), type: .audio)
    }
    #endif
}
