import { tmpdir } from 'node:os';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';

const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
const cross = platform !== process.platform || arch !== process.arch;

if (!cross && platform === 'darwin') await import('./apple.js');
// Electron Packager cleans up its entire temporary subtree when it exits.
// Parallel platform builds must never share that subtree.
const scratch = mkdtempSync(join(tmpdir(), 'pipeline-package-'));
try {
  console.log(await packager({
    tmpdir: scratch,
    dir: '.', out: 'dist', name: 'Pipeline Tools', executableName: 'pipeline-tools',
    appBundleId: 'app.pipelinetools.desktop', electronVersion: '41.0.2',
    extendInfo: {
      NSMicrophoneUsageDescription:'Record sound when you choose to record video or audio.',
      NSCameraUsageDescription:'Use the camera to record video or scan documents.'
    },
    platform, arch, overwrite: true, asar: false,
    ignore: [/^\/(native-ios|ios|data|uploads|temp|dist|www|test|scripts|\.github|public\/temp)(\/|$)/,
      ...(cross ? [/^\/apps\/bin\//,/^\/node_modules(\/|$)/] : [])],
    prune: !cross,
    // Sharp ships platform-specific binaries as optional dependencies.
    afterCopy: cross ? [async ({ buildPath: dir }) => {
      copyFileSync('package-lock.json', join(dir, 'package-lock.json'));
      execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts',
        '--os=' + platform, '--cpu=' + arch, '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    }] : []
  }));
} finally {
  rmSync(scratch, { recursive:true, force:true });
}
