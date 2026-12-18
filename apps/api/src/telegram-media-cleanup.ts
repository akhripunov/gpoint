import { mediaStorageForProvider } from './media-storage.js';

// Only importer-created, unique staging keys are eligible. Never delete an
// attached asset or a shared channel avatar.
export async function cleanupTelegramStaging(db: any, now = new Date()) {
  const rows = await db.mediaAsset.findMany({ where: {
    storageKey: { startsWith: 'telegram/' }, status: { in: ['UPLOADING', 'DELETING'] },
    createdAt: { lt: new Date(now.getTime() - 3600_000) },
  }, take: 100 });
  for (const row of rows) {
    if (!/^telegram\/[^/]+\/[^/]+\/\d+\/[a-f0-9-]{36}\/(image|video)$/.test(row.storageKey)) continue;
    const references = await Promise.all([
      db.creatorProfile.count({ where: { OR: [{ avatarMediaId: row.id }, { coverMediaId: row.id }] } }),
      db.telegramChannel.count({ where: { avatarMediaId: row.id } }),
    ]);
    if (references.some(Boolean)) continue;
    const claimed = await db.mediaAsset.updateMany({ where: { id: row.id, status: { in: ['UPLOADING', 'DELETING'] },
      postMedia: { none: {} } }, data: { status: 'DELETING' } });
    if (!claimed.count) continue;
    try {
      await mediaStorageForProvider(row.storageProvider).delete(row.storageKey);
      await db.mediaAsset.deleteMany({ where: { id: row.id, status: 'DELETING', postMedia: { none: {} } } });
    } catch { /* Retain the durable record for the next cleanup pass. */ }
  }
}
