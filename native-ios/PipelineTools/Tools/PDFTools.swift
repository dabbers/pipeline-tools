import CoreText
import PDFKit
import JavaScriptCore
import UIKit

enum PDFTools {
    static func run(_ step: Step, on value: PipeValue) throws -> PipeValue {
        switch step.toolID {
        case "pdf.redact", "pdf.redact-text", "pdf.searchable", "pdf.sign", "pdf.page-numbers", "pdf.watermark":
            return try overlay(step, value)
        case "pdf.form-fields", "pdf.add-field", "pdf.fill", "pdf.flatten":
            return try form(step, value)
        case "pdf.crop":
            let document = try open(value)
            let selected = try pages(step["pages"], count: document.pageCount)
            for index in selected.isEmpty ? Array(0..<document.pageCount) : Array(selected) {
                guard let page = document.page(at: index) else { throw PipelineError.failed("Missing page.") }
                let transform = visibleTransform(page)
                let size = page.bounds(for: .cropBox).applying(transform).size
                let rect = try ImageTools.redactionArea(step, in: size)
                page.setBounds(rect.applying(transform.inverted()), for: .cropBox)
            }
            return try write(document)
        case "pdf.create": return try combine(step, [value])
        case "pdf.keep-pages":
            let document = try open(value)
            let order = try pageList(step["pages"], count: document.pageCount)
            guard !order.isEmpty else { throw PipelineError.failed("Enter the pages to keep, for example 1-3, 7.") }
            let kept = PDFDocument()
            for index in order {
                if let page = document.page(at: index)?.copy() as? PDFPage { kept.insert(page, at: kept.pageCount) }
            }
            return try write(kept)
        case "pdf.extract-text":
            return .text(try text(of: try open(value), ocr: step.bool("ocr"), name: value.displayName))
        case "pdf.compress":
            return try compress(step, value)
        case "pdf.rotate", "pdf.remove-pages":
            guard let url = value.url, let document = PDFDocument(url: url) else {
                throw PipelineError.failed("The PDF couldn't be read.")
            }
            let selected = try pages(step["pages"], count: document.pageCount)
            if step.toolID == "pdf.rotate" {
                let degrees = step.int("degrees") ?? 90
                for index in selected.isEmpty ? Array(0..<document.pageCount) : selected {
                    if let page = document.page(at: index) { page.rotation = (page.rotation + degrees) % 360 }
                }
            } else {
                guard !selected.isEmpty else { throw PipelineError.failed("Enter the pages to remove.") }
                guard selected.count < document.pageCount else { throw PipelineError.failed("Can't remove every page.") }
                for index in selected.sorted(by: >) { document.removePage(at: index) }
            }
            let output = Temp.url(ext: "pdf")
            guard document.write(to: output) else { throw PipelineError.failed("Writing the PDF failed.") }
            return .file(output, type: .pdf)
        default:
            throw PipelineError.failed("Unknown PDF tool \(step.toolID).")
        }
    }

    private static func open(_ value: PipeValue) throws -> PDFDocument {
        guard let url = value.url, let document = PDFDocument(url: url) else {
            throw PipelineError.failed("\(value.displayName) couldn't be read as a PDF.")
        }
        guard !document.isLocked else {
            throw PipelineError.failed("\(value.displayName) is password protected. Remove the password first.")
        }
        return document
    }

    private static func write(_ document: PDFDocument) throws -> PipeValue {
        let output = Temp.url(ext: "pdf")
        guard document.write(to: output) else { throw PipelineError.failed("Writing the PDF failed.") }
        return .file(output, type: .pdf)
    }

