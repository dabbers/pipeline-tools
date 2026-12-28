import AVFoundation
import CryptoKit
import Compression
import ImageIO
import PDFKit
import UniformTypeIdentifiers
import zlib

/// Tools that work on any kind of file.
enum FileTools {
    /// `number` is the item's place among the inputs, starting at 1.
    static func run(_ step: Step, on value: PipeValue, number: Int) async throws -> PipeValue {
        switch step.toolID {
        case "file.info": return .text(try await info(value, json: step["format"] == "json"))
        case "file.rename": return try rename(step, value, number: number)
        default: throw PipelineError.failed("Unknown file tool \(step.toolID).")
        }
    }

    /// The name a value would get as a file, with its extension.
    static func fileName(of value: PipeValue) -> String {
        guard let url = value.url else {
            // Text read from a file keeps that file's kind (.json, .csv, …).
            let ext = (value.name as NSString).pathExtension
            return (value.stem == "output" ? "text" : value.stem) + "." + (ext.isEmpty ? "txt" : ext)
        }
        return url.pathExtension.isEmpty ? value.stem : "\(value.stem).\(url.pathExtension)"
    }

    static func report(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        struct Entry: Encodable { let name: String; let bytes: UInt64 }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let data: Data
        if step.toolID == "file.storage" {
            let entries = try values.map { value -> Entry in
                let size: UInt64
                if let url = value.url {
                    let handle = try FileHandle(forReadingFrom: url)
                    defer { try? handle.close() }
                    size = try handle.seekToEnd()
                } else { size = UInt64(value.text?.utf8.count ?? 0) }
                return Entry(name: fileName(of: value), bytes: size)
            }
            data = try encoder.encode(entries.sorted { $0.bytes > $1.bytes })
        } else {
            var groups = [SHA256.Digest: [Int]]()
            for (index, value) in values.enumerated() {
                var hash = SHA256()
                if let url = value.url {
                    let handle = try FileHandle(forReadingFrom: url)
                    defer { try? handle.close() }
                    while let chunk = try handle.read(upToCount: 1024 * 1024), !chunk.isEmpty {
                        try Task.checkCancellation()
                        hash.update(data: chunk)
                    }
                } else { hash.update(data: try value.data()) }
                groups[hash.finalize(), default: []].append(index + 1)
            }
            data = try encoder.encode(groups.values.filter { $0.count > 1 }.sorted { $0[0] < $1[0] })
        }
        return .text(String(decoding: data, as: UTF8.self))
    }

    // MARK: Rename

    private static func rename(_ step: Step, _ value: PipeValue, number: Int) throws -> PipeValue {
        guard let url = value.url else { throw PipelineError.failed("Rename needs a file.") }
        let now = Date()
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.dateFormat = "yyyy-MM-dd"
        let time = DateFormatter()
        time.locale = date.locale
        time.dateFormat = "HH.mm.ss"
        var name = step["name"]
            .replacingOccurrences(of: "{name}", with: value.stem)
            .replacingOccurrences(of: "{n}", with: String(number))
            .replacingOccurrences(of: "{date}", with: date.string(from: now))
            .replacingOccurrences(of: "{time}", with: time.string(from: now))
            .trimmingCharacters(in: .whitespaces)
        // A typed extension would double up with the real one.
        if !url.pathExtension.isEmpty, name.lowercased().hasSuffix("." + url.pathExtension.lowercased()) {
            name.removeLast(url.pathExtension.count + 1)
        }
        guard !name.isEmpty else { throw PipelineError.failed("Rename needs a name.") }
        // The same file under a second name, so nothing is copied and the input stays put.
        return PipeValue.file(try Temp.link(url), type: value.type).titled(name)
    }

    // MARK: Info

    private struct Facts {
        var rows: [(label: String, text: String, key: String, value: Any)] = []

        mutating func add(_ label: String, _ text: String, key: String, _ value: Any? = nil) {
            rows.append((label, text, key, value ?? text))
        }

        var text: String { rows.map { "\($0.label): \($0.text)" }.joined(separator: "\n") }

        var json: String {
            "{\n" + rows.map { "  \(Self.fragment($0.key)): \(Self.fragment($0.value))" }.joined(separator: ",\n") + "\n}"
        }

