import { createHash } from 'node:crypto';
import sharp from 'sharp';
import QRCode from 'qrcode';
import JSZip from 'jszip';
import { tool, number, string, choice } from '../../shared/components.js';
import { portable } from '../../shared/portable.js';
import { mediaTools, optional, installed } from './media.js';

const fileTypes = ['text', 'image', 'pdf', 'video', 'audio', 'binary'];
const hash = (file, algorithm = 'sha256') => createHash(algorithm).update(file.data).digest('hex');
const png = async data => ({ type: 'image', mimeType: 'image/png', data: await data });

export const extensions = [
  ...portable, ...optional, ...(installed('ffmpeg') ? mediaTools : []),
  tool('developer/qr', 'Generate a QR code as PNG', input => png(QRCode.toBuffer(String(input.data))), [], 'text', 'image'),
  tool('files/hash', 'Compute file checksum', (input, p) => ({ type: 'text', data: hash(input, p.algorithm) }),
    [choice('algorithm','sha256','sha512','md5')], fileTypes, 'text'),
  tool('files/duplicates', 'List identical files by selection number', ({ files }) => {
    const groups = new Map();
    files.forEach((file, i) => {
      const key = hash(file);
      groups.set(key, [...(groups.get(key) ?? []), i + 1]);
    });
    return { type: 'text', data: JSON.stringify([...groups.values()].filter(group => group.length > 1)) };
  }, [], fileTypes, 'text', true),
  tool('files/rename', 'Number files under a new prefix and export a ZIP', async ({ files }, { prefix }) => {
    if (!/^[\w -]+$/.test(prefix)) throw Error('Use letters, digits, spaces, underscores or hyphens');
    const zip = new JSZip();
    files.forEach((file, i) => zip.file(prefix + '-' + (i + 1) + (file.name?.match(/\.[a-z0-9]+$/i)?.[0] ?? ''), file.data));
    return { type: 'binary', mimeType: 'application/zip', data: await zip.generateAsync({ type: 'nodebuffer' }) };
  }, [string('prefix')], fileTypes, 'binary', true),
  tool('image/remove-metadata', 'Apply orientation and strip metadata', input => png(sharp(input.data).rotate().png().toBuffer()), [], 'image'),
  tool('image/blur', 'Apply Gaussian blur', (input, p) => png(sharp(input.data).blur(p.sigma).png().toBuffer()), [number('sigma', 5, .3, 100)], 'image'),
  tool('image/watermark', 'Add a text watermark at bottom right', (input, p) => {
    const text = p.text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    return png(sharp(input.data).composite([{ input: { text: { text, font: 'sans 24', rgba: true } }, gravity: 'southeast' }]).png().toBuffer());
  }, [string('text')], 'image')
];
