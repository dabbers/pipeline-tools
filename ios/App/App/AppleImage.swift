import CoreImage
import Vision

/// All geometry uses bottom-left Core Image coordinates after applying orientation.
enum AppleImage {
    static func scan(_ input: CIImage, grayscale: Bool) throws -> CIImage {
        let bounds = input.extent
        let request = VNDetectRectanglesRequest()
        request.minimumSize = 0.25
        request.minimumAspectRatio = 0.25
        request.minimumConfidence = 0.6
        request.maximumObservations = 8
        request.quadratureTolerance = 28
        try VNImageRequestHandler(ciImage: input).perform([request])
        let page = request.results?.max {
            $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height
        }
        func vector(_ p: CGPoint) -> CIVector {
            CIVector(x: bounds.minX + bounds.width * p.x, y: bounds.minY + bounds.height * p.y)
        }
        func failure() -> NSError {
            NSError(domain: "PipelineScan", code: 1, userInfo: [NSLocalizedDescriptionKey:
                "Could not isolate a page. Include all four corners against a contrasting background."])
        }
        guard let page else { throw failure() }
        let output = input.applyingFilter("CIPerspectiveCorrection", parameters: [
            "inputTopLeft": vector(page.topLeft), "inputTopRight": vector(page.topRight),
            "inputBottomLeft": vector(page.bottomLeft), "inputBottomRight": vector(page.bottomRight)
        ])
        guard output.extent.width > 1, output.extent.height > 1,
              output.extent.width * output.extent.height <= 32_000_000 else { throw failure() }
        return output.applyingFilter("CIColorControls", parameters: [
            kCIInputSaturationKey: grayscale ? 0 : 1, kCIInputContrastKey: grayscale ? 1.35 : 1.06
        ])
    }

    static func mask(_ input: CIImage, faces: [CGRect], style: String) -> CIImage {
        var output = input
        for face in faces {
            let rect = face.insetBy(dx: -face.width * 0.18, dy: -face.height * 0.25).integral.intersection(input.extent)
            let cover: CIImage = switch style {
            case "block": CIImage(color: .black)
            case "pixelate": input.clampedToExtent().applyingFilter("CIPixellate", parameters: [
                kCIInputScaleKey: max(10, face.width / 6), kCIInputCenterKey: CIVector(x: rect.midX, y: rect.midY)
            ])
            default: input.clampedToExtent().applyingGaussianBlur(sigma: max(12, face.width / 7))
            }
            output = cover.cropped(to: rect).composited(over: output)
        }
        return output
    }
}
