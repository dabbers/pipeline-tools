import AVFoundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Video tools that aren't part of the folded encode (that is `VideoTranscoder`).
enum VideoTools {
    static func run(_ step: Step, on value: PipeValue, progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        guard let url = value.url else { throw PipelineError.failed("No video file.") }
        switch step.toolID {
        case "video.extract-audio": return .file(try await audioFile(from: url), type: .audio)
        case "video.grab-frame": return try await grabFrame(url, ms: step.double("ms") ?? 0)
        case "video.to-gif": return try await gif(step, url, progress: progress)
        case "video.get-length":
            let duration = try await AVURLAsset(url: url).load(.duration).seconds
            switch step["format"] {
            case "milliseconds": return .text(String(Int((duration * 1000).rounded())))
            case "formatted":
                let (h, m, s) = (Int(duration) / 3600, (Int(duration) % 3600) / 60, duration.truncatingRemainder(dividingBy: 60))
                return .text(String(format: "%02d:%02d:%06.3f", h, m, s))
            default: return .text(String(duration))
            }
        case "video.get-resolution":
            let info = try await VideoInfo.load(url: url, thumbnail: false)
            let (w, h) = (Int(info.size.width), Int(info.size.height))
            return .text(step["format"] == "json" ? "{\"width\":\(w),\"height\":\(h)}" : "\(w),\(h)")
        default:
            throw PipelineError.failed("Unknown video tool \(step.toolID).")
        }
    }

