export type CreatorSearchHit = { id: string; type: 'creator'; displayName: string; slug: string; telegramTitle: string | null; telegramUsername: string | null; telegramDescription: string | null };

export function creatorSearchWhere(query: string) {
  const contains = { contains: query, mode: 'insensitive' as const };
  return {
    profile: { status: 'APPROVED' },
    OR: [
      { displayName: contains },
      { slug: contains },
      { telegramChannel: { is: { status: 'CONNECTED', title: contains } } },
      { telegramChannel: { is: { status: 'CONNECTED', username: contains } } },
      { telegramChannel: { is: { status: 'CONNECTED', description: contains } } },
    ],
  };
}

export function creatorSearchHits(rows: Array<{ id: string; displayName: string; slug: string; telegramChannel?: { status: string; title: string | null; username: string | null; description?: string | null } | null }>): CreatorSearchHit[] {
  return rows.map(row => ({ id: row.id, displayName: row.displayName, slug: row.slug, type: 'creator', telegramTitle: row.telegramChannel?.status === 'CONNECTED' ? row.telegramChannel.title : null, telegramUsername: row.telegramChannel?.status === 'CONNECTED' ? row.telegramChannel.username : null, telegramDescription: row.telegramChannel?.status === 'CONNECTED' ? row.telegramChannel.description ?? null : null }));
}
