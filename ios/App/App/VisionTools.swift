import Foundation
import Vision
import CoreImage

enum VisionTools {
    static func process(_ action: String, data: Data) throws -> Data {
        func failure(_ message: String) -> NSError {
            NSError(domain: "PipelineVision", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
        }
        guard let image = CIImage(data: data, options: [.applyOrientationProperty: true]),
              image.extent.width * image.extent.height <= 32_000_000 else {
            throw failure("Expected a readable image up to 32 megapixels")
        }
        let handler = VNImageRequestHandler(ciImage: image)
        let output: CIImage
        switch action {
        case "ocr":
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            if #available(iOS 16, macOS 13, *) { request.automaticallyDetectsLanguage = true }
            try handler.perform([request])
            let lines = request.results?.compactMap { $0.topCandidates(1).first?.string } ?? []
            return Data(lines.joined(separator: "\n").utf8)
        case "scan-page", "scan-gray":
            output = try AppleImage.scan(image, grayscale: action == "scan-gray")
        case "blur-faces", "pixelate-faces", "block-faces":
            let request = VNDetectFaceRectanglesRequest()
            try handler.perform([request])
            guard let faces = request.results, !faces.isEmpty else {
                throw failure("No faces detected. Check the image manually.")
            }
            let boxes = faces.map { face in
                VNImageRectForNormalizedRect(face.boundingBox, Int(image.extent.width), Int(image.extent.height))
                    .offsetBy(dx: image.extent.minX, dy: image.extent.minY)
            }
            output = AppleImage.mask(image, faces: boxes, style: String(action.prefix { $0 != "-" }))
        case "remove-background", "background-black", "background-white":
            guard #available(iOS 17, macOS 14, *) else { throw failure("Requires iOS 17 or macOS 14") }
            let request = VNGenerateForegroundInstanceMaskRequest()
            try handler.perform([request])
            guard let mask = request.results?.first, !mask.allInstances.isEmpty else {
                throw failure("No foreground detected")
            }
            let subject = CIImage(cvPixelBuffer: try mask.generateMaskedImage(ofInstances: mask.allInstances,
                from: handler, croppedToInstancesExtent: false))
            if action == "remove-background" { output = subject }
            else {
                let background = CIImage(color: action == "background-black" ? .black : .white)
                output = subject.composited(over: background.cropped(to: subject.extent))
            }
        default:
            throw failure("Unknown image action")
        }
        guard let png = CIContext().pngRepresentation(of: output, format: .RGBA8,
                colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else { throw failure("Cannot encode image") }
        return png
    }
}
