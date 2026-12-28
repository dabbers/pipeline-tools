import Foundation

struct ParamSpec {
    enum Kind {
        case choice([String])
        case number(placeholder: String)
        case text(placeholder: String)
        case toggle
        case password
    }

    let key: String
    let label: String
    let kind: Kind
    var defaultValue = ""
}

enum ToolCategory: String, CaseIterable, Identifiable {
    case video, audio, image, pdf, text, file
    var id: String { rawValue }
    var title: String {
        switch self {
        case .pdf: "PDF"
        case .file: "Files"
        default: rawValue.capitalized
        }
    }
}

struct Tool: Identifiable {
    /// `category.name`, e.g. `video.compress`. Names repeat across categories, ids don't.
    let id: String
    let category: ToolCategory
    let name: String
    let summary: String
    let symbol: String
    let inputs: Set<DataType>
    let output: DataType
    let params: [ParamSpec]

    init(_ category: ToolCategory, _ name: String, _ summary: String, symbol: String,
         in inputs: Set<DataType>, out output: DataType, _ params: [ParamSpec] = []) {
        self.id = "\(category.rawValue).\(name)"
        self.category = category
        self.name = name
        self.summary = summary
        self.symbol = symbol
        self.inputs = inputs
        self.output = output
        self.params = params
    }
}

/// One configured step of a pipeline. Parameter values are kept as strings so
/// the pipeline can be saved and edited generically.
struct Step: Identifiable, Codable, Equatable {
    var id = UUID()
    var toolID: String
    var params: [String: String] = [:]
    var password = ""
    private enum CodingKeys: String, CodingKey { case id, toolID, params }

    var tool: Tool? { ToolRegistry.byID[toolID] }
    var generatesText: Bool { ["text.password", "text.uuid", "text.lorem"].contains(toolID) }

    subscript(key: String) -> String {
        get { key == "password" ? password : params[key] ?? tool?.params.first { $0.key == key }?.defaultValue ?? "" }
        set { if key == "password" { password = newValue } else { params[key] = newValue } }
    }

    func double(_ key: String) -> Double? { Double(self[key].trimmingCharacters(in: .whitespaces)) }
    func int(_ key: String) -> Int? { double(key).flatMap { Int(exactly: $0.rounded(.towardZero)) } }
    func bool(_ key: String) -> Bool { self[key] == "true" }

    /// How the step reads in the pipe string, e.g. `compress medium hevc`.
    var pipeText: String {
        guard let tool else { return toolID }
        let values = tool.params.compactMap { spec -> String? in
            if case .password = spec.kind { return nil }
            let value = self[spec.key]
            if case .toggle = spec.kind { return value == "true" ? spec.key : nil }
            return value.isEmpty ? nil : (value.contains(" ") ? "\"\(value)\"" : value)
        }
        return ([tool.name] + values).joined(separator: " ")
    }
}

