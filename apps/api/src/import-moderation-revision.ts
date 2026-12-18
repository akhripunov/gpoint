import { createHash } from 'node:crypto';

/** Bind a final decision to the exact post and ordered media shown to the reviewer. */
export function moderationRevision(post: {
  id: string; updatedAt: Date; caption: string | null; sourceText: string | null;
  sanitizedText: string | null; media: { mediaAssetId: string; sortOrder: number }[];
}) {
  return createHash('sha256').update(JSON.stringify([
    post.id, post.updatedAt.toISOString(), post.caption, post.sourceText, post.sanitizedText,
    [...post.media].sort((a,b) => a.sortOrder-b.sortOrder || a.mediaAssetId.localeCompare(b.mediaAssetId))
      .map(m => [m.mediaAssetId, m.sortOrder]),
  ])).digest('hex');
}
