// Video processing tools using FFmpeg
import { spawn, spawnSync } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

import { tmpdir } from 'node:os';
import { inputFlags, installed } from './media.js';
export const hevc = installed('ffmpeg') && /\blibx265\b/.test(
  spawnSync('ffmpeg',['-hide_banner','-encoders'],{encoding:'utf8',timeout:5000}).stdout || '');
const encoder = codec => codec==='hevc' ? ['-c:v','libx265','-tag:v','hvc1'] : ['-c:v','libx264'];
const TEMP_DIR = tmpdir();

async function ensureTempDir() {
  try {
    await fs.mkdir(TEMP_DIR, { recursive: true });
  } catch (e) {}
}

function runFFmpeg(args, inputData) {
  return new Promise(async (resolve, reject) => {
    await ensureTempDir();
    const inputFile = path.join(TEMP_DIR, `input-${uuidv4()}.mp4`);
    const outputFile = path.join(TEMP_DIR, `output-${uuidv4()}.mp4`);
    
    try {
      await fs.writeFile(inputFile, inputData);
      
      const fullArgs = ['-y', ...inputFlags, '-i', inputFile, ...args, outputFile];
      
      const ffmpeg = spawn('ffmpeg', fullArgs);
      let stderr = '';
      
      ffmpeg.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      ffmpeg.on('close', async (code) => {
        try {
          if (code !== 0) {
            reject(new Error(`FFmpeg failed: ${stderr}`));
            return;
          }
          const result = await fs.readFile(outputFile);
          resolve(result);
        } finally {
          // Cleanup
          fs.unlink(inputFile).catch(() => {});
          fs.unlink(outputFile).catch(() => {});
        }
      });
      
      ffmpeg.on('error', (err) => {
        fs.unlink(inputFile).catch(() => {});
        reject(err);
      });
    } catch (err) {
      fs.unlink(inputFile).catch(() => {});
      reject(err);
    }
  });
}

function runFFprobe(args, inputData) {
  return new Promise(async (resolve, reject) => {
    await ensureTempDir();
    const inputFile = path.join(TEMP_DIR, `probe-${uuidv4()}.mp4`);
    
    try {
      await fs.writeFile(inputFile, inputData);
      
      const fullArgs = [...args, ...inputFlags, inputFile];
      const ffprobe = spawn('ffprobe', fullArgs);
      let stdout = '';
      let stderr = '';
      
      ffprobe.stdout.on('data', (data) => {
        stdout += data.toString();
      });
      
      ffprobe.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      ffprobe.on('close', async (code) => {
        await fs.unlink(inputFile).catch(() => {});
        if (code !== 0) {
          reject(new Error(`FFprobe failed: ${stderr}`));
          return;
        }
        resolve(stdout.trim());
      });
      
      ffprobe.on('error', async (err) => {
        await fs.unlink(inputFile).catch(() => {});
        reject(err);
      });
    } catch (err) {
      await fs.unlink(inputFile).catch(() => {});
      reject(err);
    }
  });
}

async function getVideoDuration(inputData) {
  const result = await runFFprobe(
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0'],
    inputData
  );
  return parseFloat(result);
}