    // PDFKit can emit visible widgets without an AcroForm catalog. Use the
    // shared writer for both field creation and updates so other readers can edit them.
    private static func form(_ step: Step, _ value: PipeValue) throws -> PipeValue {
        guard let url = value.url, let context = JSContext(),
              let library = Bundle.main.url(forResource: "native-forms", withExtension: "js") else {
            throw PipelineError.failed("Missing PDF form component.")
        }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        guard data.count <= 32 * 1024 * 1024 else { throw PipelineError.failed("PDF forms are limited to 32 MiB.") }
        context.evaluateScript(try String(contentsOf: library, encoding: .utf8))
        var args = Dictionary(uniqueKeysWithValues: (step.tool?.params ?? []).map { ($0.key, step[$0.key]) })
        var action = String(step.toolID.dropFirst(4))
        if action == "flatten" {
            action = "fill"
            args = ["fields": "{}", "output": "flattened"]
        } else if action == "fill" {
            let name = step["name"]
            guard !name.isEmpty else { throw PipelineError.failed("Enter a field name.") }
            var answer: Any = step["value"]
            if step["kind"] == "checkbox" {
                switch step["value"].lowercased() {
                case "true", "yes", "1": answer = true
                case "false", "no", "0": answer = false
                default: throw PipelineError.failed("Use yes or no for checkboxes.")
                }
            }
            let json = try JSONSerialization.data(withJSONObject: [name: answer])
            args = ["fields": String(decoding: json, as: UTF8.self), "output": "editable"]
        }
        context.objectForKeyedSubscript("processForm")?.call(withArguments: [data.base64EncodedString(), action, args])
        if let error = context.exception ?? context.objectForKeyedSubscript("failure"), !error.isUndefined {
            throw PipelineError.failed(error.toString() ?? "PDF form error.")
        }
        guard let result = context.objectForKeyedSubscript("output"), result.isString, let output = result.toString() else {
            throw PipelineError.failed("The PDF form could not be processed.")
        }
        if action == "form-fields" { return .text(output) }
        guard let bytes = Data(base64Encoded: output) else { throw PipelineError.failed("Invalid PDF output.") }
        let file = Temp.url(ext: "pdf")
        try bytes.write(to: file, options: .atomic)
        return .file(file, type: .pdf)
    }

    // Map bottom-left PDF points to the visible top-left editor coordinates.
    private static func visibleTransform(_ page: PDFPage) -> CGAffineTransform {
        let box = page.bounds(for: .cropBox)
        switch (page.rotation % 360 + 360) % 360 {
        case 90: return .init(a: 0, b: 1, c: 1, d: 0, tx: -box.minY, ty: -box.minX)
        case 180: return .init(a: -1, b: 0, c: 0, d: 1, tx: box.maxX, ty: -box.minY)
        case 270: return .init(a: 0, b: -1, c: -1, d: 0, tx: box.maxY, ty: box.maxX)
        default: return .init(a: 1, b: 0, c: 0, d: -1, tx: -box.minX, ty: box.maxY)
        }
    }

