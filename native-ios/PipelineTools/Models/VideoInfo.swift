import AVFoundation
import UIKit

/// Everything the app needs to know about a source video.
struct VideoInfo {
    let url: URL
    let fileSize: Int64
    let duration: Double
    /// Display size, after the track's rotation is applied.
    let size: CGSize
    let fps: Double
    let videoBitrate: Double
    let codec: String
    let hasAudio: Bool
    let audioBitrate: Double
    let thumbnail: UIImage?

    var isHEVC: Bool { codec == "hvc1" || codec == "hev1" || codec == "dvh1" }

    var codecName: String {
        switch codec {
        case "avc1", "avc3": "H.264"
        case "hvc1", "hev1": "HEVC"
        case "dvh1": "Dolby Vision"
        case "apch", "apcn", "apcs", "apco", "ap4h": "ProRes"
        default: codec
        }
    }

    static func load(url: URL, thumbnail wantsThumbnail: Bool = true) async throws -> VideoInfo {
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        guard let video = try await asset.loadTracks(withMediaType: .video).first else {
            throw PipelineError.noVideoTrack
        }
        let (natural, transform, fps, bitrate, formats) = try await video.load(
            .naturalSize, .preferredTransform, .nominalFrameRate, .estimatedDataRate, .formatDescriptions)
        let rect = CGRect(origin: .zero, size: natural).applying(transform)

        var codec = "?"
        if let format = formats.first {
            codec = fourCC(CMFormatDescriptionGetMediaSubType(format))
        }

        var audioBitrate = 0.0
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        if let audio = audioTracks.first {
            audioBitrate = Double(try await audio.load(.estimatedDataRate))
        }

        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 480, height: 480)
        let thumbTime = CMTime(seconds: min(1, duration / 2), preferredTimescale: 600)
        let thumbnail = wantsThumbnail ? try? await generator.image(at: thumbTime).image : nil

        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return VideoInfo(
            url: url,
            fileSize: Int64(size),
            duration: duration,
            size: CGSize(width: abs(rect.width), height: abs(rect.height)),
            fps: fps > 0 ? Double(fps) : 30,
            videoBitrate: Double(bitrate),
            codec: codec,
            hasAudio: !audioTracks.isEmpty,
            audioBitrate: audioBitrate,
            thumbnail: thumbnail.map { UIImage(cgImage: $0) })
    }

    private static func fourCC(_ code: FourCharCode) -> String {
        let bytes = [24, 16, 8, 0].map { UInt8((code >> $0) & 0xFF) }
        return String(bytes: bytes, encoding: .ascii)?.trimmingCharacters(in: .whitespaces) ?? "?"
    }
}

enum PipelineError: LocalizedError {
    case noVideoTrack
    case trimTooLong
    case cancelled
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .noVideoTrack: "This file has no video track."
        case .trimTooLong: "The trim steps remove the whole video."
        case .cancelled: "Cancelled."
        case .failed(let message): message
        }
    }
}

enum Format {
    static func bytes(_ count: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: count, countStyle: .file)
    }

    static func duration(_ seconds: Double) -> String {
        let total = Int(seconds.rounded())
        let (h, m, s) = (total / 3600, (total % 3600) / 60, total % 60)
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    static func bitrate(_ bps: Double) -> String {
        bps >= 1_000_000 ? String(format: "%.1f Mbps", bps / 1_000_000) : String(format: "%.0f kbps", bps / 1000)
    }

    static func resolution(_ size: CGSize) -> String {
        "\(Int(size.width))×\(Int(size.height))"
    }
}
