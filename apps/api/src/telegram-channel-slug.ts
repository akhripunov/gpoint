const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

export function channelSlug(value: string) {
  const transliterated = [...value.toLowerCase().trim().replace(/^@/, '')]
    .map(character => CYRILLIC_TO_LATIN[character] ?? character)
    .join('')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  const normalized = transliterated
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return normalized || 'creator';
}

export async function uniqueChannelSlug(value: string, isTaken: (slug: string) => Promise<boolean>) {
  const base = channelSlug(value);
  let candidate = base;
  for (let index = 2; await isTaken(candidate); index += 1) {
    const suffix = `-${index}`;
    candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/g, '')}${suffix}`;
  }
  return candidate;
}

export function shouldAssignFirstChannelSlug(
  profile: { status?: string | null; channelRegisteredAt?: Date | null } | null | undefined,
  existingChannel?: { status?: string | null; connectedAt?: Date | null; disconnectedAt?: Date | null } | null,
) {
  return Boolean(profile
    && !profile.channelRegisteredAt
    && !existingChannel?.connectedAt
    && !existingChannel?.disconnectedAt
    && existingChannel?.status !== 'CONNECTED'
    && ['DRAFT', 'PENDING'].includes(profile.status ?? ''));
}
