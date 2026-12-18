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
    if (!Number.isFinite(duration) || duration <= 0 || duration > 600) throw Error('unsupported video duration');
    const frames: Buffer[] = [];
    for (const fraction of [.1,.3,.5,.7,.9]) {
      const out = join(dir, 'frame-' + frames.length + '.jpg');
      await execute('ffmpeg', ['-nostdin','-v','error','-protocol_whitelist','file,pipe','-ss',String(duration*fraction),'-i',file,'-frames:v','1','-vf','scale=768:768:force_original_aspect_ratio=decrease','-y',out], { timeout: 15000, maxBuffer: 4096 });
      frames.push(await readFile(out));
    }
    return frames;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
