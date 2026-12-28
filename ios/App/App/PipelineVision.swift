import Capacitor
import VisionKit
import UIKit

class PipelineController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PipelineVision())
    }
}

@objc(PipelineVision)
class PipelineVision: CAPPlugin, CAPBridgedPlugin, VNDocumentCameraViewControllerDelegate {
    let identifier = "PipelineVision"
    let jsName = "PipelineVision"
    let pluginMethods = ["process", "scan", "support"].compactMap { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
    private var pending: CAPPluginCall?

    @objc func support(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["scanner": VNDocumentCameraViewController.isSupported])
        }
    }

    @objc func process(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            guard let action = call.getString("action"), let encoded = call.getString("image"),
                  let data = Data(base64Encoded: encoded) else { call.reject("Invalid image"); return }
            do {
                let result = try VisionTools.process(action, data: data)
                call.resolve(["data": result.base64EncodedString()])
            } catch { call.reject(error.localizedDescription) }
        }
    }

    @objc func scan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil, VNDocumentCameraViewController.isSupported,
                  let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("Document camera unavailable")
                return
            }
            self.pending = call
            let camera = VNDocumentCameraViewController()
            camera.delegate = self
            camera.isModalInPresentation = true
            host.present(camera, animated: true)
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true)
        pending?.resolve(["pages": [] as [String]])
        pending = nil
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        controller.dismiss(animated: true)
        pending?.reject(error.localizedDescription)
        pending = nil
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        controller.dismiss(animated: true)
        defer { pending = nil }
        var pages = [String]()
        var total = 0
        for index in 0..<scan.pageCount {
            guard let data = autoreleasepool(invoking: { scan.imageOfPage(at: index).jpegData(compressionQuality: 0.9) })
                else { pending?.reject("Unable to encode scanned page"); return }
            total += data.count
            guard data.count <= 10 * 1024 * 1024 else { pending?.reject("Page exceeds 10 MiB"); return }
            guard total <= 32 * 1024 * 1024 else { pending?.reject("Scan fewer pages at once (32 MiB limit)"); return }
            pages.append(data.base64EncodedString())
        }
        pending?.resolve(["pages": pages])
    }
}
