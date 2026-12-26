import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';

const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
const cross = platform !== process.platform || arch !== process.arch;

console.log(await packager({
  dir: '.', out: 'dist', name: 'Pipeline Tools', executableName: 'pipeline-tools',
  appBundleId: 'app.pipelinetools.desktop', electronVersion: '41.0.2',
  extendInfo: {
    NSMicrophoneUsageDescription:'Record a clip when you select Record audio.',
    NSCameraUsageDescription:'Capture a document when you choose Scan to PDF.'
  },
  platform, arch, overwrite: true, asar: false,
  ignore: [/^\/(ios|data|uploads|temp|dist|www|test|scripts|\.github|public\/temp)(\/|$)/,
    ...(cross ? [/^\/node_modules(\/|$)/] : [])],
  prune: !cross,
  // Sharp ships platform-specific binaries as optional dependencies.
  afterCopy: cross ? [async ({ buildPath: dir }) => {
    copyFileSync('package-lock.json', join(dir, 'package-lock.json'));
    execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts',
      '--os=' + platform, '--cpu=' + arch, '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
  }] : []
}));