    /// The video's sound as an M4A file.
    static func audioFile(from url: URL) async throws -> URL {
        let asset = AVURLAsset(url: url)
        guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else {
            throw PipelineError.failed("This video has no audio track.")
        }
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            throw PipelineError.failed("The audio can't be extracted from this video.")
        }
        let output = Temp.url(ext: "m4a")
        export.outputURL = output
        export.outputFileType = .m4a
        await export.export()
        guard export.status == .completed else {
            throw export.error ?? PipelineError.failed("Extracting audio failed.")
        }
        return output
    }

    private static func grabFrame(_ url: URL, ms: Double) async throws -> PipeValue {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let image = try await generator.image(at: CMTime(seconds: max(0, ms) / 1000, preferredTimescale: 600)).image
        let output = Temp.url(ext: "png")
        try ImageTools.encode(image, format: "png", quality: 1).write(to: output)
        return .file(output, type: .image)
    }

    static func frames(_ step: Step, _ value: PipeValue, progress: @escaping @Sendable (Double) -> Void) async throws -> [PipeValue] {
        guard let url = value.url else { throw PipelineError.failed("Choose a video.") }
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        guard let start = step.double("start"), let fps = step.double("fps"),
              let end = step["end"].isEmpty ? duration : step.double("end"),
              duration.isFinite, start >= 0, end <= duration, end > start, fps > 0, fps <= 60,
              (end-start)*fps <= 5000 else { throw PipelineError.failed("Choose a valid range and up to 5,000 frames.") }
        let count = Int(ceil((end-start)*fps))
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let format = step["format"] == "jpeg" ? "jpeg" : "png"
        var results: [PipeValue] = []
        do {
            for index in 0..<count {
                try Task.checkCancellation()
                let time = CMTime(seconds: start + Double(index)/fps, preferredTimescale: 60000)
                let image = try await generator.image(at: time).image
                let output = Temp.url(ext: format == "jpeg" ? "jpg" : "png")
                try autoreleasepool {
                    try ImageTools.encode(image, format: format, quality: 0.92).write(to: output, options: .atomic)
                }
                let suffix = String(format: "-%05d", index + 1)
                results.append(PipeValue.file(output, type: .image).titled(value.stem + suffix))
                progress(Double(index + 1)/Double(count))
            }
            return results
        } catch {
            results.compactMap(\.url).forEach { try? FileManager.default.removeItem(at: $0) }
            throw error
        }
    }

    // MARK: GIF

    private static let maxGIFFrames = 600

    private static func gif(_ step: Step, _ url: URL, progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        let info = try await VideoInfo.load(url: url, thumbnail: false)
        let fps = Double(step.int("fps") ?? 10)
        let count = Int((info.duration * fps).rounded(.down))
        guard count >= 1 else { throw PipelineError.failed("The video is too short to make a GIF.") }
        guard count <= maxGIFFrames else {
            throw PipelineError.failed(
                "This GIF would have \(count) frames, and \(maxGIFFrames) is the most that stays a sensible size. Add a trim step before it, or lower the frames per second.")
        }
        let width = min(CGFloat(step.int("width") ?? 480), info.size.width)
        let size = CGSize(width: width.rounded(), height: (info.size.height * width / info.size.width).rounded())

        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = size
        // Any frame within half a step will do, which is much faster than exact seeking.
        let slack = CMTime(seconds: 0.5 / fps, preferredTimescale: 600)
        generator.requestedTimeToleranceBefore = slack
        generator.requestedTimeToleranceAfter = slack

        let output = Temp.url(ext: "gif")
        guard let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.gif.identifier as CFString, count, nil) else {
            throw PipelineError.failed("GIFs can't be written on this device.")
        }
        CGImageDestinationSetProperties(destination, [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0],
        ] as CFDictionary)
        let frame = [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 1 / fps, kCGImagePropertyGIFUnclampedDelayTime: 1 / fps],
        ] as CFDictionary
        do {
            for index in 0..<count {
                if Task.isCancelled { throw PipelineError.cancelled }
                let time = CMTime(seconds: Double(index) / fps, preferredTimescale: 600)
                CGImageDestinationAddImage(destination, try await generator.image(at: time).image, frame)
                progress(Double(index + 1) / Double(count) * 0.9)
            }
            guard CGImageDestinationFinalize(destination) else { throw PipelineError.failed("Writing the GIF failed.") }
        } catch {
            try? FileManager.default.removeItem(at: output)
            throw error
        }
        return .file(output, type: .image)
    }

    // MARK: Join

    /// Plays every input one after another in a single video.
    static func join(_ step: Step, _ values: [PipeValue], progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        let joined = AVMutableComposition()
        guard let video = joined.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw PipelineError.failed("Could not join the videos.")
        }
        var audio: AVMutableCompositionTrack?
        var canvas = CGSize.zero
        var fps = 30.0
        var cursor = CMTime.zero
        var instructions: [AVMutableVideoCompositionInstruction] = []
        let fill = step["fit"] == "fill"

        for value in values {
            guard let url = value.url else { continue }
            let asset = AVURLAsset(url: url)
            guard let track = try await asset.loadTracks(withMediaType: .video).first else {
                throw PipelineError.failed("\(value.displayName) has no video track.")
            }
            let (natural, preferred, range, rate) = try await track.load(.naturalSize, .preferredTransform, .timeRange, .nominalFrameRate)
            let rect = CGRect(origin: .zero, size: natural).applying(preferred)
            let shown = CGSize(width: abs(rect.width), height: abs(rect.height))
            if canvas == .zero {
                // The first clip sets the shape; the size option sets how large.
                var scale: CGFloat = 1
                if let side = Int(step["size"].dropLast()) { scale = CGFloat(side) / min(shown.width, shown.height) }
                canvas = CGSize(width: even(shown.width * scale), height: even(shown.height * scale))
            }
            fps = max(fps, Double(rate))

            try video.insertTimeRange(range, of: track, at: cursor)
            if let sound = try await asset.loadTracks(withMediaType: .audio).first {
                if audio == nil { audio = joined.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) }
                let available = range.intersection(try await sound.load(.timeRange))
                if available.duration > .zero {
                    try audio?.insertTimeRange(available, of: sound, at: cursor + (available.start - range.start))
                }
            }

            // Upright, then scaled to fit inside the frame or to cover it, and centred.
            let ratios = (canvas.width / shown.width, canvas.height / shown.height)
            let scale = fill ? max(ratios.0, ratios.1) : min(ratios.0, ratios.1)
            let transform = preferred
                .concatenating(CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
                .concatenating(CGAffineTransform(scaleX: scale, y: scale))
                .concatenating(CGAffineTransform(translationX: (canvas.width - shown.width * scale) / 2,
                                                 y: (canvas.height - shown.height * scale) / 2))
            let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: video)
            layer.setTransform(transform, at: cursor)
            let instruction = AVMutableVideoCompositionInstruction()
            instruction.timeRange = CMTimeRange(start: cursor, duration: range.duration)
            instruction.layerInstructions = [layer]
            instructions.append(instruction)
            cursor = cursor + range.duration
        }
        guard !instructions.isEmpty else { throw PipelineError.failed("Join needs at least one video.") }

        let composition = AVMutableVideoComposition()
        composition.renderSize = canvas
        composition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(min(60, fps).rounded()))
        composition.instructions = instructions

        guard let export = AVAssetExportSession(asset: joined, presetName: AVAssetExportPresetHEVCHighestQuality)
                ?? AVAssetExportSession(asset: joined, presetName: AVAssetExportPresetHighestQuality) else {
            throw PipelineError.failed("This device can't join these videos.")
        }
        let output = Temp.url(ext: "mp4")
        export.outputURL = output
        export.outputFileType = .mp4
        export.videoComposition = composition
        export.shouldOptimizeForNetworkUse = true

        let watcher = Task {
            while !Task.isCancelled {
                progress(Double(export.progress))
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
        await withTaskCancellationHandler {
            await export.export()
        } onCancel: {
            export.cancelExport()
        }
        watcher.cancel()
        guard export.status == .completed else {
            try? FileManager.default.removeItem(at: output)
            if export.status == .cancelled || Task.isCancelled { throw PipelineError.cancelled }
            throw export.error ?? PipelineError.failed("Joining the videos failed.")
        }
        return .file(output, type: .video)
    }

    private static func even(_ value: CGFloat) -> CGFloat {
        max(2, (value / 2).rounded() * 2)
    }
}
