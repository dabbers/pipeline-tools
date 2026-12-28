import CoreImage
import CoreML
import Vision

/// Image understanding done on the device with the Vision framework.
enum VisionTools {
    static func text(in image: CGImage, fast: Bool = false) throws -> String {
        try lines(in: image, fast: fast).map(\.text).joined(separator: "\n")
    }

    static func lines(in image: CGImage, fast: Bool = false) throws -> [(text: String, bounds: CGRect)] {
        let request = VNRecognizeTextRequest()
        prepare(request)
        request.recognitionLevel = fast ? .fast : .accurate
        request.usesLanguageCorrection = true
        request.automaticallyDetectsLanguage = true
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { result in
            guard let text = result.topCandidates(1).first?.string else { return nil }
            return (text, result.boundingBox)
        }
    }

    /// The Simulator has no neural engine or GPU for Vision, so its requests are kept on the CPU there.
    private static func prepare(_ request: VNRequest) {
        #if targetEnvironment(simulator)
        if #available(iOS 17.0, *), let cpu = MLComputeDevice.allComputeDevices.first(where: {
            if case .cpu = $0 { true } else { false }
        }) {
            for (stage, devices) in (try? request.supportedComputeStageDevices) ?? [:] {
                let allowed = devices.contains { if case .cpu = $0 { true } else { false } }
                if allowed { request.setComputeDevice(cpu, for: stage) }
            }
        }
        #endif
    }

    private static let detectorContext = CIContext()

    /// The contents of every QR code and barcode.
    static func codes(in image: CGImage) throws -> [String] {
        let request = VNDetectBarcodesRequest()
        prepare(request)
        if (try? VNImageRequestHandler(cgImage: image).perform([request])) != nil {
            let found = (request.results ?? []).compactMap(\.payloadStringValue)
            if !found.isEmpty { return found }
        }
        // The older detector only knows QR codes, but works where Vision can't run.
        let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: detectorContext, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
        return (detector?.features(in: CIImage(cgImage: image)) ?? []).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    }

    /// Face rectangles in pixels, measured from the top left.
    static func faces(in image: CGImage) throws -> [CGRect] {
        let (width, height) = (CGFloat(image.width), CGFloat(image.height))
        let request = VNDetectFaceRectanglesRequest()
        prepare(request)
        if (try? VNImageRequestHandler(cgImage: image).perform([request])) != nil {
            return (request.results ?? []).map { face in
                let box = face.boundingBox // normalized, from the bottom left
                return CGRect(x: box.minX * width, y: (1 - box.maxY) * height, width: box.width * width, height: box.height * height)
            }
        }
        // The older detector works where Vision can't run.
        let detector = CIDetector(ofType: CIDetectorTypeFace, context: detectorContext, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
        return (detector?.features(in: CIImage(cgImage: image)) ?? []).map { face in
            CGRect(x: face.bounds.minX, y: height - face.bounds.maxY, width: face.bounds.width, height: face.bounds.height)
        }
    }

    /// The image with everything but its subjects made transparent.
    static func subject(of image: CGImage, crop: Bool) throws -> CGImage {
        let request = VNGenerateForegroundInstanceMaskRequest()
        prepare(request)
        let handler = VNImageRequestHandler(cgImage: image)
        do {
            try handler.perform([request])
        } catch {
            throw PipelineError.failed("Subject detection isn't available here: \(error.localizedDescription)")
        }
        guard let result = request.results?.first, !result.allInstances.isEmpty else {
            throw PipelineError.failed("No clear subject was found in this image.")
        }
        let buffer = try result.generateMaskedImage(ofInstances: result.allInstances, from: handler,
                                                    croppedToInstancesExtent: crop)
        let masked = CIImage(cvPixelBuffer: buffer)
        guard let output = CIContext().createCGImage(masked, from: masked.extent) else {
            throw PipelineError.failed("Cutting out the subject failed.")
        }
        return output
    }
}
