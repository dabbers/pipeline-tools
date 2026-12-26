import { workerData, parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { protect } from '../../shared/password.js';

const wasm = await readFile(new URL(import.meta.resolve('@jspawn/qpdf-wasm/qpdf.wasm')));
parentPort.postMessage(await protect(wasm, ...workerData));
