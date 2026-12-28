import AVFoundation

enum Quality: String { case low, medium, high }

enum Codec: String {
    case hevc, h264
    var title: String { self == .hevc ? "HEVC" : "H.264" }
}

/// A pipeline collapsed into one pass over the video.
///
/// The web tool runs FFmpeg once per step, re-encoding each time. On a phone
/// that would be slow and would lose quality at every step, so the steps are
/// folded into a single set of output settings instead.
struct TranscodePlan {
    enum Metadata { case keep, noLocation, none }

    /// The part of the source that is kept, in the source's own time.
    let timeRange: CMTimeRange
    /// 2 plays twice as fast.
    let speed: Double
    let outputSize: CGSize
    /// Maps the source, as it is displayed, onto the output frame: rotate, crop, pad and scale.
    let displayTransform: CGAffineTransform
    /// Clockwise quarter turns, applied as a flag when the streams are copied.
    let quarterTurns: Int
    let whiteBackground: Bool
    let fps: Double
    let codec: Codec
    let videoBitrate: Double
    /// 0 when the output has no audio.
    let audioBitrate: Double
    /// Lets the pitch follow the speed instead of correcting it.
    let shiftsPitch: Bool
    /// False when only trims, rotation, audio removal or metadata are requested: streams are copied untouched.
    let reencode: Bool
    let metadata: Metadata

    /// Length of the result.
    var duration: Double { timeRange.duration.seconds / speed }

    var estimatedBytes: Int64 {
        Int64((videoBitrate + audioBitrate) * duration / 8 * 1.01)
    }

    init(steps: [Step], info: VideoInfo) throws {
        // The steps are applied in order to a running picture of the result.
        var start = 0.0, length = info.duration, speed = 1.0
        var canvas = info.size
        var transform = CGAffineTransform.identity
        var turns = 0
        var rendered = false
        var white = false
        var quality: Quality?
        var codec = Codec.hevc
        var maxFPS: Int?
        var removeAudio = false, shiftsPitch = false
        var metadata = Metadata.keep

        for step in steps {
            switch step.toolID {
            case "video.truncate-start":
                let cut = max(0, step.double("seconds") ?? 0) * speed
                start += cut
                length -= cut
            case "video.truncate-end":
                length -= max(0, step.double("seconds") ?? 0) * speed
            case "video.trim":
                let current = length / speed
                let from = try TimeCode.seconds(step, "start") ?? 0
                let to = min(try TimeCode.seconds(step, "end") ?? current, current)
                guard to > from else {
                    throw PipelineError.failed(
                        "Trim keeps \(Format.duration(from)) to \(Format.duration(to)), which is nothing. The video is \(Format.duration(current)) long at that step.")
                }
                start += from * speed
                length = (to - from) * speed
            case "video.speed":
                speed *= Double(step["speed"].dropLast()) ?? 1
                if step["audio"] == "mute" { removeAudio = true }
                if step["audio"] == "shift-pitch" { shiftsPitch = true }
            case "video.resize":
                let side = CGFloat(Int(step["preset"].dropLast()) ?? 720)
                let scale = min(1, side / min(canvas.width, canvas.height)) // never upscales
                if scale < 1 {
                    transform = transform.concatenating(CGAffineTransform(scaleX: scale, y: scale))
                    canvas = CGSize(width: canvas.width * scale, height: canvas.height * scale)
                    rendered = true
                }
            case "video.rotate":
                let quarters = (((step.int("degrees") ?? 90) / 90) % 4 + 4) % 4
                for _ in 0..<quarters {
                    // (x, y) → (height − y, x): a quarter turn clockwise as seen on screen.
                    transform = transform.concatenating(CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: canvas.height, ty: 0))
                    canvas = CGSize(width: canvas.height, height: canvas.width)
                }
                turns = (turns + quarters) % 4
            case "video.crop-to-ratio":
                let target = Ratio.fit(canvas, to: try Ratio.parse(step["ratio"]), inside: true)
                let offset = Ratio.offset(step["position"], slack: CGSize(width: canvas.width - target.width,
                                                                         height: canvas.height - target.height))
                transform = transform.concatenating(CGAffineTransform(translationX: -offset.x, y: -offset.y))
                if abs(target.width - canvas.width) + abs(target.height - canvas.height) > 1 { rendered = true }
                canvas = target
            case "video.pad-to-ratio":
                let target = Ratio.fit(canvas, to: try Ratio.parse(step["ratio"]), inside: false)
                transform = transform.concatenating(CGAffineTransform(
                    translationX: (target.width - canvas.width) / 2, y: (target.height - canvas.height) / 2))
                if abs(target.width - canvas.width) + abs(target.height - canvas.height) > 1 {
                    rendered = true
                    white = step["background"] == "white"
                }
                canvas = target
            case "video.limit-fps": maxFPS = min(maxFPS ?? .max, step.int("fps") ?? 30)
            case "video.extract-video": removeAudio = true
            case "video.strip-metadata":
                if step["remove"] == "everything" { metadata = .none } else if metadata == .keep { metadata = .noLocation }
            case "video.compress":
                quality = Quality(rawValue: step["quality"]) ?? .medium
                codec = Codec(rawValue: step["codec"]) ?? .hevc
            default: break
            }
        }

