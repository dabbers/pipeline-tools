// Local-only WebAssembly in a fresh, nonpersistent WebKit context. Arguments
// arrive through structured values, never through a URL or generated source.
import wasm from '@jspawn/qpdf-wasm/qpdf.wasm';
import { protect } from '../shared/password.js';
import { encodeToBase64,decodeFromBase64 } from 'pdf-lib/es/utils/base64.js';

globalThis.processPDF = async (input, passphrase, decrypt) =>
  encodeToBase64(await protect(wasm,decodeFromBase64(input),passphrase,decrypt));
