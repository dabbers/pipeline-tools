import CoreImage
import Foundation

// Exercise the same pixel transforms with known boxes, independently of face detection.
@main
struct MaskCheck {
    static func main() {
        let context = CIContext()
        let bounds = CGRect(x: 0, y: 0, width: 128, height: 128)
        let source = CIFilter(name: "CICheckerboardGenerator", parameters: [
            "inputColor0": CIColor.white, "inputColor1": CIColor.red,
            "inputWidth": 4, "inputSharpness": 1
        ])!.outputImage!.cropped(to: bounds)
        let region = CGRect(x: 30, y: 36, width: 60, height: 52)
        func pixels(_ image: CIImage) -> [UInt8] {
            var bytes = [UInt8](repeating: 0, count: 128*128*4)
            context.render(image, toBitmap: &bytes, rowBytes: 512, bounds: bounds,
                           format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
            return bytes
        }
        let original = pixels(source)
        var previous = Set<Data>()
        for style in ["blur", "block", "pixelate"] {
            let output = pixels(AppleImage.mask(source, faces: [region], style: style))
            precondition(output != original && previous.insert(Data(output)).inserted)
            precondition(original.prefix(512) == output.prefix(512))
            if style == "block" {
                for y in 36..<88 {
                    for x in 30..<90 {
                        let offset = (128*y+x)*4
                        precondition(Array(output[offset..<(offset+4)]) == [0,0,0,255])
                    }
                }
            }
            print("PASS", style)
        }
    }
}
