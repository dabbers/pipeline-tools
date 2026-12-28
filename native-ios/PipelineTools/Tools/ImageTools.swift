import CoreImage
import ImageIO
import UIKit
import UniformTypeIdentifiers

enum ImageTools {
    static func run(_ step: Step, on value: PipeValue) throws -> PipeValue {
        guard let url = value.url else { throw PipelineError.failed("No image file.") }
        if step.toolID == "image.strip-metadata" { return try stripMetadata(step, url) }
        guard let source = UIImage(contentsOfFile: url.path) else {
            throw PipelineError.failed("\(value.displayName) couldn't be read as an image.")
        }
        // Keep the source format unless a tool changes it; anything exotic becomes JPEG.
        var format = ["png": "png", "heic": "heic", "heif": "heic", "tiff": "tiff", "tif": "tiff", "gif": "gif"][
            url.pathExtension.lowercased()] ?? "jpeg"
        var quality = 0.92
        let size = CGSize(width: source.size.width * source.scale, height: source.size.height * source.scale)
        var image: CGImage

        switch step.toolID {
        case "image.redact":
            let area = try redactionArea(step, in: size)
            image = try draw(size: size) { context in
                source.draw(in: CGRect(origin: .zero, size: size))
                context.setFillColor(UIColor.black.cgColor)
                context.fill(area.integral)
            }
            let output = Temp.url(ext: "png")
            try encode(image, format: "png", quality: 1).write(to: output, options: .atomic)
            return .file(output, type: .image)

        case "image.color":
            guard let x = step.double("x"), let y = step.double("y"),
                  x >= 0, y >= 0, x < size.width, y < size.height, x.rounded() == x, y.rounded() == y,
                  let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let pixel = try upright(source, size: size).cropping(to: CGRect(x: x, y: y, width: 1, height: 1)),
                  let ctx = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                      space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
                  let rgb = ctx.data?.assumingMemoryBound(to: UInt8.self) else {
                throw PipelineError.failed("Choose a whole pixel inside the image.")
            }
            ctx.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            let hex = (0..<3).map { i in String(format: "%02x", min(255, Int(rgb[i]) * 255 / max(1, Int(rgb[3])))) }
            return .text("#" + hex.joined())

        case "image.dimensions":
            let (w, h) = (Int(size.width), Int(size.height))
            return .text(step["format"] == "json" ? "{\"width\":\(w),\"height\":\(h)}" : "\(w),\(h)")

        case "image.extract-text":
            return .text(try VisionTools.text(in: upright(source, size: size), fast: step["mode"] == "fast"))

        case "image.scan-code":
            let codes = try VisionTools.codes(in: upright(source, size: size))
            guard !codes.isEmpty else { throw PipelineError.failed("No QR code or barcode was found in \(value.displayName).") }
            return .text(codes.joined(separator: "\n"))

        case "image.resize":
            let target = try resizeTarget(step, from: size)
            image = try draw(size: target) { _ in source.draw(in: CGRect(origin: .zero, size: target)) }

        case "image.compress":
            image = try upright(source, size: size)
            format = step["format"]
            quality = min(100, max(1, step.double("quality") ?? 80)) / 100

        case "image.convert":
            image = try upright(source, size: size)
            format = step["format"]
            quality = min(100, max(1, step.double("quality") ?? 80)) / 100

        case "image.rotate":
            let degrees = step.int("degrees") ?? 90
            let target = degrees == 180 ? size : CGSize(width: size.height, height: size.width)
            image = try draw(size: target) { context in
                context.translateBy(x: target.width / 2, y: target.height / 2)
                context.rotate(by: CGFloat(degrees) * .pi / 180)
                source.draw(in: CGRect(x: -size.width / 2, y: -size.height / 2, width: size.width, height: size.height))
            }

        case "image.flip":
            let horizontal = step["direction"] != "vertical"
            image = try draw(size: size) { context in
                context.translateBy(x: horizontal ? size.width : 0, y: horizontal ? 0 : size.height)
                context.scaleBy(x: horizontal ? -1 : 1, y: horizontal ? 1 : -1)
                source.draw(in: CGRect(origin: .zero, size: size))
            }

        case "image.grayscale":
            let input = CIImage(cgImage: try upright(source, size: size))
            image = try render(input.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 0]), from: input.extent)