enum ToolRegistry {
    static let byID = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })

    /// Video steps that are folded together into a single encode.
    static let foldable: Set<String> = [
        "video.compress", "video.resize", "video.limit-fps",
        "video.truncate-start", "video.truncate-end", "video.extract-video",
        "video.trim", "video.speed", "video.rotate", "video.crop-to-ratio", "video.pad-to-ratio",
        "video.strip-metadata",
    ]

    /// Steps that merge every input into a single result.
    static let combining: Set<String> = [
        "pdf.create", "image.stack", "image.join", "image.make-gif", "video.join", "audio.join", "file.zip", "file.duplicates", "file.storage",
    ]

    /// Steps that hand their input on as the same kind of thing.
    static let passthrough: Set<String> = ["file.rename"]

    /// Steps whose results depend on what is inside the input.
    static let variableOutput: Set<String> = ["file.unzip"]

    private static let ratios = ["1:1", "4:5", "3:4", "2:3", "9:16", "16:9", "3:2", "4:3", "5:4"]
    private static let speeds = ["0.25x", "0.5x", "0.75x", "1.25x", "1.5x", "2x", "4x", "8x"]

    private static let files: Set<DataType> = [.video, .image, .audio, .pdf, .binary]
    private static func choice(_ key: String, _ label: String, _ options: [String], _ value: String? = nil) -> ParamSpec {
        ParamSpec(key: key, label: label, kind: .choice(options), defaultValue: value ?? options[0])
    }
    private static func number(_ key: String, _ label: String, _ value: String = "", hint: String = "") -> ParamSpec {
        ParamSpec(key: key, label: label, kind: .number(placeholder: hint), defaultValue: value)
    }
    private static func text(_ key: String, _ label: String, _ value: String = "", hint: String = "") -> ParamSpec {
        ParamSpec(key: key, label: label, kind: .text(placeholder: hint), defaultValue: value)
    }
    private static func toggle(_ key: String, _ label: String, _ on: Bool = false) -> ParamSpec {
        ParamSpec(key: key, label: label, kind: .toggle, defaultValue: on ? "true" : "false")
    }

    private static var region: [ParamSpec] {
        [number("left", "Left", "0"), number("top", "Top", "0"),
         number("width", "Width", "100"), number("height", "Height", "30")]
    }

    static let all: [Tool] = [
        // MARK: Video
        Tool(.video, "compress", "Re-encode at a lower bitrate to reduce file size",
             symbol: "arrow.down.right.and.arrow.up.left", in: [.video], out: .video, [
                choice("quality", "Quality", ["low", "medium", "high"], "medium"),
                choice("codec", "Codec", ["hevc", "h264"]),
             ]),
        Tool(.video, "resize", "Scale the video down", symbol: "aspectratio", in: [.video], out: .video, [
            choice("preset", "Resolution", ["480p", "720p", "1080p"], "720p"),
        ]),
        Tool(.video, "limit-fps", "Drop frames above a frame rate", symbol: "speedometer", in: [.video], out: .video, [
            choice("fps", "Frame rate", ["24", "30", "60"], "30"),
        ]),
        Tool(.video, "truncate-start", "Remove the first N seconds", symbol: "arrow.right.to.line",
             in: [.video], out: .video, [number("seconds", "Seconds", "1")]),
        Tool(.video, "truncate-end", "Remove the last N seconds", symbol: "arrow.left.to.line",
             in: [.video], out: .video, [number("seconds", "Seconds", "1")]),
        Tool(.video, "extract-video", "Remove the audio track, keep only video", symbol: "speaker.slash",
             in: [.video], out: .video),
        Tool(.video, "extract-audio", "Extract the audio track as M4A", symbol: "waveform",
             in: [.video], out: .audio),
        Tool(.video, "frames", "Sample a range into separate images", symbol: "rectangle.stack",
             in: [.video], out: .image, [
                number("start", "Start (seconds)", "0"), number("end", "End (seconds)", hint: "end of video"),
                number("fps", "Frames per second", "1"), choice("format", "Format", ["png", "jpeg"]),
             ]),
        Tool(.video, "grab-frame", "Extract a single frame as an image", symbol: "camera.viewfinder",
             in: [.video], out: .image, [number("ms", "At millisecond", "0")]),
        Tool(.video, "trim", "Keep only the part between two times", symbol: "timeline.selection",
             in: [.video], out: .video, [
                text("start", "Start", "0:00", hint: "seconds or m:ss"),
                text("end", "End", hint: "seconds or m:ss, blank for the end"),
             ]),
        Tool(.video, "speed", "Speed up or slow down", symbol: "hare", in: [.video], out: .video, [
            choice("speed", "Speed", speeds, "2x"),
            choice("audio", "Audio", ["keep-pitch", "shift-pitch", "mute"]),
        ]),
        Tool(.video, "rotate", "Rotate clockwise", symbol: "rotate.right", in: [.video], out: .video, [
            choice("degrees", "Degrees", ["90", "180", "270"]),
        ]),
        Tool(.video, "crop-to-ratio", "Crop to an aspect ratio", symbol: "crop", in: [.video], out: .video, [
            choice("ratio", "Ratio", ratios, "1:1"),
            choice("position", "Keep the", ["center", "top", "bottom", "left", "right"]),
        ]),
        Tool(.video, "pad-to-ratio", "Add bars to reach an aspect ratio", symbol: "rectangle.center.inset.filled",
             in: [.video], out: .video, [
                choice("ratio", "Ratio", ratios, "9:16"),
                choice("background", "Bars", ["black", "white"]),
             ]),
        Tool(.video, "strip-metadata", "Remove the location, or everything, from the file's metadata",
             symbol: "location.slash", in: [.video], out: .video, [
                choice("remove", "Remove", ["location", "everything"]),
             ]),
        Tool(.video, "to-gif", "Convert to an animated GIF", symbol: "photo.stack", in: [.video], out: .image, [
            choice("fps", "Frames per second", ["5", "10", "15", "20"], "10"),
            choice("width", "Width (px)", ["240", "320", "480", "640"], "480"),
        ]),
        Tool(.video, "join", "Join all input videos end to end", symbol: "film.stack", in: [.video], out: .video, [
            choice("size", "Frame size", ["first", "720p", "1080p"]),
            choice("fit", "Other shapes", ["fit", "fill"]),
        ]),
        Tool(.video, "get-length", "Get the video duration", symbol: "clock", in: [.video], out: .text, [
            choice("format", "Format", ["seconds", "milliseconds", "formatted"]),
        ]),
        Tool(.video, "get-resolution", "Get the video resolution", symbol: "ruler", in: [.video], out: .text, [
            choice("format", "Format", ["csv", "json"]),
        ]),

        // MARK: Audio
        Tool(.audio, "convert", "Convert to another audio format", symbol: "arrow.triangle.2.circlepath",
             in: [.audio], out: .audio, [
                choice("format", "Format", ["m4a", "wav", "m4a-lossless"]),
             ]),
        Tool(.audio, "compress", "Re-encode as AAC at a lower bitrate",
             symbol: "arrow.down.right.and.arrow.up.left", in: [.audio], out: .audio, [
                choice("bitrate", "Bitrate (kbps)", ["24", "32", "48", "64", "96", "128", "192", "256"], "64"),
                choice("channels", "Channels", ["keep", "mono"]),
             ]),
        Tool(.audio, "trim", "Keep only the part between two times", symbol: "timeline.selection",
             in: [.audio], out: .audio, [
                text("start", "Start", "0:00", hint: "seconds or m:ss"),
                text("end", "End", hint: "seconds or m:ss, blank for the end"),
             ]),
        Tool(.audio, "trim-silence", "Cut the silence from the start and end", symbol: "scissors",
             in: [.audio], out: .audio, [
                choice("threshold", "Silence is below", ["-60 dB", "-50 dB", "-40 dB", "-30 dB"], "-40 dB"),
             ]),
        Tool(.audio, "volume", "Make louder or quieter", symbol: "speaker.wave.2", in: [.audio], out: .audio, [
            choice("change", "Change", ["-12 dB", "-6 dB", "-3 dB", "+3 dB", "+6 dB", "+12 dB"], "+6 dB"),
        ]),
        Tool(.audio, "normalize", "Bring to a standard loudness", symbol: "dial.medium",
             in: [.audio], out: .audio, [
                choice("target", "Target", ["-14 LUFS", "-16 LUFS", "-19 LUFS", "-23 LUFS", "peak"], "-16 LUFS"),
             ]),
        Tool(.audio, "speed", "Speed up or slow down", symbol: "hare", in: [.audio], out: .audio, [
            choice("speed", "Speed", speeds, "1.5x"),
            choice("pitch", "Pitch", ["keep", "shift"]),
        ]),
        Tool(.audio, "fade", "Fade in at the start and out at the end", symbol: "chart.line.uptrend.xyaxis",
             in: [.audio], out: .audio, [
                number("in", "Fade in (s)", "1"), number("out", "Fade out (s)", "1"),
             ]),
        Tool(.audio, "join", "Join all input audio end to end", symbol: "link", in: [.audio], out: .audio, [
            number("gap", "Gap (s)", "0"),
        ]),
        Tool(.audio, "waveform", "Draw the waveform as an image", symbol: "waveform", in: [.audio], out: .image, [
            choice("size", "Size", ["1200x300", "1080x1080", "1920x1080", "1080x1920"]),
            choice("style", "Style", ["bars", "filled"]),
            choice("color", "Color", ["blue", "black", "white", "red", "green", "orange", "purple"]),
            choice("background", "Background", ["transparent", "white", "black"]),
        ]),
        Tool(.audio, "transcribe", "Turn speech into text, on the device", symbol: "captions.bubble",
             in: [.audio, .video], out: .text, [
                text("language", "Language", hint: "e.g. en-US, blank for the device language"),
                choice("format", "Format", ["text", "timestamps", "srt"]),
             ]),

        // MARK: Image
        Tool(.image, "resize", "Resize image dimensions", symbol: "aspectratio", in: [.image], out: .image, [
            number("width", "Width", hint: "px"),
            number("height", "Height", hint: "px"),
            number("scale", "Scale %", hint: "1–200"),
            toggle("maintainAspect", "Maintain aspect ratio", true),
        ]),
        Tool(.image, "compress", "Compress image to reduce file size",
             symbol: "arrow.down.right.and.arrow.up.left", in: [.image], out: .image, [
                number("quality", "Quality (1–100)", "80"),
                choice("format", "Format", ["jpeg", "heic", "png"]),
             ]),
        Tool(.image, "convert", "Convert image to a different format", symbol: "arrow.triangle.2.circlepath",
             in: [.image], out: .image, [
                choice("format", "Format", ["jpeg", "png", "heic", "tiff", "gif"]),
                number("quality", "Quality (1–100)", "80"),
             ]),
        Tool(.image, "rotate", "Rotate image clockwise", symbol: "rotate.right", in: [.image], out: .image, [
            choice("degrees", "Degrees", ["90", "180", "270"]),
        ]),
        Tool(.image, "flip", "Flip image horizontally or vertically",
             symbol: "arrow.left.and.right.righttriangle.left.righttriangle.right", in: [.image], out: .image, [
                choice("direction", "Direction", ["horizontal", "vertical"]),
             ]),
        Tool(.image, "grayscale", "Convert image to grayscale", symbol: "circle.lefthalf.filled",
             in: [.image], out: .image),
        Tool(.image, "redact", "Erase a rectangle from the top left and save a fresh PNG", symbol: "rectangle.fill",
             in: [.image], out: .image, region),
        Tool(.image, "color", "Read an sRGB pixel from the top left as hex", symbol: "eyedropper",
             in: [.image], out: .text, [number("x", "X", "0"), number("y", "Y", "0")]),
        Tool(.image, "crop", "Crop image to a region", symbol: "crop", in: [.image], out: .image, [
            number("left", "Left", "0"), number("top", "Top", "0"),
            number("width", "Width", hint: "px"), number("height", "Height", hint: "px"),
        ]),
        Tool(.image, "stack", "Layer all input images into one, first on top", symbol: "square.3.layers.3d",
             in: [.image], out: .image, [
                choice("resize", "Canvas size", ["largest", "first", "last"]),
                choice("blend", "Blend", ["over", "add", "multiply", "screen"]),
             ]),
        Tool(.image, "crop-to-ratio", "Crop to an aspect ratio", symbol: "crop", in: [.image], out: .image, [
            choice("ratio", "Ratio", ratios, "1:1"),
            choice("position", "Keep the", ["center", "top", "bottom", "left", "right"]),
        ]),
        Tool(.image, "pad-to-ratio", "Add borders to reach an aspect ratio", symbol: "rectangle.center.inset.filled",
             in: [.image], out: .image, [
                choice("ratio", "Ratio", ratios, "1:1"),
                choice("background", "Borders", ["white", "black", "blur", "transparent"]),
             ]),
        Tool(.image, "scan-page", "Find and straighten a page in a photo", symbol: "doc.viewfinder",
             in: [.image], out: .image, [choice("mode", "Mode", ["color", "grayscale"])]),
        Tool(.image, "remove-background", "Cut out the subject", symbol: "person.and.background.dotted",
             in: [.image], out: .image, [
                choice("background", "Background", ["transparent", "white", "black"]),
                toggle("crop", "Crop to subject"),
             ]),
        Tool(.image, "blur-faces", "Hide every face found in the image", symbol: "face.dashed",
             in: [.image], out: .image, [
                choice("style", "Style", ["pixelate", "blur", "block"]),
             ]),
        Tool(.image, "watermark", "Stamp text on the image", symbol: "signature", in: [.image], out: .image, [
            text("text", "Text", hint: "e.g. © Your Name"),
            choice("position", "Position", ["bottom-right", "bottom-left", "top-right", "top-left", "center", "tile"]),
            choice("size", "Size", ["small", "medium", "large"], "medium"),
            choice("color", "Color", ["white", "black"]),
            number("opacity", "Opacity %", "60"),
        ]),
        Tool(.image, "strip-metadata", "Remove the location, or everything, from the file's metadata",
             symbol: "location.slash", in: [.image], out: .image, [
                choice("remove", "Remove", ["location", "everything"]),
             ]),
        Tool(.image, "extract-text", "Read the text in the image (OCR)", symbol: "text.viewfinder",
             in: [.image], out: .text, [
                choice("mode", "Mode", ["accurate", "fast"]),
             ]),
        Tool(.image, "scan-code", "Read QR codes and barcodes", symbol: "qrcode.viewfinder",
             in: [.image], out: .text),
        Tool(.image, "join", "Join all input images into one", symbol: "rectangle.split.3x1",
             in: [.image], out: .image, [
                choice("layout", "Layout", ["vertical", "horizontal", "grid"]),
                number("spacing", "Spacing (px)", "0"),
                choice("background", "Background", ["white", "black", "transparent"]),
             ]),
        Tool(.image, "make-gif", "Animate all input images as a GIF", symbol: "photo.stack",
             in: [.image], out: .image, [
                number("delay", "Seconds per frame", "0.5"),
                choice("size", "Longest side (px)", ["320", "480", "720", "1080"], "480"),
             ]),
        Tool(.image, "dimensions", "Get image dimensions as text", symbol: "ruler", in: [.image], out: .text, [
            choice("format", "Format", ["csv", "json"]),
        ]),

        // MARK: PDF
        Tool(.pdf, "redact", "Erase an area in points from the top left. Rebuilds all pages as images. Review before sharing.",
             symbol: "rectangle.fill", in: [.pdf], out: .pdf, region + [text("pages", "Pages", hint: "all, or 1-3,5")]),
        Tool(.pdf, "redact-text", "Erase matching embedded text. Scans and form values aren’t searched. Review the result before sharing.",
             symbol: "text.magnifyingglass", in: [.pdf], out: .pdf, [
                text("term", "Find"), toggle("caseSensitive", "Match case"),
             ]),
        Tool(.pdf, "crop", "Set the visible area in points from the top left. Hidden content remains in the file.",
             symbol: "crop", in: [.pdf], out: .pdf, region + [text("pages", "Pages", hint: "all, or 1-3,5")]),
        Tool(.pdf, "searchable", "Read scanned pages with Vision and add an invisible text layer",
             symbol: "doc.text.viewfinder", in: [.pdf], out: .pdf),
        Tool(.pdf, "add-password", "Protect a PDF with AES-256. The password isn’t saved in the flow.",
             symbol: "lock", in: [.pdf], out: .pdf, [ParamSpec(key: "password", label: "New password", kind: .password)]),
        Tool(.pdf, "remove-password", "Unlock a PDF using its current password. The password isn’t saved in the flow.",
             symbol: "lock.open", in: [.pdf], out: .pdf, [ParamSpec(key: "password", label: "Password", kind: .password)]),
        Tool(.pdf, "form-fields", "List PDF field names, types and choices", symbol: "list.bullet.rectangle",
             in: [.pdf], out: .text),
        Tool(.pdf, "add-field", "Place an editable text field or checkbox on a page",
             symbol: "rectangle.and.pencil.and.ellipsis", in: [.pdf], out: .pdf, [
                choice("kind", "Type", ["text", "checkbox"]), text("name", "Field name"), number("page", "Page", "1"),
             ] + region),
        Tool(.pdf, "fill", "Fill a named text field or checkbox. Use yes or no for checkboxes.",
             symbol: "pencil", in: [.pdf], out: .pdf, [choice("kind", "Type", ["text", "checkbox"]), text("name", "Field name"), text("value", "Value")]),
        Tool(.pdf, "flatten", "Render the current page appearance into fixed pages with no editable fields",
             symbol: "doc.on.doc.fill", in: [.pdf], out: .pdf),
        Tool(.pdf, "sign", "Add a typed visual signature in a box. This doesn’t digitally certify the document.",
             symbol: "signature", in: [.pdf], out: .pdf, [
                text("signature", "Name"), number("page", "Page", "1"),
             ] + region),
        Tool(.pdf, "page-numbers", "Number pages along the bottom", symbol: "number",
             in: [.pdf], out: .pdf, [number("start", "First number", "1")]),
        Tool(.pdf, "watermark", "Stamp text across each page", symbol: "textformat",
             in: [.pdf], out: .pdf, [text("text", "Watermark", "Draft")]),
        Tool(.pdf, "create", "Combine all inputs (images, text, PDFs) into one PDF", symbol: "doc.badge.plus",
             in: [.image, .text, .pdf], out: .pdf, [
                choice("pageSize", "Page size", ["letter", "a4", "legal"]),
                number("margin", "Margin (points)", "50"),
                number("fontSize", "Font size", "12"),
                choice("fontFamily", "Font", ["Helvetica", "Times", "Courier"]),
             ]),
        Tool(.pdf, "rotate", "Rotate pages clockwise", symbol: "rotate.right", in: [.pdf], out: .pdf, [
            choice("degrees", "Degrees", ["90", "180", "270"]),
            text("pages", "Pages", hint: "e.g. 1,5-8 — blank for all"),
        ]),
        Tool(.pdf, "remove-pages", "Remove pages (1-indexed)", symbol: "doc.badge.minus", in: [.pdf], out: .pdf, [
            text("pages", "Pages", hint: "e.g. 1, 5-7, 10"),
        ]),

        Tool(.pdf, "keep-pages", "Keep only these pages, in the order listed", symbol: "doc.on.doc",
             in: [.pdf], out: .pdf, [
                text("pages", "Pages", hint: "e.g. 3, 1-2"),
             ]),
        Tool(.pdf, "split", "Split into separate PDFs", symbol: "square.split.2x1", in: [.pdf], out: .pdf, [
            number("every", "Pages per file", "1"),
        ]),
        Tool(.pdf, "to-images", "Turn each page into an image", symbol: "photo.on.rectangle",
             in: [.pdf], out: .image, [
                choice("format", "Format", ["jpeg", "png"]),
                choice("dpi", "Resolution (dpi)", ["72", "150", "300"], "150"),
                text("pages", "Pages", hint: "e.g. 1,5-8, blank for all"),
             ]),
        Tool(.pdf, "extract-text", "Get the text of the PDF", symbol: "doc.plaintext", in: [.pdf], out: .text, [
            toggle("ocr", "Read scanned pages", true),
        ]),
        Tool(.pdf, "compress", "Shrink by turning pages into images (text can no longer be selected)",
             symbol: "arrow.down.right.and.arrow.up.left", in: [.pdf], out: .pdf, [
                choice("quality", "Quality", ["low", "medium", "high"], "medium"),
             ]),

        // MARK: Text
        Tool(.text, "csv-json", "Read a CSV table with headers as JSON", symbol: "tablecells", in: [.text], out: .text),
        Tool(.text, "json-csv", "Convert a JSON array to CSV", symbol: "tablecells", in: [.text], out: .text),
        Tool(.text, "csv-table", "Format CSV as a Markdown table", symbol: "tablecells", in: [.text], out: .text),
        Tool(.text, "hex", "Convert UTF-8 text to or from hexadecimal", symbol: "number", in: [.text], out: .text,
             [choice("operation", "Mode", ["encode", "decode"])]),
        Tool(.text, "coordinates", "Convert coordinate pairs and measure distance along a route", symbol: "map",
             in: [.text], out: .text),
        Tool(.text, "regex", "List matches, groups and offsets", symbol: "text.magnifyingglass",
             in: [.text], out: .text, [text("pattern", "Pattern")]),
        Tool(.text, "diff", "Compare lines with another text", symbol: "text.badge.plus",
             in: [.text], out: .text, [text("other", "Compare with")]),
        Tool(.text, "lorem", "Generate placeholder paragraphs", symbol: "paragraphsign",
             in: [.text], out: .text, [number("paragraphs", "Paragraphs", "2")]),
        Tool(.text, "uuid", "Generate random or time-ordered UUIDs", symbol: "number", in: [.text], out: .text,
             [choice("version", "Version", ["v4", "v7"]), number("count", "Count", "1")]),
        Tool(.text, "inspect-uuid", "Inspect the version and creation time of a UUID", symbol: "clock",
             in: [.text], out: .text),
        Tool(.text, "jwt-decode", "Read JWT headers and claims without verifying authenticity", symbol: "doc.text",
             in: [.text], out: .text),
        Tool(.text, "password", "Generate a random password locally", symbol: "key",
             in: [.text], out: .text, [number("length", "Length", "24")]),
        Tool(.text, "length", "Get character count", symbol: "number", in: [.text], out: .text),
        Tool(.text, "bytes", "Get byte count", symbol: "number", in: [.text], out: .text, [
            choice("encoding", "Encoding", ["utf-8", "utf-16", "ascii"]),
        ]),
        Tool(.text, "base", "Convert a number between bases", symbol: "textformat.123", in: [.text], out: .text, [
            number("from", "From base", "10"), number("to", "To base", "16"),
        ]),
        Tool(.text, "base64-encode", "Encode text or a file to Base64", symbol: "lock", in: DataType.all, out: .text, [
            toggle("urlSafe", "URL-safe"),
        ]),
        Tool(.text, "base64-decode", "Decode Base64 to text", symbol: "lock.open", in: [.text], out: .text),
        Tool(.text, "uri-encode", "Convert a file to a data URI", symbol: "link", in: files, out: .text, [
            text("mimeType", "MIME type", hint: "auto-detected"),
        ]),
        Tool(.text, "json-format", "Pretty-print JSON", symbol: "curlybraces", in: [.text], out: .text, [
            number("indent", "Indent spaces", "2"), toggle("sortKeys", "Sort keys"),
        ]),
        Tool(.text, "json-minify", "Minify JSON", symbol: "curlybraces", in: [.text], out: .text),
        Tool(.text, "remove-slashes", "Remove one level of escape characters", symbol: "line.diagonal",
             in: [.text], out: .text),
        Tool(.text, "url-encode", "URL-encode a string", symbol: "percent", in: [.text], out: .text, [
            toggle("component", "Encode as component", true),
        ]),
        Tool(.text, "url-decode", "URL-decode a string", symbol: "percent", in: [.text], out: .text),
        Tool(.text, "pad-left", "Pad string on the left", symbol: "arrow.left.to.line", in: [.text], out: .text, [
            number("length", "Target length", "10"), text("char", "Padding character", " "),
        ]),
        Tool(.text, "pad-right", "Pad string on the right", symbol: "arrow.right.to.line", in: [.text], out: .text, [
            number("length", "Target length", "10"), text("char", "Padding character", " "),
        ]),
        Tool(.text, "trim-left", "Remove characters from the start", symbol: "scissors", in: [.text], out: .text, [
            text("char", "Character", " "),
        ]),
        Tool(.text, "trim-right", "Remove characters from the end", symbol: "scissors", in: [.text], out: .text, [
            text("char", "Character", " "),
        ]),
        Tool(.text, "reverse", "Reverse a string", symbol: "arrow.uturn.backward", in: [.text], out: .text),
        Tool(.text, "uppercase", "Convert to uppercase", symbol: "textformat.size.larger", in: [.text], out: .text),
        Tool(.text, "lowercase", "Convert to lowercase", symbol: "textformat.size.smaller", in: [.text], out: .text),
        Tool(.text, "hash", "Hash text or a file", symbol: "number.square", in: DataType.all, out: .text, [
            choice("algorithm", "Algorithm", ["md5", "sha1", "sha256", "sha512"], "sha256"),
        ]),
        Tool(.text, "split", "Split by a delimiter and take one part", symbol: "square.split.2x1",
             in: [.text], out: .text, [
                text("delimiter", "Delimiter", ","), number("index", "Index (0-based)", "0"),
             ]),
        Tool(.text, "replace", "Find and replace, with optional regex", symbol: "arrow.left.arrow.right",
             in: [.text], out: .text, [
                text("find", "Find"), text("replace", "Replace with"),
                toggle("regex", "Regular expression"), text("flags", "Regex flags", "g", hint: "g, i, m"),
             ]),
        Tool(.text, "extract", "Pull out links, emails, phone numbers, dates, numbers or a regex's matches",
             symbol: "text.magnifyingglass", in: [.text], out: .text, [
                choice("kind", "Find", ["links", "emails", "phone-numbers", "dates", "addresses", "numbers", "regex"]),
                text("pattern", "Regex", hint: #"Used when Find is regex, e.g. #(\w+)"#),
                toggle("ignoreCase", "Ignore case"),
                toggle("unique", "Remove duplicates", true),
             ]),
        Tool(.text, "lines", "Sort, dedupe, reverse, shuffle or number the lines", symbol: "list.bullet",
             in: [.text], out: .text, [
                choice("operation", "Do", ["sort", "sort-descending", "sort-numeric", "reverse", "unique",
                                           "shuffle", "trim", "remove-empty", "number"]),
             ]),
        Tool(.text, "filter-lines", "Keep or drop the lines that match", symbol: "line.3.horizontal.decrease",
             in: [.text], out: .text, [
                text("match", "Match"),
                choice("mode", "Matching lines", ["keep", "drop"]),
                toggle("regex", "Regular expression"),
                toggle("ignoreCase", "Ignore case", true),
             ]),
        Tool(.text, "change-case", "Title, sentence, camel, snake or kebab case", symbol: "textformat",
             in: [.text], out: .text, [
                choice("style", "Style", ["title", "sentence", "camel", "snake", "kebab"]),
             ]),
        Tool(.text, "clean-link", "Strip tracking parameters from a web link", symbol: "link",
             in: [.text], out: .text),
        Tool(.text, "unicode", "Inspect Unicode scalars and code points", symbol: "character.cursor.ibeam",
             in: [.text], out: .text),
        Tool(.text, "count", "Count words, lines, sentences or paragraphs", symbol: "number",
             in: [.text], out: .text, [
                choice("unit", "Count", ["words", "lines", "sentences", "paragraphs"]),
             ]),
        Tool(.text, "qr-code", "Make a QR code", symbol: "qrcode", in: [.text], out: .image, [
            choice("size", "Size (px)", ["256", "512", "1024"], "512"),
            choice("correction", "Error correction", ["L", "M", "Q", "H"], "M"),
        ]),
        Tool(.text, "speak", "Read the text aloud into an audio file", symbol: "speaker.wave.2.bubble",
             in: [.text], out: .audio, [
                text("language", "Voice", hint: "e.g. en-GB, blank to match the text"),
                choice("rate", "Pace", ["slow", "normal", "fast"], "normal"),
             ]),
        Tool(.text, "translate", "Translate using installed languages (iOS 26)", symbol: "translate",
             in: [.text], out: .text, [
                text("from", "Source language", hint: "en"),
                text("to", "Target language", hint: "es"),
             ]),
        Tool(.text, "summarize", "Summarize with the on-device Apple Intelligence model", symbol: "sparkles",
             in: [.text], out: .text, [
                choice("length", "Length", ["one-line", "short", "detailed"], "short"),
                choice("style", "Style", ["paragraph", "bullets"]),
             ]),
        Tool(.text, "ask-ai", "Rewrite or answer with the on-device Apple Intelligence model",
             symbol: "sparkles", in: [.text], out: .text, [
                text("instruction", "Instruction", hint: "e.g. Fix the grammar"),
             ]),

        // MARK: Files
        Tool(.file, "duplicates", "Group identical inputs by selection number", symbol: "doc.on.doc",
             in: DataType.all, out: .text),
        Tool(.file, "storage", "Rank inputs by size in bytes", symbol: "internaldrive",
             in: DataType.all, out: .text),
        Tool(.file, "zip", "Put all inputs into one ZIP archive", symbol: "doc.zipper",
             in: DataType.all, out: .binary, [
                text("name", "Archive name", "Archive"),
             ]),
        Tool(.file, "unzip", "Extract the files from a ZIP archive", symbol: "shippingbox",
             in: [.binary], out: .binary),
        Tool(.file, "info", "Describe the file: size, dimensions, duration, dates, location",
             symbol: "info.circle", in: DataType.all, out: .text, [
                choice("format", "Format", ["text", "json"]),
             ]),
        Tool(.file, "rename", "Name the result. {name} is the current name, {n} its number, {date} today",
             symbol: "pencil", in: files, out: .binary, [
                text("name", "Name", "{name}", hint: "{name} {n} {date} {time}"),
             ]),
    ]
}