export const videoTools = {
  'truncate-start': async (input, params) => {
    const seconds = params.seconds;
    if (seconds === undefined || seconds < 0) {
      throw new Error('seconds must be a non-negative number');
    }
    
    const result = await runFFmpeg(
      ['-ss', String(seconds), '-c', 'copy'],
      input.data
    );
    
    return {
      type: 'video',
      data: result,
      mimeType: 'video/mp4'
    };
  },

  'truncate-end': async (input, params) => {
    const seconds = params.seconds;
    if (seconds === undefined || seconds < 0) {
      throw new Error('seconds must be a non-negative number');
    }
    
    const duration = await getVideoDuration(input.data);
    const targetDuration = duration - seconds;
    
    if (targetDuration <= 0) {
      throw new Error('Cannot truncate more than video duration');
    }
    
    const result = await runFFmpeg(
      ['-t', String(targetDuration), '-c', 'copy'],
      input.data
    );
    
    return {
      type: 'video',
      data: result,
      mimeType: 'video/mp4'
    };
  },

  'compress': async (input, params) => {
    const quality = params.quality || 'medium';
    const crfMap = {
      'low': 35,
      'medium': 28,
      'high': 23
    };
    const crf = crfMap[quality] || 28;
    
    const result = await runFFmpeg(
      [...encoder(params.codec), '-crf', String(crf), '-c:a', 'aac'],
      input.data
    );
    
    return {
      type: 'video',
      data: result,
      mimeType: 'video/mp4',
      codec: params.codec || 'h264'
    };
  },

  'resize': async (input, params) => {
    let scale;
    
    if (params.preset) {
      const presetMap = {
        '480p': '-2:480',
        '720p': '-2:720',
        '1080p': '-2:1080'
      };
      scale = presetMap[params.preset];
    } else if (params.width && params.height) {
      if (params.maintainAspect !== false) {
        scale = `${params.width}:${params.height}:force_original_aspect_ratio=decrease`;
      } else {
        scale = `${params.width}:${params.height}`;
      }
    } else if (params.width) {
      scale = `${params.width}:-1`;
    } else if (params.height) {
      scale = `-1:${params.height}`;
    } else {
      throw new Error('Must specify width, height, or preset');
    }
    
    const result = await runFFmpeg(
      ['-vf', `scale=${scale}`, ...encoder(input.codec), '-c:a', 'copy'],
      input.data
    );
    
    return {
      type: 'video',
      data: result,
      mimeType: 'video/mp4'
    };
  },

  'extract-audio': async (input, params) => {
    const format = params.format || 'mp3';
    
    await ensureTempDir();
    const inputFile = path.join(TEMP_DIR, `input-${uuidv4()}.mp4`);
    const outputFile = path.join(TEMP_DIR, `output-${uuidv4()}.${format}`);
    
    await fs.writeFile(inputFile, input.data);
    
    const codecMap = {
      'mp3': ['libmp3lame'],
      'wav': ['pcm_s16le'],
      'aac': ['aac']
    };
    
    const mimeMap = {
      'mp3': 'audio/mpeg',
      'wav': 'audio/wav',
      'aac': 'audio/aac'
    };
    
    return new Promise((resolve, reject) => {
      const ffmpeg = spawn('ffmpeg', [
        '-y', ...inputFlags, '-i', inputFile,
        '-vn', '-acodec', codecMap[format][0],
        outputFile
      ]);
      
      ffmpeg.on('close', async (code) => {
        try {
          if (code !== 0) {
            reject(new Error('FFmpeg audio extraction failed'));
            return;
          }
          const result = await fs.readFile(outputFile);
          resolve({
            type: 'audio',
            data: result,
            mimeType: mimeMap[format]
          });
        } finally {
          fs.unlink(inputFile).catch(() => {});
          fs.unlink(outputFile).catch(() => {});
        }
      });
      
      ffmpeg.on('error', reject);
    });
  },

  'extract-video': async (input, params) => {
    const result = await runFFmpeg(
      ['-an', '-c:v', 'copy'],
      input.data
    );
    
    return {
      type: 'video',
      data: result,
      mimeType: 'video/mp4'
    };
  },

  'get-length': async (input, params) => {
    const format = params.format || 'seconds';
    const duration = await getVideoDuration(input.data);
    
    let result;
    switch (format) {
      case 'milliseconds':
        result = String(Math.round(duration * 1000));
        break;
      case 'formatted':
        const hours = Math.floor(duration / 3600);
        const minutes = Math.floor((duration % 3600) / 60);
        const seconds = duration % 60;
        result = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${seconds.toFixed(3).padStart(6, '0')}`;
        break;
      default:
        result = String(duration);
    }
    
    return { type: 'text', data: result };
  },

  'get-resolution': async (input, params) => {
    const format = params.format || 'csv';
    const result = await runFFprobe(
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0'],
      input.data
    );
    
    const [width, height] = result.split(',').map(s => parseInt(s.trim()));
    
    if (format === 'json') {
      return { type: 'text', data: JSON.stringify({ width, height }) };
    }
    return { type: 'text', data: `${width},${height}` };
  },

  'grab-frame': async (input, params) => {
    const ms = params.ms;
    if (ms === undefined || ms < 0) {
      throw new Error('ms must be a non-negative number');
    }
    
    // Convert milliseconds to seconds for ffmpeg
    const seconds = ms / 1000;
    
    await ensureTempDir();
    const inputFile = path.join(TEMP_DIR, `input-${uuidv4()}.mp4`);
    const outputFile = path.join(TEMP_DIR, `frame-${uuidv4()}.png`);
    
    await fs.writeFile(inputFile, input.data);
    
    return new Promise((resolve, reject) => {
      const ffmpeg = spawn('ffmpeg', [
        '-y',
        '-ss', String(seconds),
        ...inputFlags, '-i', inputFile,
        '-frames:v', '1',
        '-q:v', '2',
        outputFile
      ]);
      
      let stderr = '';
      ffmpeg.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      ffmpeg.on('close', async (code) => {
        try {
          if (code !== 0) {
            reject(new Error(`FFmpeg frame extraction failed: ${stderr}`));
            return;
          }
          const result = await fs.readFile(outputFile);
          resolve({
            type: 'image',
            data: result,
            mimeType: 'image/png'
          });
        } finally {
          fs.unlink(inputFile).catch(() => {});
          fs.unlink(outputFile).catch(() => {});
        }
      });
      
      ffmpeg.on('error', (err) => {
        fs.unlink(inputFile).catch(() => {});
        fs.unlink(outputFile).catch(() => {});
        reject(err);
      });
    });
  }
};
