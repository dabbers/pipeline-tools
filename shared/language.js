import { extract } from './documents.js';
import { tool, number, string, choice } from './components.js';

const text = data => ({type:'text', data});
const content = async input => input.type === 'pdf' ? extract(input.data,true) : String(input.data);
const words = s => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
const stop = new Set(words('the and from for this that with what how when why who are was were you your have has but can about will into which did not'));
async function rank(input, question, count) {
  const lines = (await content(input)).replace(/([.!?])\s+/g,'$1\n').split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
  const weights = new Map();
  for (const word of words(question || lines.join(' '))) {
    if (!stop.has(word)) weights.set(word, (weights.get(word) || 0) + 1);
  }
  const sorted = lines.map((line,i) => {
    const terms = new Set(words(line));
    let score = 0;
    for (const term of terms) score += weights.get(term) || 0;
    return {line,i,score:score/Math.sqrt(terms.size || 1)};
  }).sort((a,b)=>b.score-a.score).slice(0,count);
  if (question && !sorted[0]?.score) return text('No matching passage.');
  return text(sorted.filter(r=>!question || r.score).sort((a,b)=>a.i-b.i).map(r=>r.line).join('\n'));
}

export const language = [
  tool('text/summarize','Extract important sentences from text or a PDF', (input,p)=>rank(input,null,p.sentences),
    [number('sentences',3,1,30)],['text','pdf'],'text'),
  tool('text/ask','Find source passages matching a question in text or a PDF', (input,p)=>rank(input,p.question,3),
    [string('question')],['text','pdf'],'text'),
  tool('text/case','Convert words to common naming styles',({data},p)=>{
    const parts = data.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const cap = s=>s.charAt(0).toUpperCase()+s.slice(1);
    switch(p.style) {
      case 'snake':return text(parts.join('_'));
      case 'kebab':return text(parts.join('-'));
      case 'camel':return text(parts.map((s,i)=>i?cap(s):s).join(''));
      case 'pascal':return text(parts.map(cap).join(''));
      default:return text(parts.map(cap).join(' '));
    }
  },[choice('style','title','snake','kebab','camel','pascal')]),
  tool('developer/lorem','Generate placeholder paragraphs',(_,p)=>text(Array.from({length:p.paragraphs},
    ()=>'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.').join('\n\n')),
    [number('paragraphs',2,1,100)])
];
