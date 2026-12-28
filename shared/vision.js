import { tool, choice } from './components.js';

export function visionTools(processImage) {
  const picture=(id,label,field,action)=>tool('image/'+id,label,async (input,p)=>({
    type:'image',mimeType:'image/png',data:await processImage(action(p),input.data)
  }),[field],'image');
  return [
    tool('image/vision-ocr','Extract text with Apple Vision',async input=>({
      type:'text',data:new TextDecoder().decode(await processImage('ocr',input.data))
    }),[],'image','text'),
    picture('scan-page','Find the largest page in a photo and correct perspective',
      choice('mode','color','grayscale'),p=>p.mode==='color'?'scan-page':'scan-gray'),
    picture('blur-faces','Cover faces detected by Apple Vision. Review the result before sharing.',
      choice('style','blur','pixelate','block'),p=>p.style+'-faces'),
    picture('remove-background','Keep foreground subjects with Apple Vision (iOS 17 or macOS 14 and newer)',
      choice('background','transparent','white','black'),p=>p.background==='transparent'?'remove-background':'background-'+p.background)
  ];
}
