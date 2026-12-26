import createModule from '@jspawn/qpdf-wasm/qpdf.js';

// Execute entirely in the module's in-memory filesystem. Never put credentials
// on an OS command line. Unlock requires the existing document password.
export async function protect(bytes, data, password, decrypt) {
  if (!password || password.includes('\0') || password.startsWith('--')) throw Error('Invalid password');
  const compiled = await WebAssembly.compile(bytes);
  const qpdf = await createModule({
    print() {}, printErr() {},
    instantiateWasm(imports, ready) {
      const instance = new WebAssembly.Instance(compiled, imports);
      ready(instance);
      return instance.exports;
    }
  });
  qpdf.FS.writeFile('input.pdf', data);
  const args = decrypt ? ['--password=' + password, '--decrypt'] :
    ['--encrypt', password, password, '256', '--'];
  const status = qpdf.callMain([...args, 'input.pdf', 'output.pdf']);
  if (status !== 0) throw Error('PDF operation failed. Check the file and password.');
  return qpdf.FS.readFile('output.pdf');
}
