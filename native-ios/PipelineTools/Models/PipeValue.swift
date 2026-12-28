import CoreGraphics
import Foundation
import UniformTypeIdentifiers

enum DataType: String, Codable, CaseIterable {
    case video, image, audio, pdf, text, binary

    static let all = Set(DataType.allCases)

    var symbol: String {
        switch self {
        case .video: "film"
        case .image: "photo"
        case .audio: "waveform"
        case .pdf: "doc.richtext"
        case .text: "text.alignleft"
        case .binary: "doc"
        }
    }

    var noun: String {
        switch self {
        case .video: "a video"
        case .image: "an image"
        case .audio: "audio"
        case .pdf: "a PDF"
        case .text: "text"
        case .binary: "a file"
        }
    }
}

/// What flows between steps: text in memory, everything else as a file.
struct PipeValue: Identifiable {
    let id = UUID()
    let type: DataType
    var text: String?
    var url: URL?
    var name: String
    /// What the finished file should be called, without the extension. Steps hand it on.
    var title: String?
    /// True when the title was chosen on purpose (rename, unzip, split), so it is used as is.
    var keepsName = false

    static func text(_ text: String) -> PipeValue {
        PipeValue(type: .text, text: text, url: nil, name: "text")
    }

    static func file(_ url: URL, type: DataType) -> PipeValue {
        PipeValue(type: type, text: nil, url: url, name: url.lastPathComponent)
    }

    /// Wraps a file, working out its type from the extension. Text files are read into memory.
    static func load(fileURL url: URL) -> PipeValue {
        let type = UTType(filenameExtension: url.pathExtension.lowercased())
        if let type {
            if type.conforms(to: .archive) { return .file(url, type: .binary) }
            if type.conforms(to: .movie) || type.conforms(to: .video) { return .file(url, type: .video) }
            if type.conforms(to: .image) { return .file(url, type: .image) }
            if type.conforms(to: .audio) { return .file(url, type: .audio) }
            if type.conforms(to: .pdf) { return .file(url, type: .pdf) }
        }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let looksLikeText = type.map { $0.conforms(to: .text) || $0.conforms(to: .json) || $0.conforms(to: .xml) } ?? false
        if looksLikeText || size < 2_000_000, let string = try? String(contentsOf: url, encoding: .utf8) {
            return PipeValue(type: .text, text: string, url: nil, name: url.lastPathComponent)
        }
        return .file(url, type: .binary)
    }

    func titled(_ title: String, exact: Bool = true) -> PipeValue {
        var copy = self
        copy.title = title
        copy.keepsName = exact
        return copy
    }

    /// The name to build the result's file name from.
    var stem: String {
        if let title, !title.isEmpty { return title }
        var stem = (displayName as NSString).deletingPathExtension
        if stem.hasSuffix("-pipeline") { stem.removeLast("-pipeline".count) }
        return stem.isEmpty || stem == "text" ? "output" : stem
    }