        case "image.crop":
            guard let width = step.double("width"), let height = step.double("height"), width >= 1, height >= 1 else {
                throw PipelineError.failed("Crop needs a width and height.")
            }
            let rect = CGRect(x: step.double("left") ?? 0, y: step.double("top") ?? 0, width: width, height: height)
                .intersection(CGRect(origin: .zero, size: size)).integral
            guard !rect.isEmpty, let cropped = try upright(source, size: size).cropping(to: rect) else {
                throw PipelineError.failed("The crop region is outside the image (\(Int(size.width))×\(Int(size.height))).")
            }
            image = cropped

        case "image.crop-to-ratio":
            let target = Ratio.fit(size, to: try Ratio.parse(step["ratio"]), inside: true)
            let offset = Ratio.offset(step["position"], slack: CGSize(width: size.width - target.width,
                                                                     height: size.height - target.height))
            let rect = CGRect(origin: offset, size: target).integral.intersection(CGRect(origin: .zero, size: size))
            guard let cropped = try upright(source, size: size).cropping(to: rect) else {
                throw PipelineError.failed("Cropping failed.")
            }
            image = cropped

        case "image.pad-to-ratio":
            let fitted = Ratio.fit(size, to: try Ratio.parse(step["ratio"]), inside: false)
            let target = CGSize(width: fitted.width.rounded(), height: fitted.height.rounded())
            let background = step["background"]
            let blurred = background == "blur" ? try blurredFill(try upright(source, size: size), size: target) : nil
            image = try draw(size: target) { context in
                let canvas = CGRect(origin: .zero, size: target)
                if let blurred {
                    UIImage(cgImage: blurred).draw(in: canvas)
                } else if background != "transparent" {
                    (background == "black" ? UIColor.black : UIColor.white).setFill()
                    context.fill(canvas)
                }
                source.draw(in: CGRect(x: (target.width - size.width) / 2, y: (target.height - size.height) / 2,
                                       width: size.width, height: size.height))
            }
            if background == "transparent" { format = "png" }

        case "image.remove-background":
            let subject = try VisionTools.subject(of: upright(source, size: size), crop: step.bool("crop"))
            let background = step["background"]
            if background == "transparent" {
                image = subject
                format = "png"
            } else {
                let canvas = CGSize(width: subject.width, height: subject.height)
                image = try draw(size: canvas) { context in
                    (background == "black" ? UIColor.black : UIColor.white).setFill()
                    context.fill(CGRect(origin: .zero, size: canvas))
                    UIImage(cgImage: subject).draw(in: CGRect(origin: .zero, size: canvas))
                }
            }

        case "image.blur-faces":
            let pixels = try upright(source, size: size)
            let faces = try VisionTools.faces(in: pixels)
            // Nothing to hide: the image goes on exactly as it came.
            guard !faces.isEmpty else { return .file(try Temp.link(url), type: .image) }
            image = try hideFaces(pixels, faces, style: step["style"])

        case "image.watermark":
            image = try watermark(step, source, size: size)