        guard length > 0.05, length / speed > 0.05 else { throw PipelineError.trimTooLong }
        timeRange = CMTimeRange(
            start: CMTime(seconds: start, preferredTimescale: 600),
            duration: CMTime(seconds: length, preferredTimescale: 600))
        self.speed = speed
        self.shiftsPitch = shiftsPitch
        self.metadata = metadata
        quarterTurns = turns
        whiteBackground = white

        // Encoders want even dimensions.
        outputSize = CGSize(width: Self.even(canvas.width), height: Self.even(canvas.height))
        displayTransform = transform.concatenating(CGAffineTransform(
            scaleX: outputSize.width / canvas.width, y: outputSize.height / canvas.height))

        // Speeding up drops frames instead of raising the frame rate; slowing down lowers it.
        let natural = info.fps * min(1, speed)
        fps = max(1, min(natural, Double(maxFPS ?? .max)))
        let fpsReduced = Double(maxFPS ?? .max) < natural - 0.5
        reencode = quality != nil || rendered || fpsReduced || speed != 1
        self.codec = quality == nil && !info.isHEVC ? .h264 : codec

        let keepAudio = info.hasAudio && !removeAudio
        if reencode {
            // Steps without a compress step keep quality high.
            let target = Self.bitrate(size: outputSize, fps: fps, quality: quality ?? .high, codec: self.codec)
            // Never spend more bits than the source has; HEVC needs fewer than an H.264 source.
            let sourceShare = Double(outputSize.width * outputSize.height) / Double(info.size.width * info.size.height)
            let efficiency = self.codec == .hevc && !info.isHEVC ? 0.7 : (self.codec == .h264 && info.isHEVC ? 1.4 : 0.9)
            let cap = info.videoBitrate * pow(min(1, sourceShare), 0.75) * efficiency * min(1, speed)
            videoBitrate = info.videoBitrate > 0 ? min(target, cap) : target
            audioBitrate = keepAudio ? (quality == .low ? 96_000 : 128_000) : 0
        } else {
            videoBitrate = info.videoBitrate
            audioBitrate = keepAudio ? info.audioBitrate : 0
        }
    }

    /// The source's metadata, minus whatever the plan removes.
    func metadataItems(of asset: AVAsset) async -> [AVMetadataItem] {
        guard metadata != .none, let items = try? await asset.load(.metadata) else { return [] }
        guard metadata == .noLocation else { return items }
        return items.filter { item in
            let identifier = item.identifier?.rawValue.lowercased() ?? ""
            return item.commonKey != .commonKeyLocation
                && !["location", "gps", "©xyz"].contains(where: identifier.contains)
        }
    }

    /// Bits-per-pixel heuristic, tuned so 1080p30 HEVC lands near 2 / 3.7 / 6 Mbps.
    static func bitrate(size: CGSize, fps: Double, quality: Quality, codec: Codec) -> Double {
        let bpp: Double = switch quality {
        case .low: 0.035
        case .medium: 0.06
        case .high: 0.1
        }
        let pixels = Double(size.width * size.height)
        // Small frames need more bits per pixel, large frames fewer.
        let sizeFactor = pow(1920 * 1080 / pixels, 0.25)
        // Extra frames above 30 fps are cheap to encode.
        let effectiveFPS = 30 * pow(fps / 30, 0.5)
        let codecFactor = codec == .hevc ? 1.0 : 1.5
        return bpp * pixels * effectiveFPS * sizeFactor * codecFactor
    }

    private static func even(_ value: CGFloat) -> CGFloat {
        max(2, (value / 2).rounded() * 2)
    }
}
