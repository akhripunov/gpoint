import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { TelegramChannelPost } from './telegram-ingestion.js';
const execute = promisify(execFile);
const maxBytes = 20 * 1024 * 1024;
/** Strip metadata and bound the AI preview; the original is stored separately. */
export async function imagePreview(bytes: Buffer) {
  return sharp(bytes, { failOn: 'warning', limitInputPixels: 40_000_000 }).rotate()
    .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}
export async function downloadImportMedia(m: TelegramChannelPost, token = process.env.TELEGRAM_BOT_TOKEN, fetcher: typeof fetch = fetch) {
  if (!token) throw Error('Telegram not configured');
  const media: any = m.video ?? m.photo?.at(-1);
  if (!media?.file_id || (media.file_size && media.file_size > maxBytes)) throw Error('unsupported Telegram file');
  const info = await fetcher('https://api.telegram.org/bot' + token + '/getFile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: media.file_id }), signal: AbortSignal.timeout(15000) });
  const result = await info.json() as any;
  const path = result.result?.file_path;
  if (!info.ok || !result.ok || typeof path !== 'string' || !/^[a-zA-Z0-9_./-]+$/.test(path) || path.includes('..')) throw Error('Telegram file unavailable');
  const response = await fetcher('https://api.telegram.org/file/bot' + token + '/' + path, { signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body) throw Error('Telegram download failed');
  const reader = response.body.getReader(); const chunks: Buffer[] = []; let size = 0;
  try {
    while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > maxBytes) throw Error('Telegram file too large'); chunks.push(Buffer.from(part.value)); }
  } finally { await reader.cancel().catch(() => undefined); }
  if (!size) throw Error('empty Telegram file');
  return Buffer.concat(chunks);
}
export async function videoFrames(bytes: Buffer): Promise<Buffer[]> {
  const dir = await mkdtemp(join(tmpdir(), 'gpoint-import-'));
  try {
    const file = join(dir, 'input.mp4'); await writeFile(file, bytes);
    const probe = await execute('ffprobe', ['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration','-of','default=nw=1:nk=1',file], { timeout: 10000, maxBuffer: 4096 });
    const duration = Number(probe.stdout.trim());
    const count = videoFrameCount(duration);
    if (!count) throw new UnsupportedVideoError();
    // Sample scene changes at a bounded rate. Uniform bins retain coverage even
    // when scene detection fails or the video has no cuts.
    let scenes: number[] = [];
    try {
      const scan = await execute('ffmpeg', ['-nostdin','-v','info','-protocol_whitelist','file,pipe','-i',file,
        '-an','-vf',"fps=2,scale=160:-2,select='gt(scene,0.3)',showinfo",'-f','null','-'],
      { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
      scenes = [...scan.stderr.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]));
    } catch { /* Uniform sampling remains available for thematic analysis. */ }
    const frames: Buffer[] = [];
    for (const time of videoSampleTimes(duration, count, scenes)) {
      const out = join(dir, 'frame-' + frames.length + '.jpg');
      await execute('ffmpeg', ['-nostdin','-v','error','-protocol_whitelist','file,pipe','-ss',String(time),'-i',file,'-frames:v','1','-vf','scale=768:768:force_original_aspect_ratio=decrease','-y',out], { timeout: 15000, maxBuffer: 4096 });
      frames.push(await readFile(out));
    }
    return frames;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export class UnsupportedVideoError extends Error {}
export function videoFrameCount(duration: number): number {
  return !Number.isFinite(duration) || duration <= 0 || duration > 120 ? 0 : duration <= 15 ? 4 : duration <= 60 ? 8 : 12;
}
/** One representative timestamp per equal-duration bin, preferring nearby cuts. */
export function videoSampleTimes(duration: number, count: number, scenes: readonly number[]) {
  const width = duration / count;
  return Array.from({ length: count }, (_, i) => {
    const midpoint = (i + .5) * width;
    const candidates = scenes.filter(t => t >= (i + .2) * width && t <= (i + .8) * width);
    return candidates.sort((a,b) => Math.abs(a-midpoint) - Math.abs(b-midpoint))[0] ?? midpoint;
  });
}

/** Decode every video frame. Limits are resource guards; exceeding them requires review.
 * JPEG previews never replace the original video or its audio.
 */
export async function videoFullFrames(bytes: Buffer): Promise<Buffer[]> {
  const dir = await mkdtemp(join(tmpdir(), 'gpoint-import-full-'));
  try {
    const file = join(dir, 'input.mp4');
    await writeFile(file, bytes, { mode: 0o600 });
    const probe = await execute('ffprobe', ['-v','error','-protocol_whitelist','file,pipe',
      '-select_streams','v:0','-show_entries','format=duration:stream=nb_frames','-of','json',file],
      { timeout: 10000, maxBuffer: 4096 });
    const info = JSON.parse(probe.stdout);
    const duration = Number(info.format?.duration);
    const expected = Number(info.streams?.[0]?.nb_frames);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 120 || expected > 3600) throw new UnsupportedVideoError();
    await execute('ffmpeg', ['-nostdin','-v','error','-xerror','-threads','1','-protocol_whitelist','file,pipe',
      '-i',file,'-map','0:v:0','-an','-sn','-dn','-vsync','0','-vf','scale=768:768:force_original_aspect_ratio=decrease',
      '-frames:v','3601','-q:v','4',join(dir,'frame-%05d.jpg')], { timeout: 120000, maxBuffer: 4096 });
    const { readdir, stat } = await import('node:fs/promises');
    const names = (await readdir(dir)).filter(n => /^frame-\d{5}\.jpg$/.test(n)).sort();
    if (!names.length || names.length > 3600 || (Number.isFinite(expected) && expected > 0 && names.length !== expected))
      throw new UnsupportedVideoError();
    let total = 0;
    const frames: Buffer[] = [];
    for (const name of names) {
      const path = join(dir, name);
      total += (await stat(path)).size;
      if (total > 256 * 1024 * 1024) throw new UnsupportedVideoError();
      frames.push(await readFile(path));
    }
    return frames;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
