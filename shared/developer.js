import { diffLines } from 'diff';
import { version, v4, v7 } from 'uuid';
import { Buffer } from 'buffer';
import Papa from 'papaparse';
import { tool, number, choice, string } from './components.js';

const text = data => ({ type:'text',data });
const json = value => text(JSON.stringify(value,null,2));
function coordinates(input) {
  const points = input.data.trim().split(/\r?\n/).map(line=>{
    const pair = line.trim().split(/[,\s]+/).map(Number);
    if (pair.length!==2 || pair.some(n=>!Number.isFinite(n)) || Math.abs(pair[0])>90 || Math.abs(pair[1])>180) {
      throw Error('Use latitude, longitude on each line');
    }
    return pair;
  });
  const radians = degrees => degrees * Math.PI / 180;
  let km=0;
  return json(points.map(([lat,lon],i)=>{
    if (i) {
      const [prevLat,prevLon] = points[i-1];
      const a = Math.sin(radians(lat-prevLat)/2)**2 + Math.cos(radians(lat))*Math.cos(radians(prevLat))*Math.sin(radians(lon-prevLon)/2)**2;
      km+=12742*Math.asin(Math.min(1,Math.sqrt(a)));
    }
    const dms = (v,signs)=>{
      const s = Math.round(Math.abs(v)*3600);
      return Math.floor(s/3600)+'° '+Math.floor(s/60)%60+'′ '+s%60+'″ '+signs[Number(v<0)];
    };
    return {latitude:lat,longitude:lon,dms:dms(lat,'NS')+' '+dms(lon,'EW'),totalKm:Number(km.toFixed(3))};
  }));
}

const transform = (id, description, fn, params) => tool(id, description,
  ({data}, options) => text(fn(String(data),options)), params);
const pretty = value => JSON.stringify(value, null, 2);

export const developer = [
  tool('developer/lorem','Generate placeholder paragraphs',(_,p)=>text(Array.from({length:p.paragraphs},
    ()=>'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.').join('\n\n')),
    [number('paragraphs',2,1,100)]),
  transform('developer/csv-json', 'Convert CSV with headers to JSON', s => {
    const result = Papa.parse(s, { header: true, skipEmptyLines: true });
    if (result.errors.some(e => e.code !== 'UndetectableDelimiter')) throw Error(result.errors[0].message);
    return pretty(result.data);
  }),
  transform('developer/json-csv', 'Convert a JSON array to CSV', s => Papa.unparse(JSON.parse(s), { escapeFormulae: true })),
  transform('developer/password', 'Generate a random password (input ignored)', (_, { length }) =>
    Array.from(crypto.getRandomValues(new Uint8Array(length)), n =>
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[n % 64]).join(''), [number('length', 24, 8, 256)]),
  transform('developer/unicode', 'Inspect Unicode code points', s =>
    Array.from(s, c => c + ' U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join('\n')),
  transform('developer/diff', 'Compare lines with another text', (s, p) => pretty(diffLines(s, p.other)), [string('other')]),
  transform('developer/regex', 'List matches for a regular expression', (s, p) =>
    pretty(Array.from(s.matchAll(new RegExp(p.pattern, 'gu')), m => ({ index: m.index, match: m[0], groups:m.slice(1), named:m.groups }))), [string('pattern')]),
  transform('developer/jwt-decode', 'Read JWT header and claims without verifying authenticity', s => {
    const parts = s.trim().split('.');
    if (parts.length !== 3) throw Error('Expected a JWT');
    const decode = part => JSON.parse(new TextDecoder().decode(Uint8Array.from(
      atob(part.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))));
    return pretty({ header: decode(parts[0]), claims: decode(parts[1]), verified: false });
  }),
  tool('developer/coordinates','Convert latitude, longitude pairs and measure route distance in kilometres',coordinates),
  tool('developer/uuid','Generate random v4 or time-ordered v7 UUIDs',(_,p)=>
    text(Array.from({length:p.count},()=>p.version==='v4'?v4():v7()).join('\n')),
    [choice('version','v4','v7'),number('count',1,1,10000)]),
  tool('developer/inspect-uuid','Read UUID version and v7 creation time',({data})=>{
    const id=data.trim();
    const v=version(id);
    return json({version:v,created:v===7?new Date(parseInt(id.replaceAll('-','').slice(0,12),16)).toISOString():undefined});
  }),
  tool('developer/jwt-verify','Check a JWT signature with a supplied HMAC key and expected algorithm. Does not authorize access.',
    async ({data},p)=>{
      const parts=data.trim().split('.');
      if (parts.length!==3) throw Error('Expected three JWT segments');
      const [header,claims]=parts.slice(0,2).map(s=>JSON.parse(Buffer.from(s,'base64url').toString()));
      if (header.alg!==p.algorithm) throw Error('JWT algorithm differs from selected algorithm');
      const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(p.secret),
        {name:'HMAC',hash:'SHA-'+p.algorithm.slice(2)},false,['verify']);
      const verified=await crypto.subtle.verify('HMAC',key,Buffer.from(parts[2],'base64url'),new TextEncoder().encode(parts.slice(0,2).join('.')));
      return json({verified,expired:claims.exp===undefined?null:claims.exp<=Date.now()/1000});
    },[choice('algorithm','HS256','HS384','HS512'),{...string('secret'),secret:true}]),
  tool('developer/hex','Encode or decode UTF-8 text as hexadecimal',({data},p)=>{
    if (p.operation==='encode') return text(Buffer.from(data).toString('hex'));
    const hex=data.replace(/\s/g,'');
    if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw Error('Expected pairs of hex digits');
    return text(Buffer.from(hex,'hex').toString('utf8'));
  },[choice('operation','encode','decode')]),
  tool('developer/csv-table','Convert CSV to a Markdown table',({data})=>{
    const rows=Papa.parse(data,{skipEmptyLines:true}).data;
    if (!rows.length) throw Error('Empty table');
    rows.splice(1,0,rows[0].map(()=>'---'));
    return text(rows.map(row=>'| '+row.map(s=>s.replaceAll('|','\\|').replaceAll('\n','<br>')).join(' | ')+' |').join('\n'));
  })
];

export function wifi(generator) {
  return tool('developer/wifi-qr','Build a guest Wi-Fi QR from a network name and supplied password',(_,p)=>{
    const escape = s=>s.replace(/[\\;,:"]/g,'\\$&');
    return generator('WIFI:T:WPA;S:'+escape(p.network)+';P:'+escape(p.password)+';;');
  },[string('network'),{...string('password'),secret:true}],'text','image');
}
