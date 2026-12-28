import AVFoundation

/// Runs a `TranscodePlan` on the device with AVFoundation's hardware codecs.
enum VideoTranscoder {
    /// Returns the URL of the finished file in the temporary directory.
    static func run(info: VideoInfo, plan: TranscodePlan, progress: @escaping @Sendable (Double) -> Void) async throws -> URL {
        let asset = AVURLAsset(url: info.url)
        let url = plan.reencode
            ? try await encode(asset: asset, plan: plan, progress: progress)
            : try await passthrough(asset: asset, plan: plan, progress: progress)
        if Task.isCancelled {
            try? FileManager.default.removeItem(at: url)
            throw PipelineError.cancelled
        }
        return url
    }

    private static func outputURL(ext: String) -> URL { Temp.url(ext: ext) }

    // MARK: Re-encode

    private static func encode(asset: AVURLAsset, plan: TranscodePlan, progress: @escaping @Sendable (Double) -> Void) async throws -> URL {
        guard let sourceVideo = try await asset.loadTracks(withMediaType: .video).first else {
            throw PipelineError.noVideoTrack
        }
        let (natural, transform) = try await sourceVideo.load(.naturalSize, .preferredTransform)
        let sourceAudio = plan.audioBitrate > 0 ? try await asset.loadTracks(withMediaType: .audio).first : nil

        // What gets read: the source itself, or a retimed copy of the kept part when the speed changes.
        var readAsset: AVAsset = asset
        var videoTrack: AVAssetTrack = sourceVideo
        var audioTrack: AVAssetTrack? = sourceAudio
        var readRange = plan.timeRange
        if plan.speed != 1 {
            let retimed = AVMutableComposition()
            guard let video = retimed.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                throw PipelineError.failed("Could not change the speed of this video.")
            }
            try await insert(sourceVideo, range: plan.timeRange, into: video)
            videoTrack = video
            if let sourceAudio,
               let audio = retimed.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                try await insert(sourceAudio, range: plan.timeRange, into: audio)
                audioTrack = audio
            }
            let scaled = CMTime(seconds: plan.duration, preferredTimescale: 600)
            retimed.scaleTimeRange(CMTimeRange(start: .zero, duration: plan.timeRange.duration), toDuration: scaled)
            readAsset = retimed
            readRange = CMTimeRange(start: .zero, duration: scaled)
        }
        let assetDuration = try await readAsset.load(.duration)

        // Rotate into display orientation, then apply the plan's rotate, crop, pad and scale.
        let rect = CGRect(origin: .zero, size: natural).applying(transform)
        let layerTransform = transform
            .concatenating(CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
            .concatenating(plan.displayTransform)
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
        layer.setTransform(layerTransform, at: .zero)
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: assetDuration)
        instruction.layerInstructions = [layer]
        // Only plain RGB colours are honoured here; a grey-space colour is ignored.
        let shade: CGFloat = plan.whiteBackground ? 1 : 0
        instruction.backgroundColor = CGColor(red: shade, green: shade, blue: shade, alpha: 1)

        let composition = AVMutableVideoComposition()
        composition.renderSize = plan.outputSize
        composition.frameDuration = CMTime(value: 1000, timescale: CMTimeScale((plan.fps * 1000).rounded()))
        composition.instructions = [instruction]
        // HDR sources are tone-mapped to SDR.
        composition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
        composition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
        composition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

        let reader = try AVAssetReader(asset: readAsset)
        reader.timeRange = readRange

        let videoOutput = AVAssetReaderVideoCompositionOutput(
            videoTracks: [videoTrack],
            videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        videoOutput.videoComposition = composition
        videoOutput.alwaysCopiesSampleData = false
        reader.add(videoOutput)

        let url = outputURL(ext: "mp4")
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        writer.metadata = await plan.metadataItems(of: asset)

        var compression: [String: Any] = [
            AVVideoAverageBitRateKey: Int(plan.videoBitrate),
            AVVideoExpectedSourceFrameRateKey: Int(plan.fps.rounded()),
            AVVideoMaxKeyFrameIntervalKey: Int((plan.fps * 2).rounded()),
        ]
        if plan.codec == .h264 {
            compression[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel
        }
        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: plan.codec == .hevc ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
            AVVideoWidthKey: Int(plan.outputSize.width),
            AVVideoHeightKey: Int(plan.outputSize.height),
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
            AVVideoCompressionPropertiesKey: compression,
        ])
        videoInput.expectsMediaDataInRealTime = false
        writer.add(videoInput)

        var audio: (AVAssetReaderOutput, AVAssetWriterInput)?
        if let audioTrack {
            var channels = 2
            if let format = try await (sourceAudio ?? audioTrack).load(.formatDescriptions).first,
               let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee {
                channels = min(2, max(1, Int(asbd.mChannelsPerFrame)))
            }
            let output = AVAssetReaderAudioMixOutput(audioTracks: [audioTrack], audioSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: 44_100,
                AVNumberOfChannelsKey: channels,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false,
            ])
            if plan.speed != 1 { output.audioTimePitchAlgorithm = plan.shiftsPitch ? .varispeed : .spectral }
            reader.add(output)
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 44_100,
                AVNumberOfChannelsKey: channels,
                AVEncoderBitRateKey: Int(plan.audioBitrate) * channels / 2,
            ])
            input.expectsMediaDataInRealTime = false
            writer.add(input)
            audio = (output, input)
        }

        guard reader.startReading() else {
            throw reader.error ?? PipelineError.failed("Could not read the video.")
        }
        guard writer.startWriting() else {
            throw writer.error ?? PipelineError.failed("Could not start writing.")
        }
        writer.startSession(atSourceTime: readRange.start)

        let start = readRange.start.seconds
        let duration = readRange.duration.seconds
        await withTaskCancellationHandler {
            async let videoDone: Void = pump(from: videoOutput, to: videoInput, label: "video") { time in
                progress(min(1, max(0, (time.seconds - start) / duration)))
            }
            if let (output, input) = audio {
                async let audioDone: Void = pump(from: output, to: input, label: "audio", onSample: nil)
                _ = await (videoDone, audioDone)
            } else {
                await videoDone
            }
        } onCancel: {
            reader.cancelReading()
        }

        if Task.isCancelled || reader.status == .cancelled {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
            throw PipelineError.cancelled
        }
        if reader.status == .failed {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
            throw reader.error ?? PipelineError.failed("Reading the video failed.")
        }
        // Retimed sound can run a moment past the picture; both stop together.
        if plan.speed != 1 { writer.endSession(atSourceTime: readRange.end) }
        await writer.finishWriting()
        guard writer.status == .completed else {
            try? FileManager.default.removeItem(at: url)
            throw writer.error ?? PipelineError.failed("Writing the video failed.")
        }
        return url
    }

    /// Adds the part of `source` inside `range` to a composition track, keeping its place in time.
    private static func insert(_ source: AVAssetTrack, range: CMTimeRange, into track: AVMutableCompositionTrack) async throws {
        let available = range.intersection(try await source.load(.timeRange))
        guard available.duration > .zero else { return }
        try track.insertTimeRange(available, of: source, at: available.start - range.start)
    }

    /// Moves samples from a reader output to a writer input until the output runs dry.
    private static func pump(from output: AVAssetReaderOutput, to input: AVAssetWriterInput, label: String,
                             onSample: ((CMTime) -> Void)?) async {
        let queue = DispatchQueue(label: "pipeline.transcode.\(label)")
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            input.requestMediaDataWhenReady(on: queue) {
                while input.isReadyForMoreMediaData {
                    guard let sample = output.copyNextSampleBuffer(), input.append(sample) else {
                        input.markAsFinished()
                        continuation.resume()
                        return
                    }
                    onSample?(CMSampleBufferGetPresentationTimeStamp(sample))
                }
            }
        }
    }

    // MARK: Passthrough (trim / remove audio only)

    private static func passthrough(asset: AVURLAsset, plan: TranscodePlan, progress: @escaping @Sendable (Double) -> Void) async throws -> URL {
        let composition = AVMutableComposition()
        guard let sourceVideo = try await asset.loadTracks(withMediaType: .video).first,
              let video = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw PipelineError.noVideoTrack
        }
        try video.insertTimeRange(plan.timeRange, of: sourceVideo, at: .zero)
        var preferred = try await sourceVideo.load(.preferredTransform)
        if plan.quarterTurns != 0 {
            // Turning is only a flag in the file: players rotate the picture, the frames are untouched.
            let rect = CGRect(origin: .zero, size: try await sourceVideo.load(.naturalSize)).applying(preferred)
            var size = CGSize(width: abs(rect.width), height: abs(rect.height))
            preferred = preferred.concatenating(CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
            for _ in 0..<plan.quarterTurns {
                preferred = preferred.concatenating(CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: size.height, ty: 0))
                size = CGSize(width: size.height, height: size.width)
            }
        }
        video.preferredTransform = preferred

        if plan.audioBitrate > 0, let sourceAudio = try await asset.loadTracks(withMediaType: .audio).first,
           let audio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            try audio.insertTimeRange(plan.timeRange, of: sourceAudio, at: .zero)
        }

        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) else {
            throw PipelineError.failed("This video can't be copied without re-encoding. Add a Compress step.")
        }
        let type: AVFileType = export.supportedFileTypes.contains(.mp4) && asset.url.pathExtension.lowercased() != "mov" ? .mp4 : .mov
        let url = outputURL(ext: type == .mp4 ? "mp4" : "mov")
        export.outputURL = url
        export.outputFileType = type
        export.shouldOptimizeForNetworkUse = true
        export.metadata = await plan.metadataItems(of: asset)

        let ticker = Task {
            while !Task.isCancelled {
                progress(Double(export.progress))
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
        defer { ticker.cancel() }

        await withTaskCancellationHandler {
            await export.export()
        } onCancel: {
            export.cancelExport()
        }

        switch export.status {
        case .completed: return url
        case .cancelled:
            try? FileManager.default.removeItem(at: url)
            throw PipelineError.cancelled
        default:
            try? FileManager.default.removeItem(at: url)
            throw export.error ?? PipelineError.failed("Copying the video failed.")
        }
    }
}