        /// JSON for one value. Objects are written as ordered pairs so their keys keep their order.
        private static func fragment(_ value: Any) -> String {
            switch value {
            case let flag as Bool: return flag ? "true" : "false"
            case let number as Int: return String(number)
            case let number as Double: return number.isFinite ? String(number) : "null"
            case let pairs as [(String, Any)]:
                return "{" + pairs.map { "\(fragment($0.0)): \(fragment($0.1))" }.joined(separator: ", ") + "}"
            case let text as String:
                let data = try? JSONSerialization.data(withJSONObject: text, options: [.fragmentsAllowed, .withoutEscapingSlashes])
                return data.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            default: return "null"
            }
        }
    }

    private static func info(_ value: PipeValue, json: Bool) async throws -> String {
        var facts = Facts()
        facts.add("Name", fileName(of: value), key: "name")
        let type = value.url.flatMap { UTType(filenameExtension: $0.pathExtension) }
        facts.add("Kind", type?.localizedDescription ?? value.type.noun, key: "kind")
        facts.add("Size", Format.bytes(value.byteCount), key: "bytes", Int(value.byteCount))

        switch value.type {
        case .image: if let url = value.url { image(url, into: &facts) }
        case .video: if let url = value.url { try await video(url, into: &facts) }
        case .audio: if let url = value.url { try await audio(url, into: &facts) }
        case .pdf: if let url = value.url { pdf(url, into: &facts) }
        case .text:
            let text = value.text ?? ""
            var words = 0
            text.enumerateSubstrings(in: text.startIndex..., options: [.byWords, .substringNotRequired]) { _, _, _, _ in words += 1 }
            facts.add("Characters", text.count.formatted(), key: "characters", text.count)
            facts.add("Words", words.formatted(), key: "words", words)
            let lines = text.isEmpty ? 0 : text.components(separatedBy: "\n").count - (text.hasSuffix("\n") ? 1 : 0)
            facts.add("Lines", lines.formatted(), key: "lines", lines)
        case .binary: break
        }
        return json ? facts.json : facts.text
    }

    private static func addLocation(_ latitude: Double, _ longitude: Double, into facts: inout Facts) {
        facts.add("Location", String(format: "%.5f, %.5f", latitude, longitude), key: "location",
                  [("latitude", (latitude * 1e6).rounded() / 1e6), ("longitude", (longitude * 1e6).rounded() / 1e6)] as [(String, Any)])
    }

