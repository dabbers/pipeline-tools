import Capacitor
import VisionKit
import UIKit

class PipelineController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PipelineVision())
    }

    #if DEBUG && targetEnvironment(simulator)
    private var tested = false
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !tested, UserDefaults.standard.bool(forKey: "testLocalEngine"), let webView else { return }
        tested = true
        Task { @MainActor in
            let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("webkit-check.json")
            let report: String
            do {
                for _ in 0..<150 {
                    if webView.url?.scheme == "capacitor" && !webView.isLoading { break }
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                let value = try await webView.callAsyncJavaScript(Self.check, arguments: [:], in: nil, contentWorld: .page)
                report = value as? String ?? "No result"
            } catch { report = String(describing: (error as NSError).userInfo) }
            try? report.write(to: file, atomically: true, encoding: .utf8)
        }
    }

    private static let check = #"""
    for (let i=0; i<200 && !window.localTools; i++) await new Promise(resolve=>setTimeout(resolve,50));
    const results={};
    async function check(key,input,steps) {
      try {
        const form=new FormData();
        form.set('options','{}');
        form.set('pipeline',JSON.stringify({steps:steps.map(([tool,params],i)=>({
          id:'s'+i,tool,params,input:{type:i?'previous':typeof input==='string'?'text':['image/gif','files/zip-encrypted'].includes(tool)?'multi-upload':'upload'}
        }))}));
        form.set(typeof input==='string'?'text':'file',input);
        const response=await window.localTools.execute(form);
        if (!response.success) throw Error(JSON.stringify(response.errors));
        const {type,data}=response.result;
        results[key]=type==='text'?data:data.slice(0,12);
        return data;
      } catch(error) {results[key]='Failed '+(error.message || String(error));}
    }
    await check('barcode','local-label',[['developer/barcode',{format:'Aztec'}],['image/read-barcode']]);
    await check('qr','local iOS',[['developer/qr'],['image/read-qr']]);
    const secret={password:'fixture-only'};
    await check('pdf','**Local** Δ',[['docs/markdown-pdf'],['pdf/add-password',secret],['pdf/remove-password',secret],['pdf/text']]);
    const asFile=(data,name,type)=>new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],name,{type});
    const zip=await check('zip',new File(['sample'],'note.txt',{type:'text/plain'}),[['files/zip-encrypted',secret]]);
    if (zip) await check('entry',asFile(zip,'test.zip','application/zip'),[['files/unzip',{entry:'note.txt',...secret}]]);

    const canvas=document.createElement('canvas');
    canvas.width=480; canvas.height=128;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,480,128);
    ctx.fillStyle='black';ctx.font='bold 80px Helvetica';ctx.fillText('HELLO',30,98);
    const image=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'text.png',{type:'image/png'});
    await check('color',image,[['image/redact',{x:0,y:0,width:15,height:15}],['image/color',{x:3,y:3}]]);
    await check('vision',image,[['image/vision-ocr']]);
    canvas.width=960;canvas.height=800;
    ctx.fillStyle='#143762';ctx.fillRect(0,0,960,800);
    ctx.beginPath();ctx.moveTo(214,78);ctx.lineTo(747,103);ctx.lineTo(819,728);ctx.lineTo(137,687);
    ctx.fillStyle='white';ctx.fill();
    ctx.fillStyle='black';ctx.font='bold 90px Helvetica';ctx.fillText('HELLO',280,274);
    const photo=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'page.png',{type:'image/png'});
    await check('scan',photo,[['image/scan-page',{mode:'grayscale'}],['image/vision-ocr']]);
    const gif=await check('gif',image,[['image/gif']]);
    if (gif) {
      const url=URL.createObjectURL(asFile(gif,'test.gif','image/gif'));
      const decoded=new Image();
      decoded.src=url;
      await decoded.decode();
      ctx.drawImage(decoded,0,0);
      results.size=[decoded.naturalWidth,decoded.naturalHeight];
      results.white=ctx.getImageData(2,2,1,1).data[0];
      URL.revokeObjectURL(url);
    }
    return JSON.stringify(results);
    """#
    #endif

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