        default:
            throw PipelineError.failed("Unknown image tool \(step.toolID).")
        }

        let output = Temp.url(ext: format == "jpeg" ? "jpg" : format)
        try encode(image, format: format, quality: quality, properties: metadata(of: url)).write(to: output)
        return .file(output, type: .image)
    }

    static func redactionArea(_ step: Step, in size: CGSize) throws -> CGRect {
        guard let x = step.double("left"), let y = step.double("top"),
              let w = step.double("width"), let h = step.double("height"),
              x >= 0, y >= 0, w > 0, h > 0, x+w <= size.width, y+h <= size.height else {
            throw PipelineError.failed("The rectangle must fit inside every selected page or image.")
        }
        return CGRect(x: x, y: y, width: w, height: h)
    }

    // MARK: Encoding

    static func encode(_ image: CGImage, format: String, quality: Double, properties: [CFString: Any] = [:]) throws -> Data {
        let type: UTType = switch format {
        case "png": .png
        case "heic": .heic
        case "tiff": .tiff
        case "gif": .gif
        default: .jpeg
        }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else {
            throw PipelineError.failed("This device can't write \(format.uppercased()) images.")
        }
        var options = properties
        options[kCGImageDestinationLossyCompressionQuality] = quality
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw PipelineError.failed("Writing the \(format.uppercased()) image failed.")
        }
        return data as Data
    }

    /// The capture details worth carrying into an edited copy: camera, date and location.
    /// The orientation is dropped because edits bake it into the pixels.
    static func metadata(of url: URL) -> [CFString: Any] {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let all = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return [:] }
        var kept: [CFString: Any] = [kCGImagePropertyOrientation: 1]
        if var exif = all[kCGImagePropertyExifDictionary] as? [CFString: Any] {
            exif[kCGImagePropertyExifPixelXDimension] = nil
            exif[kCGImagePropertyExifPixelYDimension] = nil
            kept[kCGImagePropertyExifDictionary] = exif
        }
        if var tiff = all[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
            tiff[kCGImagePropertyTIFFOrientation] = 1
            kept[kCGImagePropertyTIFFDictionary] = tiff
        }
        for key in [kCGImagePropertyGPSDictionary, kCGImagePropertyIPTCDictionary] {
            if let value = all[key] { kept[key] = value }
        }
        return kept
    }

    /// Removes metadata without touching the pixels where the format allows it.
    private static func stripMetadata(_ step: Step, _ url: URL) throws -> PipeValue {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let type = CGImageSourceGetType(source) else {
            throw PipelineError.failed("The image couldn't be read.")
        }
        let everything = step["remove"] == "everything"
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        let orientation = properties[kCGImagePropertyOrientation] ?? 1
        let output = Temp.url(ext: url.pathExtension.isEmpty ? "jpg" : url.pathExtension)

        // First choice: rewrite only the metadata, leaving the compressed image data as it is.
        let metadata: CGMutableImageMetadata
        if everything {
            // Nothing stays but the orientation, without which the picture would turn.
            metadata = CGImageMetadataCreateMutable()
            CGImageMetadataSetValueMatchingImageProperty(metadata, kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFOrientation,
                                                         orientation as CFTypeRef)
        } else {
            metadata = CGImageSourceCopyMetadataAtIndex(source, 0, nil).flatMap { CGImageMetadataCreateMutableCopy($0) }
                ?? CGImageMetadataCreateMutable()
            // The GPS fields, and the place names some apps add.
            let places: Set<String> = ["Location", "Sublocation", "City", "State", "ProvinceState", "Country", "CountryName",
                                       "CountryCode", "LocationCreated", "LocationShown"]
            var doomed: [CFString] = []
            CGImageMetadataEnumerateTagsUsingBlock(metadata, nil, nil) { path, tag in
                let name = CGImageMetadataTagCopyName(tag) as String? ?? ""
                if name.hasPrefix("GPS") || places.contains(name) { doomed.append(path) }
                return true
            }
            for path in doomed { CGImageMetadataRemoveTagWithPath(metadata, nil, path) }
        }
        if let destination = CGImageDestinationCreateWithURL(output as CFURL, type, 1, nil) {
            let options: [CFString: Any] = [kCGImageDestinationMetadata: metadata, kCGImageDestinationMergeMetadata: false]
            // Formats differ in how much of this they honour, so the result is checked before it is trusted.
            if CGImageDestinationCopyImageSource(destination, source, options as CFDictionary, nil),
               clean(output, everything: everything, orientation: orientation) {
                return .file(output, type: .image)
            }
            try? FileManager.default.removeItem(at: output)
        }

        // Otherwise re-encode at high quality with only what should stay.
        guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let destination = CGImageDestinationCreateWithURL(output as CFURL, type, 1, nil) else {
            throw PipelineError.failed("The image couldn't be rewritten.")
        }
        var kept: [CFString: Any] = [kCGImagePropertyOrientation: orientation, kCGImageDestinationLossyCompressionQuality: 0.95]
        if !everything {
            for key in [kCGImagePropertyExifDictionary, kCGImagePropertyTIFFDictionary, kCGImagePropertyIPTCDictionary] {
                if let value = properties[key] { kept[key] = value }
            }
        }
        CGImageDestinationAddImage(destination, image, kept as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw PipelineError.failed("Writing the image failed.") }
        return .file(output, type: .image)
    }

    /// Checks that a metadata rewrite really removed what it was asked to.
    private static func clean(_ url: URL, everything: Bool, orientation: Any) -> Bool {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return false }
        if properties[kCGImagePropertyGPSDictionary] != nil { return false }
        if (properties[kCGImagePropertyOrientation] as? Int ?? 1) != (orientation as? Int ?? 1) { return false }
        guard everything else { return true }
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        return exif[kCGImagePropertyExifDateTimeOriginal] == nil && tiff[kCGImagePropertyTIFFMake] == nil
            && tiff[kCGImagePropertyTIFFModel] == nil && exif[kCGImagePropertyExifLensModel] == nil
    }

    // MARK: Single-image helpers

    private static func resizeTarget(_ step: Step, from size: CGSize) throws -> CGSize {
        let (width, height, scale) = (step.double("width"), step.double("height"), step.double("scale"))
        var target: CGSize
        if let scale, scale > 0 {
            target = CGSize(width: size.width * scale / 100, height: size.height * scale / 100)
        } else if let width, let height {
            if step.bool("maintainAspect") {
                let factor = min(width / size.width, height / size.height)
                target = CGSize(width: size.width * factor, height: size.height * factor)
            } else {
                target = CGSize(width: width, height: height)
            }
        } else if let width {
            target = CGSize(width: width, height: size.height * width / size.width)
        } else if let height {
            target = CGSize(width: size.width * height / size.height, height: height)
        } else {
            throw PipelineError.failed("Resize needs a width, height, or scale.")
        }
        target = CGSize(width: max(1, target.width.rounded()), height: max(1, target.height.rounded()))
        guard target.width <= 16_384, target.height <= 16_384 else {
            throw PipelineError.failed("The resized image would be too large.")
        }
        return target
    }

    /// The image blown up to cover `size` and blurred, as a backdrop for itself.
    private static func blurredFill(_ image: CGImage, size: CGSize) throws -> CGImage {
        let input = CIImage(cgImage: image)
        let scale = max(size.width / input.extent.width, size.height / input.extent.height)
        let scaled = input.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let blurred = scaled.clampedToExtent()
            .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: max(size.width, size.height) / 30])
            .applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: -0.08])
        let rect = CGRect(x: scaled.extent.midX - size.width / 2, y: scaled.extent.midY - size.height / 2,
                          width: size.width, height: size.height)
        return try render(blurred, from: rect)
    }

    private static func hideFaces(_ image: CGImage, _ faces: [CGRect], style: String) throws -> CGImage {
        let input = CIImage(cgImage: image)
        var output = input
        for face in faces {
            // A little wider than the detected box, in Core Image's bottom-left coordinates.
            let grown = face.insetBy(dx: -face.width * 0.15, dy: -face.height * 0.2)
            let rect = CGRect(x: grown.minX, y: input.extent.height - grown.maxY, width: grown.width, height: grown.height)
                .intersection(input.extent)
            let cover: CIImage = switch style {
            case "block": CIImage(color: .black)
            case "blur": input.clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: max(12, face.width / 4)])
            default: input.clampedToExtent().applyingFilter("CIPixellate", parameters: [
                kCIInputScaleKey: max(10, face.width / 6), kCIInputCenterKey: CIVector(x: rect.midX, y: rect.midY),
            ])
            }
            output = cover.cropped(to: rect).composited(over: output)
        }
        return try render(output, from: input.extent)
    }

    private static func watermark(_ step: Step, _ source: UIImage, size: CGSize) throws -> CGImage {
        let text = step["text"]
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { throw PipelineError.failed("Watermark needs some text.") }
        let short = min(size.width, size.height)
        let fontSize = short * (["small": 0.03, "large": 0.08][step["size"]] ?? 0.05)
        let opacity = min(100, max(5, step.double("opacity") ?? 60)) / 100
        let dark = step["color"] == "black"
        // A soft shadow in the opposite tone keeps the text readable on any picture.
        let shadow = NSShadow()
        shadow.shadowColor = (dark ? UIColor.white : UIColor.black).withAlphaComponent(0.45 * opacity)
        shadow.shadowBlurRadius = fontSize / 6
        let attributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: fontSize, weight: .semibold),
            .foregroundColor: (dark ? UIColor.black : UIColor.white).withAlphaComponent(opacity),
            .shadow: shadow,
        ]
        let label = text as NSString
        let box = label.size(withAttributes: attributes)
        let margin = fontSize * 0.8
        let position = step["position"]

        return try draw(size: size) { context in
            source.draw(in: CGRect(origin: .zero, size: size))
            if position == "tile" {
                // Repeated on a slant across the whole picture.
                context.translateBy(x: size.width / 2, y: size.height / 2)
                context.rotate(by: -.pi / 6)
                let reach = hypot(size.width, size.height) / 2
                let (stepX, stepY) = (box.width + fontSize * 3, box.height + fontSize * 4)
                var row = 0
                var y = -reach
                while y < reach {
                    var x = -reach - (row % 2 == 0 ? 0 : stepX / 2)
                    while x < reach {
                        label.draw(at: CGPoint(x: x, y: y), withAttributes: attributes)
                        x += stepX
                    }
                    y += stepY
                    row += 1
                }
                return
            }
            let x: CGFloat = position.hasSuffix("left") ? margin : (position == "center" ? (size.width - box.width) / 2 : size.width - box.width - margin)
            let y: CGFloat = position.hasPrefix("top") ? margin : (position == "center" ? (size.height - box.height) / 2 : size.height - box.height - margin)
            label.draw(at: CGPoint(x: max(0, x), y: max(0, y)), withAttributes: attributes)
        }
    }

    // MARK: Text to image

    static func qrCode(_ step: Step, text: String) throws -> PipeValue {
        guard !text.isEmpty else { throw PipelineError.failed("There is no text to put in the QR code.") }
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { throw PipelineError.failed("QR codes can't be made on this device.") }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue(step["correction"].isEmpty ? "M" : step["correction"], forKey: "inputCorrectionLevel")
        guard let code = filter.outputImage, let modules = try? render(code, from: code.extent) else {
            throw PipelineError.failed("That is too much text for a QR code (about 2,900 characters is the limit).")
        }
        // Whole-pixel modules with a quiet border, so scanners read it reliably.
        let side = CGFloat(step.int("size") ?? 512)
        let scale = max(1, (side / CGFloat(modules.width + 6)).rounded(.down))
        let drawn = CGFloat(modules.width) * scale
        let image = try draw(size: CGSize(width: side, height: side)) { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            context.interpolationQuality = .none
            UIImage(cgImage: modules).draw(in: CGRect(x: ((side - drawn) / 2).rounded(), y: ((side - drawn) / 2).rounded(),
                                                    width: drawn, height: drawn))
        }
        let output = Temp.url(ext: "png")
        try encode(image, format: "png", quality: 1).write(to: output)
        return .file(output, type: .image)
    }

    // MARK: Combining

    private static func load(_ values: [PipeValue]) throws -> [UIImage] {
        try values.map { value -> UIImage in
            guard let url = value.url, let image = UIImage(contentsOfFile: url.path) else {
                throw PipelineError.failed("\(value.displayName) couldn't be read.")
            }
            return image
        }
    }

    private static func pixels(_ image: UIImage) -> CGSize {
        CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    }

    /// Layers every image on one canvas, keeping transparency. The first image is on top.
    static func stack(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        let images = try load(values)
        guard let first = images.first, let last = images.last else {
            throw PipelineError.failed("Stack needs at least one image.")
        }
        let canvas: CGSize = switch step["resize"] {
        case "first": pixels(first)
        case "last": pixels(last)
        default: images.map(pixels).reduce(.zero) { CGSize(width: max($0.width, $1.width), height: max($0.height, $1.height)) }
        }
        let blend: CGBlendMode = ["add": .plusLighter, "multiply": .multiply, "screen": .screen][step["blend"]] ?? .normal
        let image = try draw(size: canvas) { _ in
            for (index, layer) in images.reversed().enumerated() {
                layer.draw(in: CGRect(origin: .zero, size: pixels(layer)), blendMode: index == 0 ? .normal : blend, alpha: 1)
            }
        }
        let output = Temp.url(ext: "png")
        try encode(image, format: "png", quality: 1).write(to: output)
        return .file(output, type: .image)
    }

    /// Places the images side by side, one under another, or in a grid.
    static func join(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        let images = try load(values)
        guard !images.isEmpty else { throw PipelineError.failed("Join needs at least one image.") }
        let sizes = images.map(pixels)
        let spacing = max(0, CGFloat(step.double("spacing") ?? 0)).rounded()
        var frames: [CGRect] = []
        var canvas = CGSize.zero

        switch step["layout"] {
        case "horizontal":
            // Everything is brought to the shortest image's height, so nothing is enlarged.
            let height = sizes.map(\.height).min() ?? 1
            var x: CGFloat = 0
            for size in sizes {
                let width = (size.width * height / size.height).rounded()
                frames.append(CGRect(x: x, y: 0, width: width, height: height))
                x += width + spacing
            }
            canvas = CGSize(width: x - spacing, height: height)
        case "grid":
            // Square cells, as many across as down; each image fills its cell.
            let columns = Int(Double(images.count).squareRoot().rounded(.up))
            let rows = Int((Double(images.count) / Double(columns)).rounded(.up))
            let cell = min(1080, sizes.map { min($0.width, $0.height) }.min() ?? 1).rounded()
            for index in images.indices {
                frames.append(CGRect(x: CGFloat(index % columns) * (cell + spacing), y: CGFloat(index / columns) * (cell + spacing),
                                     width: cell, height: cell))
            }
            canvas = CGSize(width: CGFloat(columns) * (cell + spacing) - spacing, height: CGFloat(rows) * (cell + spacing) - spacing)
        default:
            let width = sizes.map(\.width).min() ?? 1
            var y: CGFloat = 0
            for size in sizes {
                let height = (size.height * width / size.width).rounded()
                frames.append(CGRect(x: 0, y: y, width: width, height: height))
                y += height + spacing
            }
            canvas = CGSize(width: width, height: y - spacing)
        }
        guard canvas.width <= 16_384, canvas.height <= 32_768, canvas.width * canvas.height <= 120_000_000 else {
            throw PipelineError.failed("The joined image would be too large (\(Int(canvas.width))×\(Int(canvas.height))). Resize the images first.")
        }

        let background = step["background"]
        let grid = step["layout"] == "grid"
        let image = try draw(size: canvas) { context in
            if background != "transparent" {
                (background == "black" ? UIColor.black : UIColor.white).setFill()
                context.fill(CGRect(origin: .zero, size: canvas))
            }
            for (index, picture) in images.enumerated() {
                let frame = frames[index]
                guard grid else {
                    picture.draw(in: frame)
                    continue
                }
                // Fill the square cell, cropping the overflow.
                let size = sizes[index]
                let scale = max(frame.width / size.width, frame.height / size.height)
                let drawn = CGSize(width: size.width * scale, height: size.height * scale)
                context.saveGState()
                context.clip(to: frame)
                picture.draw(in: CGRect(x: frame.midX - drawn.width / 2, y: frame.midY - drawn.height / 2,
                                        width: drawn.width, height: drawn.height))
                context.restoreGState()
            }
        }
        let format = background == "transparent" ? "png" : "jpeg"
        let output = Temp.url(ext: format == "png" ? "png" : "jpg")
        try encode(image, format: format, quality: 0.9).write(to: output)
        return .file(output, type: .image)
    }

    /// Plays the images one after another as an animated GIF.
    static func makeGIF(_ step: Step, _ values: [PipeValue]) throws -> PipeValue {
        let images = try load(values)
        guard let first = images.first else { throw PipelineError.failed("A GIF needs at least one image.") }
        // Every frame is fitted into the first image's shape.
        let longest = CGFloat(step.int("size") ?? 480)
        let shape = pixels(first)
        let scale = min(1, longest / max(shape.width, shape.height))
        let canvas = CGSize(width: (shape.width * scale).rounded(), height: (shape.height * scale).rounded())
        let frames = try images.map { picture -> CGImage in
            try draw(size: canvas, opaque: true) { context in
                UIColor.white.setFill()
                context.fill(CGRect(origin: .zero, size: canvas))
                let size = pixels(picture)
                let fit = min(canvas.width / size.width, canvas.height / size.height)
                let drawn = CGSize(width: size.width * fit, height: size.height * fit)
                picture.draw(in: CGRect(x: (canvas.width - drawn.width) / 2, y: (canvas.height - drawn.height) / 2,
                                        width: drawn.width, height: drawn.height))
            }
        }
        let output = Temp.url(ext: "gif")
        try writeGIF(frames: frames, delay: max(0.02, step.double("delay") ?? 0.5), to: output)
        return .file(output, type: .image)
    }

    static func writeGIF(frames: [CGImage], delay: Double, to url: URL) throws {
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, frames.count, nil) else {
            throw PipelineError.failed("GIFs can't be written on this device.")
        }
        CGImageDestinationSetProperties(destination, [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0],
        ] as CFDictionary)
        let frameProperties = [
            kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay, kCGImagePropertyGIFUnclampedDelayTime: delay],
        ] as CFDictionary
        for frame in frames { CGImageDestinationAddImage(destination, frame, frameProperties) }
        guard CGImageDestinationFinalize(destination) else { throw PipelineError.failed("Writing the GIF failed.") }
    }

    // MARK: Drawing

    /// Bakes the EXIF orientation into the pixels.
    static func upright(_ image: UIImage, size: CGSize) throws -> CGImage {
        if image.imageOrientation == .up, let cgImage = image.cgImage { return cgImage }
        return try draw(size: size) { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }

    static func draw(size: CGSize, opaque: Bool = false, _ body: (CGContext) -> Void) throws -> CGImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = opaque
        format.preferredRange = .standard
        let rendered = UIGraphicsImageRenderer(size: size, format: format).image { body($0.cgContext) }
        guard let cgImage = rendered.cgImage else { throw PipelineError.failed("Drawing the image failed.") }
        return cgImage
    }

    private static let context = CIContext()

    private static func render(_ image: CIImage, from rect: CGRect) throws -> CGImage {
        guard let output = context.createCGImage(image, from: rect) else {
            throw PipelineError.failed("Processing the image failed.")
        }
        return output
    }
}
