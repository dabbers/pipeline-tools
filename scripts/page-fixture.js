import assert from 'node:assert/strict';
import sharp from 'sharp';

export const pagePhoto=()=>sharp(Buffer.from(`<svg width="960" height="800" xmlns="http://www.w3.org/2000/svg">
  <rect width="960" height="800" fill="#143762"/>
  <polygon points="214,78 747,103 819,728 137,687" fill="#fff9e1"/>
  <text x="280" y="274" font-size="92" font-family="sans-serif" font-weight="bold" fill="#253051">HELLO</text>
  <rect x="250" y="356" width="420" height="45" fill="#df3525"/>
</svg>`)).png().toBuffer();

// Rectification can increase either dimension. Check the page aspect and all
// four inset corners for paper, then the dark title and grayscale stripe.
export async function assertPage(bytes) {
  const {info,data}=await sharp(bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.ok(info.width>500 && info.width<760 && info.height>info.width && info.height<1000,JSON.stringify(info));
  for (const f of [.05,.95]) for (const g of [.05,.95]) {
    const index=3*(Math.floor(info.width*f)+Math.floor(info.height*g)*info.width);
    assert.ok(data[index]>220 && data[index]===data[index+1] && data[index]===data[index+2]);
  }
  let gray=0,dark=0;
  for(let i=0;i<data.length;i+=3) {
    if (data[i]<40) dark++;
    if (data[i]>45 && data[i]<190 && data[i]===data[i+1] && data[i]===data[i+2]) gray++;
  }
  assert.ok(gray>5000 && dark>1000,JSON.stringify({gray,dark}));
}
