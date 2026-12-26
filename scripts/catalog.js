import { reference } from '../shared/reference.js';
import { tools } from '../bin/local.js';

// Report runtime availability separately from the hand-reviewed behavior notes.
const available = new Set(tools.map(t => t.id));
const report = reference.map(({platform,category,name,ids}) => {
  const gesture = ids.some(id=>id.startsWith('@'));
  const missing = ids.filter(id=>!id.startsWith('@') && !available.has(id));
  return {platform,category,name,ids,agent:gesture?'interactive':missing.length?'unavailable':'callable',missing};
});
console.log(JSON.stringify(report,null,2));
