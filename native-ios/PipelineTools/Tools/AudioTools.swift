import Accelerate
import AVFoundation
import UIKit

/// What the app needs to know about a source of audio.
struct AudioSource {
    let asset: AVAsset
    let track: AVAssetTrack
    let duration: Double
    let sampleRate: Double
    let channels: Int
    let formatID: AudioFormatID
    let bitsPerChannel: Int
    let bitrate: Double

    static func load(_ url: URL) async throws -> AudioSource {
        let asset = AVURLAsset(url: url)
        guard let track = try? await asset.loadTracks(withMediaType: .audio).first else {
            throw PipelineError.failed("\(url.lastPathComponent) has no audio this device can read.")
        }
        let (formats, rate, range) = try await track.load(.formatDescriptions, .estimatedDataRate, .timeRange)
        let description = formats.first.flatMap { CMAudioFormatDescriptionGetStreamBasicDescription($0)?.pointee }
        return AudioSource(
            asset: asset, track: track, duration: range.duration.seconds,
            sampleRate: description?.mSampleRate ?? 44_100,
            channels: max(1, Int(description?.mChannelsPerFrame ?? 2)),
            formatID: description?.mFormatID ?? kAudioFormatMPEG4AAC,
            bitsPerChannel: Int(description?.mBitsPerChannel ?? 0),
            bitrate: Double(rate))
    }

    var isPCM: Bool { formatID == kAudioFormatLinearPCM }
    var isLossless: Bool { isPCM || formatID == kAudioFormatAppleLossless || formatID == kAudioFormatFLAC }

    var codecName: String {
        switch formatID {
        case kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2: "AAC"
        case kAudioFormatMPEGLayer3: "MP3"
        case kAudioFormatLinearPCM: "PCM"
        case kAudioFormatAppleLossless: "Apple Lossless"
        case kAudioFormatFLAC: "FLAC"
        case kAudioFormatOpus: "Opus"
        default: "audio"
        }
    }

    /// Lossless sources stay lossless; everything else becomes AAC at about the source's bitrate.
    var matchingOutput: AudioTools.Output {
        if isPCM { return .wav }
        if isLossless { return .lossless }
        let perChannel = bitrate > 0 ? bitrate / Double(channels) : 96_000
        return .aac(bitrate: Int(min(160_000, max(48_000, perChannel))) * min(2, channels))
    }
}

enum AudioTools {
    enum Output {
        case aac(bitrate: Int)
        /// Apple Lossless in an M4A file.
        case lossless
        case wav
    }

    /// One pass over some audio: decode, optionally change the samples, encode.
    struct Render {
        var asset: AVAsset
        var tracks: [AVAssetTrack]
        var timeRange: CMTimeRange?
        var pitch: AVAudioTimePitchAlgorithm?
        var sampleRate: Double
        var channels: Int
        var bitDepth = 16
        var output: Output
        /// Length of the result, for progress.
        var duration: Double
        /// Interleaved samples, the index of the first frame among all frames, and the sample rate.
        var process: ((UnsafeMutableBufferPointer<Float>, Int, Double) -> Void)?

        init(_ source: AudioSource, output: Output? = nil) {
            asset = source.asset
            tracks = [source.track]
            sampleRate = source.sampleRate
            channels = min(2, source.channels)
            bitDepth = source.bitsPerChannel >= 24 ? 24 : 16
            self.output = output ?? source.matchingOutput
            duration = source.duration
        }
    }

    // MARK: Tools