    private static func image(_ url: URL, into facts: inout Facts) {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return }
        if var width = properties[kCGImagePropertyPixelWidth] as? Int, var height = properties[kCGImagePropertyPixelHeight] as? Int {
            // Orientations 5–8 are stored on their side.
            if let orientation = properties[kCGImagePropertyOrientation] as? Int, orientation >= 5 { swap(&width, &height) }
            facts.add("Dimensions", "\(width) × \(height)", key: "dimensions", [("width", width), ("height", height)] as [(String, Any)])
        }
        let frames = CGImageSourceGetCount(source)
        if frames > 1 { facts.add("Frames", String(frames), key: "frames", frames) }
        if let profile = properties[kCGImagePropertyProfileName] as? String { facts.add("Color profile", profile, key: "colorProfile") }
        if properties[kCGImagePropertyHasAlpha] as? Bool == true { facts.add("Transparency", "Yes", key: "hasAlpha", true) }

        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        let camera = [tiff[kCGImagePropertyTIFFMake], tiff[kCGImagePropertyTIFFModel]].compactMap { $0 as? String }
        if !camera.isEmpty {
            // "Apple" + "iPhone 17" reads fine; "Canon" + "Canon EOS R5" would repeat the maker.
            let name = camera.count == 2 && camera[1].hasPrefix(camera[0]) ? camera[1] : camera.joined(separator: " ")
            facts.add("Camera", name, key: "camera")
        }
        if let lens = exif[kCGImagePropertyExifLensModel] as? String { facts.add("Lens", lens, key: "lens") }
        if let taken = exif[kCGImagePropertyExifDateTimeOriginal] as? String {
            // EXIF writes dates as 2026:07:04 10:30:00.
            let parts = taken.split(separator: " ", maxSplits: 1)
            let date = parts.first.map { $0.replacingOccurrences(of: ":", with: "-") } ?? taken
            facts.add("Taken", ([date] + parts.dropFirst().map(String.init)).joined(separator: " "), key: "taken")
        }
        if let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any],
           let latitude = gps[kCGImagePropertyGPSLatitude] as? Double, let longitude = gps[kCGImagePropertyGPSLongitude] as? Double {
            addLocation(gps[kCGImagePropertyGPSLatitudeRef] as? String == "S" ? -latitude : latitude,
                        gps[kCGImagePropertyGPSLongitudeRef] as? String == "W" ? -longitude : longitude, into: &facts)
        }
    }

    private static func addMetadata(of asset: AVAsset, into facts: inout Facts) async {
        if let date = try? await asset.load(.creationDate)?.load(.dateValue) {
            facts.add("Recorded", date.formatted(date: .abbreviated, time: .shortened), key: "recorded",
                      ISO8601DateFormatter().string(from: date))
        }
        guard let items = try? await asset.load(.metadata) else { return }
        for (key, label) in [(AVMetadataKey.commonKeyTitle, "Title"), (.commonKeyArtist, "Artist"), (.commonKeyAlbumName, "Album"),
                             (.commonKeyMake, "Camera make"), (.commonKeyModel, "Camera model")] {
            if let item = AVMetadataItem.metadataItems(from: items, withKey: key, keySpace: .common).first,
               let text = try? await item.load(.stringValue), !text.isEmpty {
                facts.add(label, text, key: label.prefix(1).lowercased() + label.dropFirst().replacingOccurrences(of: " m", with: "M"))
            }
        }
        // Stored as ISO 6709, e.g. "+37.3349-122.0090+010.000/".
        if let item = AVMetadataItem.metadataItems(from: items, withKey: AVMetadataKey.commonKeyLocation, keySpace: .common).first,
           let text = try? await item.load(.stringValue),
           let match = text.range(of: #"^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)"#, options: .regularExpression) {
            let pair = String(text[match])
            if let split = pair.dropFirst().firstIndex(where: { "+-".contains($0) }),
               let latitude = Double(pair[..<split]), let longitude = Double(pair[split...]) {
                addLocation(latitude, longitude, into: &facts)
            }
        }
    }

    private static func video(_ url: URL, into facts: inout Facts) async throws {
        let info = try await VideoInfo.load(url: url, thumbnail: false)
        facts.add("Duration", Format.duration(info.duration), key: "seconds", (info.duration * 1000).rounded() / 1000)
        facts.add("Dimensions", "\(Int(info.size.width)) × \(Int(info.size.height))", key: "dimensions",
                  [("width", Int(info.size.width)), ("height", Int(info.size.height))] as [(String, Any)])
        facts.add("Frame rate", String(format: "%.4g fps", info.fps), key: "fps", (info.fps * 100).rounded() / 100)
        facts.add("Video", "\(info.codec), \(Format.bitrate(info.videoBitrate))", key: "videoCodec", info.codec)
        if info.hasAudio, let source = try? await AudioSource.load(url) {
            facts.add("Audio", "\(source.codecName), \(source.channels == 1 ? "mono" : "\(source.channels) channels"), \(Int(source.sampleRate)) Hz",
                      key: "audioCodec", source.codecName)
        } else {
            facts.add("Audio", "None", key: "audioCodec", NSNull())
        }
        await addMetadata(of: AVURLAsset(url: url), into: &facts)
    }

    private static func audio(_ url: URL, into facts: inout Facts) async throws {
        let source = try await AudioSource.load(url)
        facts.add("Duration", Format.duration(source.duration), key: "seconds", (source.duration * 1000).rounded() / 1000)
        facts.add("Format", source.codecName, key: "codec")
        facts.add("Sample rate", "\(Int(source.sampleRate)) Hz", key: "sampleRate", Int(source.sampleRate))
        facts.add("Channels", source.channels == 1 ? "Mono" : (source.channels == 2 ? "Stereo" : String(source.channels)),
                  key: "channels", source.channels)
        if source.bitrate > 0 { facts.add("Bitrate", Format.bitrate(source.bitrate), key: "bitrate", Int(source.bitrate)) }
        await addMetadata(of: source.asset, into: &facts)
    }

    private static func pdf(_ url: URL, into facts: inout Facts) {
        guard let document = PDFDocument(url: url) else { return }
        facts.add("Pages", String(document.pageCount), key: "pages", document.pageCount)
        if let page = document.page(at: 0) {
            let box = page.bounds(for: .cropBox)
            let size = page.rotation % 180 != 0 ? CGSize(width: box.height, height: box.width) : box.size
            let (short, long) = (min(size.width, size.height).rounded(), max(size.width, size.height).rounded())
            let sizes: [(CGFloat, CGFloat, String)] = [(612, 792, "Letter"), (595, 842, "A4"), (612, 1008, "Legal"),
                                                       (420, 595, "A5"), (842, 1191, "A3")]
            let named = sizes.first { abs($0.0 - short) <= 1 && abs($0.1 - long) <= 1 }?.2
            let inches = String(format: "%.3g × %.3g in", size.width / 72, size.height / 72)
            facts.add("Page size", named.map { "\($0) (\(inches))" } ?? inches, key: "pageSize",
                      [("widthPoints", Double(size.width)), ("heightPoints", Double(size.height))] as [(String, Any)])
            let text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            facts.add("Selectable text", text.isEmpty ? "No (first page)" : "Yes", key: "hasText", !text.isEmpty)
        }
        if document.isEncrypted { facts.add("Password protected", "Yes", key: "encrypted", true) }
        let attributes = document.documentAttributes ?? [:]
        if let title = attributes[PDFDocumentAttribute.titleAttribute] as? String, !title.isEmpty { facts.add("Title", title, key: "title") }
        if let author = attributes[PDFDocumentAttribute.authorAttribute] as? String, !author.isEmpty { facts.add("Author", author, key: "author") }
    }

    // MARK: ZIP

    /// Formats that are already compressed; squeezing them again only wastes time.
    private static let packed: Set<String> = [
        "jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "avif", "mp4", "mov", "m4v", "m4a", "mp3", "aac",
        "flac", "ogg", "opus", "zip", "gz", "bz2", "xz", "7z", "rar", "docx", "xlsx", "pptx", "epub",
    ]

    private struct Entry {
        var name: Data
        var method: UInt16
        var crc: UInt32 = 0
        var packedSize: UInt64 = 0
        var size: UInt64 = 0
        var offset: UInt64 = 0
    }

    private static let unsupportedSize = PipelineError.failed("ZIP archives over 4 GB aren't supported.")

    /// Puts every input in one archive.
    static func zip(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        guard !values.isEmpty else { throw PipelineError.failed("There is nothing to put in the archive.") }
        guard values.count <= 65_535, values.reduce(0, { $0 + $1.byteCount }) < 4_000_000_000 else { throw unsupportedSize }

        let output = Temp.url(ext: "zip")
        FileManager.default.createFile(atPath: output.path, contents: nil)
        let archive = try FileHandle(forWritingTo: output)
        var scratch: [URL] = []
        defer {
            try? archive.close()
            scratch.forEach { try? FileManager.default.removeItem(at: $0) }
        }

        // The current time, in the format ZIP keeps.
        let now = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date())
        let time = UInt16((now.hour ?? 0) << 11 | (now.minute ?? 0) << 5 | (now.second ?? 0) / 2)
        let date = UInt16(max(0, (now.year ?? 1980) - 1980) << 9 | (now.month ?? 1) << 5 | (now.day ?? 1))

        func header(_ entry: Entry, central: Bool) -> Data {
            var data = Data()
            data.append(le: central ? UInt32(0x0201_4B50) : UInt32(0x0403_4B50))
            if central { data.append(le: UInt16(20)) }  // made by
            data.append(le: UInt16(20))                 // needed to extract
            data.append(le: UInt16(0x0800))             // names are UTF-8
            data.append(le: entry.method)
            data.append(le: time)
            data.append(le: date)
            data.append(le: entry.crc)
            data.append(le: UInt32(entry.packedSize))
            data.append(le: UInt32(entry.size))
            data.append(le: UInt16(entry.name.count))
            data.append(le: UInt16(0))                  // extra field
            if central {
                data.append(le: UInt16(0))              // comment
                data.append(le: UInt16(0))              // disk
                data.append(le: UInt16(0))              // internal attributes
                data.append(le: UInt32(0))              // external attributes
                data.append(le: UInt32(entry.offset))
            }
            data.append(entry.name)
            return data
        }

        do {
            var entries: [Entry] = []
            var used = Set<String>()
            for value in values {
                if Task.isCancelled { throw PipelineError.cancelled }
                var source = value.url
                if source == nil, let text = value.text {
                    let file = Temp.url(ext: "txt", prefix: "text")
                    try text.write(to: file, atomically: true, encoding: .utf8)
                    scratch.append(file)
                    source = file
                }
                guard let source else { continue }

                // Two inputs with the same name both stay, the second as "name 2".
                var name = fileName(of: value).replacingOccurrences(of: "/", with: "-")
                let (stem, ext) = ((name as NSString).deletingPathExtension, (name as NSString).pathExtension)
                var copy = 2
                while !used.insert(name.lowercased()).inserted {
                    name = ext.isEmpty ? "\(stem) \(copy)" : "\(stem) \(copy).\(ext)"
                    copy += 1
                }

                var entry = Entry(name: Data(name.utf8), method: packed.contains(ext.lowercased()) ? 0 : 8)
                entry.offset = try archive.offset()
                try archive.write(contentsOf: header(entry, central: false))
                let input = try FileHandle(forReadingFrom: source)
                defer { try? input.close() }
                let result = try transfer(from: input, length: nil, to: archive, operation: entry.method == 8 ? COMPRESSION_STREAM_ENCODE : nil)
                entry.crc = result.sourceCRC
                entry.size = result.read
                entry.packedSize = result.written

                // Now that the sizes are known, go back and fill them in.
                let end = try archive.offset()
                guard end < 0xFFFF_FFFF else { throw unsupportedSize }
                try archive.seek(toOffset: entry.offset)
                try archive.write(contentsOf: header(entry, central: false))
                try archive.seek(toOffset: end)
                entries.append(entry)
            }
            guard !entries.isEmpty else { throw PipelineError.failed("There is nothing to put in the archive.") }

            let directoryStart = try archive.offset()
            for entry in entries { try archive.write(contentsOf: header(entry, central: true)) }
            let directoryEnd = try archive.offset()
            guard directoryEnd < 0xFFFF_FFFF else { throw unsupportedSize }
            var tail = Data()
            tail.append(le: UInt32(0x0605_4B50))
            tail.append(le: UInt16(0))
            tail.append(le: UInt16(0))
            tail.append(le: UInt16(entries.count))
            tail.append(le: UInt16(entries.count))
            tail.append(le: UInt32(directoryEnd - directoryStart))
            tail.append(le: UInt32(directoryStart))
            tail.append(le: UInt16(0))
            try archive.write(contentsOf: tail)
        } catch {
            try? archive.close()
            try? FileManager.default.removeItem(at: output)
            throw error
        }

        let name = step["name"].trimmingCharacters(in: .whitespaces)
        return PipeValue.file(output, type: .binary).titled(name.isEmpty ? "Archive" : name)
    }

    /// Takes every file out of an archive.
    static func unzip(_ value: PipeValue) throws -> [PipeValue] {
        guard let url = value.url else { throw PipelineError.failed("Unzip needs a ZIP file.") }
        let notZip = PipelineError.failed("\(value.displayName) isn't a ZIP archive.")
        let damaged = PipelineError.failed("\(value.displayName) is damaged and can't be extracted.")
        let archive = try FileHandle(forReadingFrom: url)
        defer { try? archive.close() }
        let length = try archive.seekToEnd()
        guard length >= 22 else { throw notZip }

        // The index is at the end, after an optional comment.
        let tailLength = min(length, 65_557)
        try archive.seek(toOffset: length - tailLength)
        let tail = try archive.read(upToCount: Int(tailLength)) ?? Data()
        guard let end = stride(from: tail.count - 22, through: 0, by: -1).first(where: { tail.u32($0) == 0x0605_4B50 }) else { throw notZip }
        let (count, directorySize, directoryStart) = (tail.u16(end + 10), tail.u32(end + 12), tail.u32(end + 16))
        guard count != 0xFFFF, directorySize != 0xFFFF_FFFF, directoryStart != 0xFFFF_FFFF else {
            throw PipelineError.failed("\(value.displayName) uses the 64-bit ZIP format, which isn't supported.")
        }
        guard UInt64(directoryStart) + UInt64(directorySize) <= length else { throw damaged }
        try archive.seek(toOffset: UInt64(directoryStart))
        let directory = try archive.read(upToCount: Int(directorySize)) ?? Data()

        var entries: [(name: String, entry: Entry)] = []
        var cursor = 0
        for _ in 0..<count {
            guard cursor + 46 <= directory.count, directory.u32(cursor) == 0x0201_4B50 else { throw damaged }
            let flags = directory.u16(cursor + 8)
            let nameLength = Int(directory.u16(cursor + 28))
            let next = cursor + 46 + nameLength + Int(directory.u16(cursor + 30)) + Int(directory.u16(cursor + 32))
            guard next <= directory.count else { throw damaged }
            let raw = directory.subdata(in: (cursor + 46)..<(cursor + 46 + nameLength))
            var entry = Entry(name: raw, method: directory.u16(cursor + 10))
            entry.crc = directory.u32(cursor + 16)
            entry.packedSize = UInt64(directory.u32(cursor + 20))
            entry.size = UInt64(directory.u32(cursor + 24))
            entry.offset = UInt64(directory.u32(cursor + 42))
            cursor = next

            let dos = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.dosLatinUS.rawValue)))
            let path = String(data: raw, encoding: .utf8) ?? String(data: raw, encoding: dos) ?? "file"
            let name = (path as NSString).lastPathComponent
            // Folders, and the bookkeeping files macOS adds.
            if path.hasSuffix("/") || path.hasPrefix("__MACOSX/") || name.hasPrefix("._") || name == ".DS_Store" { continue }
            guard flags & 1 == 0 else {
                throw PipelineError.failed("\(value.displayName) is password protected, which isn't supported.")
            }
            guard entry.method == 0 || entry.method == 8 else {
                throw PipelineError.failed("\(name) in \(value.displayName) uses a kind of compression that isn't supported.")
            }
            guard entry.packedSize != 0xFFFF_FFFF, entry.size != 0xFFFF_FFFF, entry.offset != 0xFFFF_FFFF else {
                throw PipelineError.failed("\(value.displayName) uses the 64-bit ZIP format, which isn't supported.")
            }
            entries.append((name, entry))
        }
        guard !entries.isEmpty else { throw PipelineError.failed("\(value.displayName) has no files in it.") }
        guard entries.count <= 1000 else {
            throw PipelineError.failed("\(value.displayName) holds \(entries.count.formatted()) files; the most that can be extracted at once is 1,000.")
        }
        let total = entries.reduce(UInt64(0)) { $0 + $1.entry.size }
        let free = (try? FileManager.default.temporaryDirectory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            .volumeAvailableCapacityForImportantUsage) ?? .max
        guard Int64(clamping: total) < free else {
            throw PipelineError.failed("There isn't enough free space to extract \(value.displayName) (\(Format.bytes(Int64(clamping: total)))).")
        }

        var results: [PipeValue] = []
        var files: [URL] = []
        do {
            for (name, entry) in entries {
                if Task.isCancelled { throw PipelineError.cancelled }
                // The data follows a second copy of the header, whose length can differ.
                try archive.seek(toOffset: entry.offset)
                let local = try archive.read(upToCount: 30) ?? Data()
                guard local.count == 30, local.u32(0) == 0x0403_4B50 else { throw damaged }
                try archive.seek(toOffset: entry.offset + 30 + UInt64(local.u16(26)) + UInt64(local.u16(28)))

                let file = Temp.url(ext: (name as NSString).pathExtension)
                FileManager.default.createFile(atPath: file.path, contents: nil)
                files.append(file)
                let output = try FileHandle(forWritingTo: file)
                defer { try? output.close() }
                let result = try transfer(from: archive, length: entry.packedSize, to: output,
                                          operation: entry.method == 8 ? COMPRESSION_STREAM_DECODE : nil, limit: entry.size)
                guard result.written == entry.size, result.outputCRC == entry.crc else { throw damaged }
                try output.close()

                let loaded = PipeValue.load(fileURL: file)
                // Text is carried in memory, so its file isn't needed.
                if loaded.url == nil { try? FileManager.default.removeItem(at: file) }
                results.append(loaded.titled((name as NSString).deletingPathExtension))
            }
        } catch {
            files.forEach { try? FileManager.default.removeItem(at: $0) }
            throw error
        }
        return results
    }

    /// Copies bytes between files, compressing or expanding on the way when asked, and
    /// checksums both sides. `length` nil reads to the end of the input.
    private static func transfer(from input: FileHandle, length: UInt64?, to output: FileHandle,
                                 operation: compression_stream_operation?, limit: UInt64? = nil)
        throws -> (read: UInt64, written: UInt64, sourceCRC: UInt32, outputCRC: UInt32) {
        let chunkSize = 1 << 18
        var (read, written): (UInt64, UInt64) = (0, 0)
        var (sourceCRC, outputCRC) = (crc32(0, nil, 0), crc32(0, nil, 0))
        let failed = PipelineError.failed("The archive is damaged.")

        func emit(_ bytes: UnsafePointer<UInt8>, _ count: Int) throws {
            written += UInt64(count)
            if let limit, written > limit { throw failed }
            outputCRC = crc32(outputCRC, bytes, uInt(count))
            try output.write(contentsOf: Data(bytes: bytes, count: count))
        }
        func nextChunk() throws -> Data {
            let want = length.map { Int(min(UInt64(chunkSize), $0 - read)) } ?? chunkSize
            guard want > 0 else { return Data() }
            let chunk = try input.read(upToCount: want) ?? Data()
            read += UInt64(chunk.count)
            chunk.withUnsafeBytes { sourceCRC = crc32(sourceCRC, $0.bindMemory(to: UInt8.self).baseAddress, uInt(chunk.count)) }
            return chunk
        }

        guard let operation else {
            while true {
                if Task.isCancelled { throw PipelineError.cancelled }
                let chunk = try nextChunk()
                if chunk.isEmpty { break }
                try chunk.withUnsafeBytes { try emit($0.bindMemory(to: UInt8.self).baseAddress!, chunk.count) }
            }
            if let length, read != length { throw failed }
            return (read, written, UInt32(sourceCRC), UInt32(outputCRC))
        }

        // ZIP's "deflate" is what the Compression framework calls ZLIB: the raw stream, no wrapper.
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkSize)
        defer { buffer.deallocate() }
        var stream = compression_stream(dst_ptr: buffer, dst_size: chunkSize, src_ptr: UnsafePointer(buffer), src_size: 0, state: nil)
        guard compression_stream_init(&stream, operation, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else { throw failed }
        defer { compression_stream_destroy(&stream) }

        var finished = false
        while !finished {
            if Task.isCancelled { throw PipelineError.cancelled }
            let chunk = try nextChunk()
            let last = chunk.isEmpty || length.map { read >= $0 } ?? false
            try chunk.withUnsafeBytes { raw in
                stream.src_ptr = raw.bindMemory(to: UInt8.self).baseAddress ?? UnsafePointer(buffer)
                stream.src_size = chunk.count
                while true {
                    stream.dst_ptr = buffer
                    stream.dst_size = chunkSize
                    let status = compression_stream_process(&stream, last ? Int32(COMPRESSION_STREAM_FINALIZE.rawValue) : 0)
                    guard status != COMPRESSION_STATUS_ERROR else { throw failed }
                    let produced = chunkSize - stream.dst_size
                    if produced > 0 { try emit(buffer, produced) }
                    if status == COMPRESSION_STATUS_END {
                        finished = true
                        return
                    }
                    if last {
                        // Out of input without reaching the end of the stream.
                        if produced == 0 { throw failed }
                    } else if stream.src_size == 0, stream.dst_size > 0 {
                        return
                    }
                }
            }
        }
        return (read, written, UInt32(sourceCRC), UInt32(outputCRC))
    }
}

private extension Data {
    mutating func append<T: FixedWidthInteger>(le value: T) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }

    func u16(_ offset: Int) -> UInt16 {
        UInt16(self[startIndex + offset]) | UInt16(self[startIndex + offset + 1]) << 8
    }

    func u32(_ offset: Int) -> UInt32 {
        UInt32(u16(offset)) | UInt32(u16(offset + 2)) << 16
    }
}
