type ProfileMediaRef = { id: string; avatarMediaId?: string | null; coverMediaId?: string | null };
type ProfileMediaDatabase = { mediaAsset: { findMany: (args: any) => Promise<Array<{ id: string; creatorId: string }>> } };

/** Resolve only ready profile images owned by the creator whose approved profile references them. */
export async function exploreProfileMediaUrls(rows: readonly ProfileMediaRef[], db: ProfileMediaDatabase) {
  const refs = rows.filter((row) => Boolean(row.avatarMediaId || row.coverMediaId));
  const mediaIds = [...new Set(refs.flatMap((row) => [row.avatarMediaId, row.coverMediaId]).filter((id): id is string => Boolean(id)))];
  if (!mediaIds.length) return { avatars: new Map<string, string>(), covers: new Map<string, string>() };

  const assets = await db.mediaAsset.findMany({
    where: {
      id: { in: mediaIds },
      creatorId: { in: [...new Set(refs.map((row) => row.id))] },
      status: "READY",
      kind: "IMAGE",
    },
    select: { id: true, creatorId: true },
  });
  const allowed = new Set(assets.map((asset) => `${asset.creatorId}:${asset.id}`));
  const avatars = new Map<string, string>();
  const covers = new Map<string, string>();
  for (const row of refs) {
    if (row.avatarMediaId && allowed.has(`${row.id}:${row.avatarMediaId}`)) avatars.set(row.id, `/media/assets/${encodeURIComponent(row.avatarMediaId)}`);
    if (row.coverMediaId && allowed.has(`${row.id}:${row.coverMediaId}`)) covers.set(row.id, `/media/assets/${encodeURIComponent(row.coverMediaId)}`);
  }
  return { avatars, covers };
}

export function exploreCreatorDto(row: { id: string; slug: string; displayName: string; bio: string | null; vipPriceStars: number | null; telegramTitle?: string | null; telegramUsername?: string | null; telegramDescription?: string | null }, channelAvatarUrl: string | null = null, coverUrl: string | null = null) {
  return { id: row.id, slug: row.slug, displayName: row.displayName, bio: row.bio, avatarUrl: channelAvatarUrl, coverUrl, verified: false, vipPriceStars: row.vipPriceStars, telegramTitle: row.telegramTitle ?? null, telegramUsername: row.telegramUsername ?? null, telegramDescription: row.telegramDescription ?? null };
}