    static func run(_ step: Step, on value: PipeValue, progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        guard let url = value.url else { throw PipelineError.failed("No audio file.") }
        if step.toolID == "audio.transcribe" { return try await SpeechTools.transcribe(step, url: url, isVideo: value.type == .video, progress: progress) }
        let source = try await AudioSource.load(url)
        var job = Render(source)

        switch step.toolID {
        case "audio.convert":
            switch step["format"] {
            case "wav": job.output = .wav
            case "m4a-lossless": job.output = .lossless
            default:
                // A lossless source deserves a generous bitrate; a lossy one gains nothing from more bits.
                if case .aac(let bitrate) = source.matchingOutput { job.output = .aac(bitrate: bitrate) } else {
                    job.output = .aac(bitrate: 96_000 * min(2, source.channels))
                }
            }

        case "audio.compress":
            if step["channels"] == "mono" { job.channels = 1 }
            job.output = .aac(bitrate: (step.int("bitrate") ?? 64) * 1000)

        case "audio.trim":
            let from = try TimeCode.seconds(step, "start") ?? 0
            let to = min(try TimeCode.seconds(step, "end") ?? source.duration, source.duration)
            guard to > from else {
                throw PipelineError.failed(
                    "Trim keeps \(Format.duration(from)) to \(Format.duration(to)), which is nothing. The audio is \(Format.duration(source.duration)) long.")
            }
            return try await cut(source, from: from, to: to, job: job, progress: progress)

        case "audio.trim-silence":
            let threshold = decibels(step["threshold"], default: -40)
            let rate = source.sampleRate
            var frame = 0, first: Int?, last = 0
            try scan(source, sampleRate: rate, channels: 1) { samples in
                for (index, sample) in samples.enumerated() where abs(sample) > threshold {
                    if first == nil { first = frame + index }
                    last = frame + index
                }
                frame += samples.count
            }
            guard let first else { throw PipelineError.failed("The whole recording is quieter than \(step["threshold"]).") }
            // Leave a breath of room so words aren't clipped.
            let from = max(0, Double(first) / rate - 0.05)
            let to = min(source.duration, Double(last) / rate + 0.15)
            return try await cut(source, from: from, to: to, job: job, progress: progress)

        case "audio.volume":
            let gain = decibels(step["change"], default: 6)
            job.process = { samples, _, _ in apply(gain: gain, to: samples) }

        case "audio.normalize":
            let peakTarget: Float = 0.891 // −1 dBFS, so the result never clips
            var peak: Float = 0
            let loudness = try measureLoudness(source, peak: &peak)
            guard peak > 0.0001, let loudness else { throw PipelineError.failed("There is nothing to normalize: the audio is silent.") }
            var gain = peakTarget / peak
            if step["target"] != "peak" {
                let target = Double(step["target"].split(separator: " ").first ?? "") ?? -16
                // Loud enough to reach the target, but never past the peak limit.
                gain = min(gain, Float(pow(10, (target - loudness) / 20)))
            }
            job.process = { samples, _, _ in apply(gain: gain, to: samples) }

        case "audio.speed":
            let factor = Double(step["speed"].dropLast()) ?? 1
            let retimed = AVMutableComposition()
            guard factor > 0, let track = retimed.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                throw PipelineError.failed("Could not change the speed of this audio.")
            }
            let whole = try await source.track.load(.timeRange)
            try track.insertTimeRange(whole, of: source.track, at: .zero)
            track.scaleTimeRange(CMTimeRange(start: .zero, duration: whole.duration),
                                 toDuration: CMTime(seconds: whole.duration.seconds / factor, preferredTimescale: 44_100))
            job.asset = retimed
            job.tracks = [track]
            job.duration = source.duration / factor
            job.pitch = step["pitch"] == "shift" ? .varispeed : .spectral

        case "audio.fade":
            let (length, seconds) = (source.duration, (max(0, step.double("in") ?? 0), max(0, step.double("out") ?? 0)))
            guard seconds.0 + seconds.1 > 0 else { throw PipelineError.failed("Fade needs a fade-in or fade-out length.") }
            let channels = job.channels
            job.process = { samples, start, rate in
                let (total, fadeIn, fadeOut) = (Int(length * rate), Int(seconds.0 * rate), Int(seconds.1 * rate))
                for frame in 0..<(samples.count / channels) {
                    let position = start + frame
                    var gain: Float = 1
                    if position < fadeIn { gain = Float(position) / Float(fadeIn) }
                    if total - position < fadeOut { gain = min(gain, Float(max(0, total - position)) / Float(fadeOut)) }
                    if gain < 1 {
                        for channel in 0..<channels { samples[frame * channels + channel] *= gain }
                    }
                }
            }

        case "audio.waveform":
            return try waveform(step, source)

        default:
            throw PipelineError.failed("Unknown audio tool \(step.toolID).")
        }
        return .file(try await render(job, progress: progress), type: .audio)
    }

    /// Plays every input one after another.
    static func join(_ step: Step, _ values: [PipeValue], progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        let joined = AVMutableComposition()
        guard let track = joined.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw PipelineError.failed("Could not join the audio.")
        }
        let gap = CMTime(seconds: max(0, step.double("gap") ?? 0), preferredTimescale: 44_100)
        var cursor = CMTime.zero
        var sources: [AudioSource] = []
        for value in values {
            guard let url = value.url else { continue }
            let source = try await AudioSource.load(url)
            let range = try await source.track.load(.timeRange)
            if !sources.isEmpty { cursor = cursor + gap }
            try track.insertTimeRange(range, of: source.track, at: cursor)
            cursor = cursor + range.duration
            sources.append(source)
        }
        guard let first = sources.first else { throw PipelineError.failed("Join needs at least one audio file.") }
        var job = Render(first)
        job.asset = joined
        job.tracks = [track]
        job.duration = cursor.seconds
        job.sampleRate = sources.map(\.sampleRate).max() ?? 44_100
        job.channels = min(2, sources.map(\.channels).max() ?? 2)
        if !sources.allSatisfy(\.isPCM) {
            let loudest = sources.map { source -> Int in
                if case .aac(let bitrate) = source.matchingOutput { return bitrate }
                return 96_000 * min(2, source.channels)
            }.max() ?? 128_000
            job.output = sources.allSatisfy(\.isLossless) ? .lossless : .aac(bitrate: loudest)
        }
        return .file(try await render(job, progress: progress), type: .audio)
    }

    // MARK: Cutting

    /// Keeps a time range. AAC and Apple Lossless are copied without re-encoding.
    private static func cut(_ source: AudioSource, from: Double, to: Double, job: Render,
                            progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        let range = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 44_100),
                                end: CMTime(seconds: to, preferredTimescale: 44_100))
        if [kAudioFormatMPEG4AAC, kAudioFormatAppleLossless].contains(source.formatID),
           let export = AVAssetExportSession(asset: source.asset, presetName: AVAssetExportPresetPassthrough),
           export.supportedFileTypes.contains(.m4a) {
            let output = Temp.url(ext: "m4a")
            export.outputURL = output
            export.outputFileType = .m4a
            export.timeRange = range
            await export.export()
            if export.status == .completed { return .file(output, type: .audio) }
            try? FileManager.default.removeItem(at: output)
        }
        var job = job
        job.timeRange = range
        job.duration = to - from
        return .file(try await render(job, progress: progress), type: .audio)
    }

    // MARK: Samples

    private static func decibels(_ text: String, default fallback: Double) -> Float {
        let value = Double(text.split(separator: " ").first ?? "") ?? fallback
        return Float(pow(10, value / 20))
    }

    private static func apply(gain: Float, to samples: UnsafeMutableBufferPointer<Float>) {
        guard let base = samples.baseAddress else { return }
        var gain = gain, low: Float = -1, high: Float = 1
        vDSP_vsmul(base, 1, &gain, base, 1, vDSP_Length(samples.count))
        vDSP_vclip(base, 1, &low, &high, base, 1, vDSP_Length(samples.count))
    }

    /// Integrated loudness in LUFS (ITU-R BS.1770: K-weighting, 400 ms blocks, two gates),
    /// or nil for silence. Also reports the highest sample.
    private static func measureLoudness(_ source: AudioSource, peak: inout Float) throws -> Double? {
        let channels = min(2, source.channels)
        // The published filter coefficients are for 48 kHz, so the audio is decoded at that rate.
        let shelf = (b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585])
        let highPass = (b: [1.0, -2.0, 1.0], a: [-1.99004745483398, 0.99007225036621])
        var state = [[Double]](repeating: [0, 0, 0, 0], count: channels) // two filter memories per stage
        let hop = 4800 // 100 ms
        var hops: [Double] = []
        var sum = 0.0, count = 0, highest: Float = 0

        try scan(source, sampleRate: 48_000, channels: channels) { samples in
            var top: Float = 0
            vDSP_maxmgv(samples.baseAddress!, 1, &top, vDSP_Length(samples.count))
            highest = max(highest, top)
            for frame in 0..<(samples.count / channels) {
                for channel in 0..<channels {
                    let x = Double(samples[frame * channels + channel])
                    // Transposed direct form II, twice.
                    let y1 = shelf.b[0] * x + state[channel][0]
                    state[channel][0] = shelf.b[1] * x - shelf.a[0] * y1 + state[channel][1]
                    state[channel][1] = shelf.b[2] * x - shelf.a[1] * y1
                    let y2 = highPass.b[0] * y1 + state[channel][2]
                    state[channel][2] = highPass.b[1] * y1 - highPass.a[0] * y2 + state[channel][3]
                    state[channel][3] = highPass.b[2] * y1 - highPass.a[1] * y2
                    sum += y2 * y2
                }
                count += 1
                if count == hop {
                    hops.append(sum / Double(hop))
                    sum = 0
                    count = 0
                }
            }
        }
        peak = highest
        if hops.count < 4 {
            // Shorter than one block: use everything there is.
            let total = hops.reduce(0, +) * Double(hop) + sum
            let frames = hops.count * hop + count
            return frames > 0 && total > 0 ? -0.691 + 10 * log10(total / Double(frames)) : nil
        }
        let blocks = (0...(hops.count - 4)).map { (hops[$0] + hops[$0 + 1] + hops[$0 + 2] + hops[$0 + 3]) / 4 }
        func loudness(_ energy: Double) -> Double { -0.691 + 10 * log10(energy) }
        let audible = blocks.filter { $0 > 0 && loudness($0) > -70 }
        guard !audible.isEmpty else { return nil }
        let relative = loudness(audible.reduce(0, +) / Double(audible.count)) - 10
        let gated = audible.filter { loudness($0) > relative }
        guard !gated.isEmpty else { return nil }
        return loudness(gated.reduce(0, +) / Double(gated.count))
    }

    private static func pcmSettings(sampleRate: Double, channels: Int) -> [String: Any] {
        [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: channels,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
    }

    /// Decodes the audio and hands over its samples, interleaved, a buffer at a time.
    static func scan(_ source: AudioSource, sampleRate: Double, channels: Int,
                     _ body: (UnsafeBufferPointer<Float>) -> Void) throws {
        let reader = try AVAssetReader(asset: source.asset)
        let output = AVAssetReaderAudioMixOutput(audioTracks: [source.track],
                                                 audioSettings: pcmSettings(sampleRate: sampleRate, channels: channels))
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? PipelineError.failed("Could not read the audio.") }
        var samples: [Float] = []
        while let buffer = output.copyNextSampleBuffer() {
            if Task.isCancelled {
                reader.cancelReading()
                throw PipelineError.cancelled
            }
            guard copy(buffer, into: &samples) else { continue }
            samples.withUnsafeBufferPointer(body)
        }
        if reader.status == .failed { throw reader.error ?? PipelineError.failed("Reading the audio failed.") }
    }

    private static func copy(_ buffer: CMSampleBuffer, into samples: inout [Float]) -> Bool {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { return false }
        let length = CMBlockBufferGetDataLength(block)
        guard length >= 4 else { return false }
        samples = [Float](repeating: 0, count: length / 4)
        let status = samples.withUnsafeMutableBytes {
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length / 4 * 4, destination: $0.baseAddress!)
        }
        return status == kCMBlockBufferNoErr
    }

    // MARK: Encoding

    private static let aacRates: [Double] = [48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8000]

    /// AAC settings the encoder accepts: low bitrates only work at lower sample rates.
    static func aacSettings(sampleRate: Double, channels: Int, bitrate: Int) -> [String: Any] {
        let rates = aacRates.filter { $0 <= sampleRate + 1 }
        for rate in rates.isEmpty ? [8000] : rates {
            let base: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: channels]
            guard let pcm = AVAudioFormat(standardFormatWithSampleRate: rate, channels: AVAudioChannelCount(channels)),
                  let aac = AVAudioFormat(settings: base),
                  let allowed = AVAudioConverter(from: pcm, to: aac)?.applicableEncodeBitRates?.map(\.intValue),
                  let lowest = allowed.min() else { continue }
            // Drop to a lower sample rate when this one can't go as low as asked.
            if bitrate < lowest, rate != rates.last { continue }
            let best = allowed.filter { $0 <= bitrate }.max() ?? lowest
            return base.merging([AVEncoderBitRateKey: best]) { $1 }
        }
        return [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: channels]
    }

    static func render(_ job: Render, progress: @escaping @Sendable (Double) -> Void) async throws -> URL {
        var settings: [String: Any]
        let fileType: AVFileType
        switch job.output {
        case .aac(let bitrate):
            settings = aacSettings(sampleRate: job.sampleRate, channels: job.channels, bitrate: bitrate)
            fileType = .m4a
        case .lossless:
            settings = [AVFormatIDKey: kAudioFormatAppleLossless, AVSampleRateKey: min(job.sampleRate, 192_000),
                        AVNumberOfChannelsKey: job.channels, AVEncoderBitDepthHintKey: job.bitDepth]
            fileType = .m4a
        case .wav:
            settings = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: job.sampleRate,
                        AVNumberOfChannelsKey: job.channels, AVLinearPCMBitDepthKey: job.bitDepth,
                        AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
                        AVLinearPCMIsNonInterleaved: false]
            fileType = .wav
        }
        // Decode at the rate that will be written, so `process` sees the final samples.
        let sampleRate = settings[AVSampleRateKey] as? Double ?? job.sampleRate

        let reader = try AVAssetReader(asset: job.asset)
        if let range = job.timeRange { reader.timeRange = range }
        let output = AVAssetReaderAudioMixOutput(audioTracks: job.tracks,
                                                 audioSettings: pcmSettings(sampleRate: sampleRate, channels: job.channels))
        if let pitch = job.pitch { output.audioTimePitchAlgorithm = pitch }
        reader.add(output)

        let url = Temp.url(ext: fileType == .wav ? "wav" : "m4a")
        let writer = try AVAssetWriter(outputURL: url, fileType: fileType)
        guard writer.canApply(outputSettings: settings, forMediaType: .audio) else {
            throw PipelineError.failed("This device can't encode audio with those settings.")
        }
        let input = AVAssetWriterInput(mediaType: .audio, outputSettings: settings)
        input.expectsMediaDataInRealTime = false
        writer.add(input)

        guard reader.startReading() else { throw reader.error ?? PipelineError.failed("Could not read the audio.") }
        guard writer.startWriting() else { throw writer.error ?? PipelineError.failed("Could not start writing.") }
        writer.startSession(atSourceTime: .zero)

        let total = max(1, job.duration * sampleRate)
        let process = job.process
        let queue = DispatchQueue(label: "pipeline.audio")
        var failure: Error?
        await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                var frame = 0
                var samples: [Float] = []
                input.requestMediaDataWhenReady(on: queue) {
                    while input.isReadyForMoreMediaData {
                        guard let buffer = output.copyNextSampleBuffer() else {
                            input.markAsFinished()
                            continuation.resume()
                            return
                        }
                        let frames = CMSampleBufferGetNumSamples(buffer)
                        guard frames > 0, copy(buffer, into: &samples),
                              let format = CMSampleBufferGetFormatDescription(buffer) else { continue }
                        samples.withUnsafeMutableBufferPointer { process?($0, frame, sampleRate) }
                        do {
                            let rebuilt = try sampleBuffer(samples, format: format, frames: frames,
                                                           time: CMTime(value: CMTimeValue(frame), timescale: CMTimeScale(sampleRate)))
                            guard input.append(rebuilt) else { throw PipelineError.failed("Writing the audio failed.") }
                        } catch {
                            failure = error
                            reader.cancelReading()
                            input.markAsFinished()
                            continuation.resume()
                            return
                        }
                        frame += frames
                        progress(min(1, Double(frame) / total))
                    }
                }
            }
        } onCancel: {
            reader.cancelReading()
        }

        func abandon() {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
        }
        if let failure {
            abandon()
            throw writer.error ?? failure
        }
        if Task.isCancelled || reader.status == .cancelled {
            abandon()
            throw PipelineError.cancelled
        }
        if reader.status == .failed {
            abandon()
            throw reader.error ?? PipelineError.failed("Reading the audio failed.")
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            try? FileManager.default.removeItem(at: url)
            throw writer.error ?? PipelineError.failed("Writing the audio failed.")
        }
        return url
    }

    private static func sampleBuffer(_ samples: [Float], format: CMFormatDescription, frames: Int, time: CMTime) throws -> CMSampleBuffer {
        let length = samples.count * MemoryLayout<Float>.size
        var block: CMBlockBuffer?
        var status = CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: length, blockAllocator: kCFAllocatorDefault,
            customBlockSource: nil, offsetToData: 0, dataLength: length, flags: 0, blockBufferOut: &block)
        guard status == kCMBlockBufferNoErr, let block else { throw PipelineError.failed("Out of memory while processing audio.") }
        status = samples.withUnsafeBytes {
            CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: length)
        }
        var buffer: CMSampleBuffer?
        if status == kCMBlockBufferNoErr {
            status = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
                allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format, sampleCount: frames,
                presentationTimeStamp: time, packetDescriptions: nil, sampleBufferOut: &buffer)
        }
        guard status == noErr, let buffer else { throw PipelineError.failed("Processing the audio failed.") }
        return buffer
    }

    // MARK: Waveform

    private static func waveform(_ step: Step, _ source: AudioSource) throws -> PipeValue {
        let parts = step["size"].split(separator: "x").compactMap { Double($0) }
        let size = parts.count == 2 ? CGSize(width: parts[0], height: parts[1]) : CGSize(width: 1200, height: 300)
        let filled = step["style"] == "filled"
        // Bars are 4 px wide with a 3 px gap; the filled style has a value for every pixel.
        let pitch: CGFloat = filled ? 1 : 7
        let margin = size.width * 0.04
        let columns = max(1, Int((size.width - margin * 2) / pitch))

        let rate = 8000.0
        let total = max(1, Int(source.duration * rate))
        var peaks = [Float](repeating: 0, count: columns)
        var frame = 0
        try scan(source, sampleRate: rate, channels: 1) { samples in
            for (index, sample) in samples.enumerated() {
                let column = min(columns - 1, (frame + index) * columns / total)
                peaks[column] = max(peaks[column], abs(sample))
            }
            frame += samples.count
        }
        // Quiet recordings still fill the picture.
        let loudest = max(peaks.max() ?? 0, 0.0001)

        let colors: [String: UIColor] = [
            "blue": .systemBlue, "black": .black, "white": .white, "red": .systemRed,
            "green": .systemGreen, "orange": .systemOrange, "purple": .systemPurple,
        ]
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = step["background"] != "transparent"
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            if step["background"] != "transparent" {
                (step["background"] == "black" ? UIColor.black : UIColor.white).setFill()
                context.fill(CGRect(origin: .zero, size: size))
            }
            (colors[step["color"]] ?? .systemBlue).setFill()
            let reach = size.height * 0.42
            for (column, peak) in peaks.enumerated() {
                let height = max(filled ? 1 : 4, CGFloat(peak / loudest) * reach * 2)
                let rect = CGRect(x: margin + CGFloat(column) * pitch, y: size.height / 2 - height / 2,
                                  width: filled ? 1 : 4, height: height)
                if filled { context.fill(rect) } else { UIBezierPath(roundedRect: rect, cornerRadius: 2).fill() }
            }
        }
        guard let cgImage = image.cgImage else { throw PipelineError.failed("Drawing the waveform failed.") }
        let output = Temp.url(ext: "png")
        try ImageTools.encode(cgImage, format: "png", quality: 1).write(to: output)
        return .file(output, type: .image)
    }
}
