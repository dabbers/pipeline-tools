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
        case "blur-faces":
            let request = VNDetectFaceRectanglesRequest()
            try handler.perform([request])
            guard let faces = request.results, !faces.isEmpty else {
                throw failure("No faces detected. Check the image manually.")
            }
            var result = image
            for face in faces {
                let box = VNImageRectForNormalizedRect(face.boundingBox, Int(image.extent.width), Int(image.extent.height))
                let region = box.insetBy(dx: -box.width * 0.18, dy: -box.height * 0.25).intersection(image.extent)
                let blurred = image.clampedToExtent().applyingGaussianBlur(sigma: max(12, box.width / 7))
                result = blurred.cropped(to: region).composited(over: result)
            }
            output = result
        case "remove-background":
            guard #available(iOS 17, macOS 14, *) else { throw failure("Requires iOS 17 or macOS 14") }
            let request = VNGenerateForegroundInstanceMaskRequest()
            try handler.perform([request])
            guard let mask = request.results?.first, !mask.allInstances.isEmpty else {
                throw failure("No foreground detected")
            }
            output = CIImage(cvPixelBuffer: try mask.generateMaskedImage(ofInstances: mask.allInstances,
                from: handler, croppedToInstancesExtent: false))
        default:
            throw failure("Unknown image action")
        }
        guard let png = CIContext().pngRepresentation(of: output, format: .RGBA8,
                colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else { throw failure("Cannot encode image") }
        return png
    }
}

#if os(macOS)
@main
struct VisionCommand {
    static func main() {
        do {
            let result = try VisionTools.process(CommandLine.arguments[1], data: Data(contentsOf: URL(fileURLWithPath: "source0")))
            try result.write(to: URL(fileURLWithPath: "result"))
        } catch {
            FileHandle.standardError.write(Data(error.localizedDescription.utf8))
            exit(1)
        }
    }
}
#endif