    /// The file name without the prefix the app adds to its temp copies.
    var displayName: String {
        name.replacingOccurrences(of: #"^input-[0-9A-F]{8}-"#, with: "", options: .regularExpression)
    }

    var byteCount: Int64 {
        if let text { return Int64(text.utf8.count) }
        guard let url else { return 0 }
        return Int64((try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
    }

    func data() throws -> Data {
        if let text { return Data(text.utf8) }
        guard let url else { throw PipelineError.failed("Nothing to read.") }
        return try Data(contentsOf: url, options: .mappedIfSafe)
    }

    var mimeType: String {
        if type == .text { return "text/plain" }
        return url.flatMap { UTType(filenameExtension: $0.pathExtension)?.preferredMIMEType } ?? "application/octet-stream"
    }

    /// A file to hand to the share sheet; text is written out first.
    func shareURL() -> URL? {
        if let url { return url }
        guard let text else { return nil }
        let file = Temp.url(ext: "txt", prefix: "text")
        try? text.write(to: file, atomically: true, encoding: .utf8)
        return file
    }
}

enum Temp {
    static func url(ext: String, prefix: String = "output") -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("\(prefix)-\(UUID().uuidString).\(ext)")
    }

    /// Copies a file into the app's temp directory so it outlives whatever provided it.
    static func copy(_ url: URL, prefix: String = "input", named name: String? = nil) throws -> URL {
        let safeName = ((name ?? url.lastPathComponent) as NSString).deletingPathExtension.prefix(40)
        let copy = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(prefix)-\(UUID().uuidString.prefix(8))-\(safeName).\(url.pathExtension)")
        try FileManager.default.copyItem(at: url, to: copy)
        return copy
    }

    /// A second name for the same file, so a step can hand its input on without copying it.
    static func link(_ url: URL) throws -> URL {
        let copy = Temp.url(ext: url.pathExtension)
        do {
            try FileManager.default.linkItem(at: url, to: copy)
        } catch {
            try FileManager.default.copyItem(at: url, to: copy)
        }
        return copy
    }

    /// Moves a finished output into its own folder under a readable name, so shared
    /// and saved files aren't called `output-<uuid>`.
    static func finish(_ url: URL, named stem: String) throws -> URL {
        let clean = stem.components(separatedBy: CharacterSet(charactersIn: "/\\:\n")).joined(separator: "-")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("output-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var named = folder.appendingPathComponent(String(clean.prefix(100)))
        if !url.pathExtension.isEmpty { named.appendPathExtension(url.pathExtension) }
        try FileManager.default.moveItem(at: url, to: named)
        return named
    }

    /// Removes leftovers from earlier launches.
    static func purge() {
        let directory = FileManager.default.temporaryDirectory
        for url in (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        where ["input-", "output-", "text-"].contains(where: url.lastPathComponent.hasPrefix) {
            try? FileManager.default.removeItem(at: url)
        }
    }

    static func isTemp(_ url: URL) -> Bool {
        url.standardizedFileURL.path.hasPrefix(FileManager.default.temporaryDirectory.standardizedFileURL.path)
    }
}

/// Times typed as seconds (`90`, `2.5`) or as `m:ss` / `h:mm:ss`.
enum TimeCode {
    static func parse(_ text: String) -> Double? {
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: ":", omittingEmptySubsequences: false)
        guard (1...3).contains(parts.count) else { return nil }
        var total = 0.0
        for part in parts {
            guard let value = Double(part), value >= 0 else { return nil }
            total = total * 60 + value
        }
        return total
    }

    /// The time in a step's field, or nil when the field is blank.
    static func seconds(_ step: Step, _ key: String) throws -> Double? {
        let text = step[key].trimmingCharacters(in: .whitespaces)
        if text.isEmpty { return nil }
        guard let value = parse(text) else {
            throw PipelineError.failed("\"\(text)\" isn't a time. Use seconds (90) or minutes and seconds (1:30).")
        }
        return value
    }
}

/// Aspect ratios written as `16:9`.
enum Ratio {
    static func parse(_ text: String) throws -> CGFloat {
        let parts = text.split(separator: ":").compactMap { Double($0) }
        guard parts.count == 2, parts[0] > 0, parts[1] > 0 else {
            throw PipelineError.failed("\"\(text)\" isn't an aspect ratio.")
        }
        return CGFloat(parts[0] / parts[1])
    }

    /// The size with this ratio that fits inside `size` (crop) or around it (pad).
    static func fit(_ size: CGSize, to ratio: CGFloat, inside: Bool) -> CGSize {
        let wider = size.width / size.height > ratio
        if wider == inside { return CGSize(width: size.height * ratio, height: size.height) }
        return CGSize(width: size.width, height: size.width / ratio)
    }

    /// Where the kept area starts when `slack` is left over.
    static func offset(_ position: String, slack: CGSize) -> CGPoint {
        CGPoint(x: position == "left" ? 0 : (position == "right" ? slack.width : slack.width / 2),
                y: position == "top" ? 0 : (position == "bottom" ? slack.height : slack.height / 2))
    }
}
