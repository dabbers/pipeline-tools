import { tool } from './components.js';

export function visionTools(processImage) {
  return [
    ['ocr','Extract text with Apple Vision'],
    ['blur-faces','Blur faces detected by Apple Vision. Review the result before sharing.'],
    ['remove-background','Keep foreground subjects with Apple Vision (iOS 17 or macOS 14 and newer)']
  ].map(([action,label])=>tool('image/'+(action==='ocr'?'vision-ocr':action),label,async input=>{
    const data = await processImage(action,input.data);
    return action==='ocr' ? {type:'text',data:new TextDecoder().decode(data)} :
      {type:'image',mimeType:'image/png',data};
  },[],'image',action==='ocr'?'text':'image'));
}
