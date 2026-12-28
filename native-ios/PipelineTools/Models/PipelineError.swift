import Foundation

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
