import { posix } from 'node:path';

/** Only use an existing image beside its source video, never an arbitrary storage key. */
export function validVideoThumbnail(original: string, thumbnail: string | null | undefined): string | null {
  if (!thumbnail || !/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*\.(jpg|jpeg|png|webp)$/i.test(thumbnail)
    || thumbnail.includes('..') || thumbnail.includes('//') || thumbnail === original
    || posix.dirname(original) !== posix.dirname(thumbnail)) return null;
  return thumbnail;
}
export function thumbnailUrl(readUrl: string) {
  return readUrl + (readUrl.includes('?') ? '&' : '?') + 'variant=thumbnail';
}
export function videoThumbnailUrl(asset: { kind: string; storageKey: string; thumbnailStorageKey?: string | null }, readUrl: string) {
  return asset.kind === 'VIDEO' && validVideoThumbnail(asset.storageKey, asset.thumbnailStorageKey) ? thumbnailUrl(readUrl) : undefined;
}