    private static func matches(_ step: Step, in document: PDFDocument) throws -> [Int: [CGRect]] {
        let term = step["term"]
        guard !term.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw PipelineError.failed("Enter text to redact.")
        }
        var regions = [Int: [CGRect]]()
        for selection in document.findString(term, withOptions: step.bool("caseSensitive") ? [] : .caseInsensitive) {
            for line in selection.selectionsByLine() {
                for page in line.pages {
                    let box = line.bounds(for: page).intersection(page.bounds(for: .cropBox))
                    guard !box.isEmpty else { continue }
                    regions[document.index(for: page), default: []].append(
                        box.applying(visibleTransform(page)).insetBy(dx: -2, dy: -2))
                }
            }
        }
        guard !regions.isEmpty else { throw PipelineError.failed("No matching embedded text found.") }
        return regions
    }

    private static func addTextLayer(_ bitmap: CGImage, to cg: CGContext, size: CGSize) throws -> Int {
        let lines = try VisionTools.lines(in: bitmap)
        for (text, box) in lines where !box.isEmpty {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: 16)]))
            var ascent: CGFloat = 0, descent: CGFloat = 0
            let width = CTLineGetTypographicBounds(line, &ascent, &descent, nil)
            guard width > 0, ascent + descent > 0 else { continue }
            cg.saveGState()
            cg.translateBy(x: box.minX * size.width, y: (1 - box.minY) * size.height)
            cg.scaleBy(x: box.width * size.width / width, y: -box.height * size.height / (ascent + descent))
            cg.textMatrix = .identity
            cg.textPosition = CGPoint(x: 0, y: descent)
            cg.setTextDrawingMode(.invisible)
            CTLineDraw(line, cg)
            cg.restoreGState()
        }
        return lines.count
    }

    // Redactions must be composited into the pixels before writing the PDF.
    // Stamps draw over the existing page and keep its text selectable.
    private static func overlay(_ step: Step, _ value: PipeValue) throws -> PipeValue {
        let document = try open(value)
        let selected = Set(try pages(step["pages"], count: document.pageCount))
        let hidden = step.toolID == "pdf.redact-text" ? try matches(step, in: document) : [:]
        let signaturePage = step.int("page") ?? 0
        if step.toolID == "pdf.sign" && (signaturePage < 1 || signaturePage > document.pageCount ||
            step["signature"].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
            throw PipelineError.failed("Choose a page and enter a signature.")
        }
        var recognized = 0
        let first = step.int("start") ?? 1
        guard first >= 0, first <= 999999, document.pageCount > 0 else {
            throw PipelineError.failed("Invalid page count or starting number.")
        }
        let output = Temp.url(ext: "pdf")
        let writer = UIGraphicsPDFRenderer(bounds: .zero)
        var completed = false
        defer { if !completed { try? FileManager.default.removeItem(at: output) } }
        var failure: Error?
        try writer.writePDF(to: output) { context in
            for index in 0..<document.pageCount {
                do {
                    try Task.checkCancellation()
                    guard let page = document.page(at: index) else { throw PipelineError.failed("Missing PDF page.") }
                    try autoreleasepool {
                        let box = page.bounds(for: .cropBox)
                        let size = page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
                        let bounds = CGRect(origin: .zero, size: size)
                        context.beginPage(withBounds: bounds, pageInfo: [:])
                        if step.toolID == "pdf.searchable" {
                            let bitmap = try render(page, dpi: 180)
                            UIImage(cgImage: bitmap).draw(in: bounds)
                            recognized += try addTextLayer(bitmap, to: context.cgContext, size: size)
                            return
                        }
                        if step.toolID == "pdf.redact" || step.toolID == "pdf.redact-text" {
                            let bitmap = try render(page, dpi: 144)
                            let pixels = CGSize(width: bitmap.width, height: bitmap.height)
                            var areas = hidden[index] ?? []
                            if step.toolID == "pdf.redact" && (selected.isEmpty || selected.contains(index)) {
                                areas.append(try ImageTools.redactionArea(step, in: size))
                            }
                            let clean = try ImageTools.draw(size: pixels, opaque: true) { cg in
                                UIImage(cgImage: bitmap).draw(at: .zero)
                                for area in areas {
                                    let scale = CGAffineTransform(scaleX: pixels.width / size.width, y: pixels.height / size.height)
                                    cg.setFillColor(UIColor.black.cgColor)
                                    cg.fill(area.applying(scale).integral)
                                }
                            }
                            UIImage(cgImage: clean).draw(in: bounds)
                            return
                        }
                        let cg = context.cgContext
                        cg.saveGState()
                        cg.translateBy(x: 0, y: size.height)
                        cg.scaleBy(x: 1, y: -1)
                        page.draw(with: .cropBox, to: cg)
                        cg.restoreGState()
                        if step.toolID == "pdf.sign" {
                            guard index + 1 == signaturePage else { return }
                            let box = try ImageTools.redactionArea(step, in: size)
                            let name = step["signature"] as NSString
                            let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.italicSystemFont(ofSize: 32), .foregroundColor: UIColor.black]
                            let metrics = name.size(withAttributes: attrs)
                            let scale = min(box.width / max(1, metrics.width), box.height / max(1, metrics.height))
                            cg.saveGState()
                            cg.clip(to: box)
                            cg.translateBy(x: box.minX, y: box.midY - metrics.height * scale / 2)
                            cg.scaleBy(x: scale, y: scale)
                            name.draw(at: .zero, withAttributes: attrs)
                            cg.restoreGState()
                            return
                        }
                        let watermark = step.toolID == "pdf.watermark"
                        let label = (watermark ? step["text"] : String(first + index)) as NSString
                        guard label.length > 0 else { throw PipelineError.failed("Enter watermark text.") }
                        let font = UIFont.boldSystemFont(ofSize: watermark ? 42 : 12)
                        let attributes: [NSAttributedString.Key: Any] = [
                            .font: font, .foregroundColor: UIColor.black.withAlphaComponent(watermark ? 0.3 : 1)]
                        let line = label.size(withAttributes: attributes)
                        let factor = min(1, size.width * 0.9 / max(1, line.width))
                        cg.saveGState()
                        cg.translateBy(x: bounds.midX, y: watermark ? bounds.midY : size.height - 18)
                        if watermark { cg.rotate(by: -.pi / 6) }
                        cg.scaleBy(x: factor, y: factor)
                        label.draw(at: CGPoint(x: -line.width/2, y: -line.height/2), withAttributes: attributes)
                        cg.restoreGState()
                    }
                } catch { failure = error; return }
            }
        }
        if let failure { throw failure }
        if step.toolID == "pdf.searchable" && recognized == 0 { throw PipelineError.failed("No text recognized.") }
        completed = true
        return .file(output, type: .pdf)
    }

    // MARK: Splitting

    /// One PDF for every `every` pages, named after the pages it holds.
    static func split(_ step: Step, _ value: PipeValue) throws -> [PipeValue] {
        let document = try open(value)
        let every = max(1, step.int("every") ?? 1)
        let digits = String(document.pageCount).count
        func padded(_ number: Int) -> String { String(repeating: "0", count: max(0, digits - String(number).count)) + String(number) }
        var parts: [PipeValue] = []
        do {
            for first in stride(from: 0, to: document.pageCount, by: every) {
                let last = min(first + every, document.pageCount) - 1
                let part = PDFDocument()
                for index in first...last {
                    if let page = document.page(at: index)?.copy() as? PDFPage { part.insert(page, at: part.pageCount) }
                }
                let pages = first == last ? "p\(padded(first + 1))" : "p\(padded(first + 1))-\(padded(last + 1))"
                parts.append(try write(part).titled("\(value.stem)-\(pages)"))
            }
        } catch {
            parts.compactMap(\.url).forEach { try? FileManager.default.removeItem(at: $0) }
            throw error
        }
        return parts
    }

    /// A picture of every page (or of the chosen pages).
    static func images(_ step: Step, _ value: PipeValue) throws -> [PipeValue] {
        let document = try open(value)
        let chosen = try pageList(step["pages"], count: document.pageCount)
        let indexes = chosen.isEmpty ? Array(0..<document.pageCount) : chosen
        let dpi = CGFloat(step.int("dpi") ?? 150)
        let format = step["format"] == "png" ? "png" : "jpeg"
        let digits = String(document.pageCount).count
        var results: [PipeValue] = []
        do {
            for index in indexes {
                if Task.isCancelled { throw PipelineError.cancelled }
                guard let page = document.page(at: index) else { continue }
                let output = Temp.url(ext: format == "png" ? "png" : "jpg")
                try autoreleasepool {
                    try ImageTools.encode(try render(page, dpi: dpi), format: format, quality: 0.9).write(to: output)
                }
                let number = String(repeating: "0", count: max(0, digits - String(index + 1).count)) + String(index + 1)
                results.append(PipeValue.file(output, type: .image).titled("\(value.stem)-p\(number)"))
            }
        } catch {
            results.compactMap(\.url).forEach { try? FileManager.default.removeItem(at: $0) }
            throw error
        }
        return results
    }

    /// Draws a page the way a viewer shows it, on white.
    static func render(_ page: PDFPage, dpi: CGFloat) throws -> CGImage {
        let box = page.bounds(for: .cropBox)
        let sideways = page.rotation % 180 != 0
        let points = sideways ? CGSize(width: box.height, height: box.width) : box.size
        guard points.width > 0, points.height > 0 else { throw PipelineError.failed("A page of this PDF has no size.") }
        // Very large pages are drawn smaller instead of running out of memory.
        let scale = min(dpi / 72, (40_000_000 / (points.width * points.height)).squareRoot())
        let size = CGSize(width: (points.width * scale).rounded(), height: (points.height * scale).rounded())
        return try ImageTools.draw(size: size, opaque: true) { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            // PDF pages are drawn from the bottom left.
            context.translateBy(x: 0, y: size.height)
            context.scaleBy(x: scale, y: -scale)
            page.draw(with: .cropBox, to: context)
        }
    }

    // MARK: Text

    private static func text(of document: PDFDocument, ocr: Bool, name: String) throws -> String {
        var pages: [String] = []
        for index in 0..<document.pageCount {
            if Task.isCancelled { throw PipelineError.cancelled }
            guard let page = document.page(at: index) else { continue }
            var text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty, ocr {
                // A scanned page is a picture of text.
                text = try autoreleasepool { try VisionTools.text(in: try render(page, dpi: 200)) }
            }
            if !text.isEmpty { pages.append(text) }
        }
        guard !pages.isEmpty else {
            throw PipelineError.failed(ocr ? "No text was found in \(name)."
                                           : "\(name) has no text layer. Turn on \"Read scanned pages\" to read it with OCR.")
        }
        return pages.joined(separator: "\n\n")
    }

    // MARK: Compress

    /// Rebuilds the PDF with every page as one JPEG. Keeps the original when that isn't smaller.
    private static func compress(_ step: Step, _ value: PipeValue) throws -> PipeValue {
        let document = try open(value)
        let (dpi, quality): (CGFloat, Double) = switch step["quality"] {
        case "low": (96, 0.4)
        case "high": (200, 0.75)
        default: (144, 0.55)
        }
        let output = Temp.url(ext: "pdf")
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792))
        var failure: Error?
        try renderer.writePDF(to: output) { context in
            for index in 0..<document.pageCount {
                guard failure == nil, !Task.isCancelled, let page = document.page(at: index) else { continue }
                autoreleasepool {
                    do {
                        let image = try render(page, dpi: dpi)
                        let jpeg = try ImageTools.encode(image, format: "jpeg", quality: quality)
                        // A JPEG handed over as-is is stored in the PDF without being re-compressed.
                        guard let provider = CGDataProvider(data: jpeg as CFData),
                              let picture = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true,
                                                    intent: .defaultIntent) else {
                            throw PipelineError.failed("Compressing a page failed.")
                        }
                        let box = page.bounds(for: .cropBox)
                        let size = page.rotation % 180 != 0 ? CGSize(width: box.height, height: box.width) : box.size
                        let bounds = CGRect(origin: .zero, size: size)
                        context.beginPage(withBounds: bounds, pageInfo: [:])
                        let cg = context.cgContext
                        cg.translateBy(x: 0, y: size.height)
                        cg.scaleBy(x: 1, y: -1)
                        cg.draw(picture, in: bounds)
                    } catch {
                        failure = error
                    }
                }
            }
        }
        if let failure {
            try? FileManager.default.removeItem(at: output)
            throw failure
        }
        if Task.isCancelled {
            try? FileManager.default.removeItem(at: output)
            throw PipelineError.cancelled
        }
        let smaller = PipeValue.file(output, type: .pdf)
        if smaller.byteCount >= value.byteCount, let url = value.url {
            // Already as small as this method can make it: hand the original on untouched.
            try? FileManager.default.removeItem(at: output)
            return .file(try Temp.link(url), type: .pdf)
        }
        return smaller
    }

    // MARK: Combining

    /// Builds one PDF from every input: a page per image, flowing pages for text,
    /// and the existing pages of any PDF, in order.
    static func combine(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        let document = PDFDocument()
        var scratch: [URL] = []
        defer { scratch.forEach { try? FileManager.default.removeItem(at: $0) } }
        for value in values {
            var source = value.url
            if value.type != .pdf {
                source = try create(step, from: value).url
                if let source { scratch.append(source) }
            }
            guard let source, let part = PDFDocument(url: source) else {
                throw PipelineError.failed("\(value.displayName) couldn't be read.")
            }
            for index in 0..<part.pageCount {
                if let page = part.page(at: index)?.copy() as? PDFPage {
                    document.insert(page, at: document.pageCount)
                }
            }
        }
        guard document.pageCount > 0 else { throw PipelineError.failed("There was nothing to put in the PDF.") }
        let output = Temp.url(ext: "pdf")
        guard document.write(to: output) else { throw PipelineError.failed("Writing the PDF failed.") }
        return .file(output, type: .pdf)
    }

    /// Parses `3, 1-2, 9-7` into zero-based page indexes, in the order written.
    private static func pageList(_ spec: String, count: Int) throws -> [Int] {
        var result: [Int] = []
        for part in spec.split(separator: ",") {
            let bounds = part.split(separator: "-").map { Int($0.trimmingCharacters(in: .whitespaces)) }
            guard let first = bounds.first ?? nil, let last = bounds.last ?? nil, bounds.count <= 2, first >= 1, last >= 1 else {
                throw PipelineError.failed("\"\(part.trimmingCharacters(in: .whitespaces))\" isn't a valid page or range.")
            }
            guard max(first, last) <= count else {
                throw PipelineError.failed("Page \(max(first, last)) doesn't exist (the PDF has \(count)).")
            }
            result += first <= last ? Array((first - 1)...(last - 1)) : Array(((last - 1)...(first - 1)).reversed())
        }
        return result
    }

    /// Parses `1, 5-7, 10` into zero-based page indexes.
    private static func pages(_ spec: String, count: Int) throws -> [Int] {
        var result = Set<Int>()
        for part in spec.split(separator: ",") {
            let bounds = part.split(separator: "-").map { Int($0.trimmingCharacters(in: .whitespaces)) }
            guard let first = bounds.first ?? nil, let last = bounds.last ?? nil, bounds.count <= 2,
                  first >= 1, last >= first else {
                throw PipelineError.failed("\"\(part)\" isn't a valid page or range.")
            }
            guard last <= count else { throw PipelineError.failed("Page \(last) doesn't exist (the PDF has \(count)).") }
            result.formUnion((first - 1)...(last - 1))
        }
        return result.sorted()
    }

    private static func create(_ step: Step, from value: PipeValue) throws -> PipeValue {
        let page: CGRect = switch step["pageSize"] {
        case "a4": CGRect(x: 0, y: 0, width: 595, height: 842)
        case "legal": CGRect(x: 0, y: 0, width: 612, height: 1008)
        default: CGRect(x: 0, y: 0, width: 612, height: 792)
        }
        let margin = min(200, max(0, step.double("margin") ?? 50))
        let content = page.insetBy(dx: margin, dy: margin)
        let output = Temp.url(ext: "pdf")
        let renderer = UIGraphicsPDFRenderer(bounds: page)

        if value.type == .image {
            guard let url = value.url, let image = UIImage(contentsOfFile: url.path) else {
                throw PipelineError.failed("The image couldn't be read.")
            }
            // Photos go in as JPEG, the way they came; drawing them plainly would store every
            // pixel uncompressed-ish and make the PDF many times larger. Graphics stay exact.
            var photo: CGImage?
            if ["jpg", "jpeg", "heic", "heif"].contains(url.pathExtension.lowercased()) {
                let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
                let jpeg = try ImageTools.encode(try ImageTools.upright(image, size: pixels), format: "jpeg", quality: 0.85)
                photo = CGDataProvider(data: jpeg as CFData).flatMap {
                    CGImage(jpegDataProviderSource: $0, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
                }
            }
            try renderer.writePDF(to: output) { context in
                context.beginPage()
                let factor = min(content.width / image.size.width, content.height / image.size.height, 1)
                let size = CGSize(width: image.size.width * factor, height: image.size.height * factor)
                let frame = CGRect(x: content.midX - size.width / 2, y: content.midY - size.height / 2,
                                   width: size.width, height: size.height)
                guard let photo else { return image.draw(in: frame) }
                let cg = context.cgContext
                cg.translateBy(x: 0, y: page.height)
                cg.scaleBy(x: 1, y: -1)
                cg.draw(photo, in: CGRect(x: frame.minX, y: page.height - frame.maxY, width: frame.width, height: frame.height))
            }
        } else {
            let fontName = ["Times": "TimesNewRomanPSMT", "Courier": "Courier"][step["fontFamily"]] ?? "Helvetica"
            let fontSize = min(72, max(6, step.double("fontSize") ?? 12))
            let font = UIFont(name: fontName, size: fontSize) ?? .systemFont(ofSize: fontSize)
            let text = NSAttributedString(string: value.text ?? "", attributes: [.font: font, .foregroundColor: UIColor.black])
            let framesetter = CTFramesetterCreateWithAttributedString(text)
            try renderer.writePDF(to: output) { context in
                var location = 0
                repeat {
                    context.beginPage()
                    let cg = context.cgContext
                    // Core Text draws with a bottom-left origin.
                    cg.textMatrix = .identity
                    cg.translateBy(x: 0, y: page.height)
                    cg.scaleBy(x: 1, y: -1)
                    let frame = CTFramesetterCreateFrame(
                        framesetter, CFRange(location: location, length: 0), CGPath(rect: content, transform: nil), nil)
                    CTFrameDraw(frame, cg)
                    let visible = CTFrameGetVisibleStringRange(frame).length
                    if visible == 0 { break }
                    location += visible
                } while location < text.length
            }
        }
        return .file(output, type: .pdf)
    }
}
