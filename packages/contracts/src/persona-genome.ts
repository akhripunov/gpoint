export type ErosCharacterVersion = '1' | '1.1' | '1.2' | '1.3' | '1.4';
export interface ErosCharacterCard {
  spec: 'eros-character';
  spec_version: ErosCharacterVersion;
  data: {
    name: string;
    system_prompt: string;
    tip_personality: string | null;
    art_metadata: Record<string, unknown>;
  };
}

/** Historical type kept for existing callers. */
export type ErosCharacterV1_1 = ErosCharacterCard & { spec_version: '1.1' };
export type ErosCharacterV1_4 = ErosCharacterCard & { spec_version: '1.4' };

export interface PersonaGenomeAuthoring {
  name?: string;
  age?: string;
  biography?: string;
  character?: string;
  communicationStyle?: string;
  interests?: string;
  habits?: string;
  profession?: string;
  dailySchedule?: string;
  timezone?: string;
  gender?: string;
  hometown?: string;
  employed?: string;
  outdoorsy?: string;
  luckyColor?: string;
  clothing?: string;
  sugar?: string;
  salty?: string;
  spicy?: string;
  hotpot?: string;
  ice?: string;
}

const NATIVE_PREFERENCE_KEYS = ['sugar', 'salty', 'spicy', 'hotpot', 'ice'] as const;

const BACKSTORY_FIELDS: Array<[keyof PersonaGenomeAuthoring, string]> = [
  ['biography', 'Biography'],
  ['profession', 'Profession'],
  ['dailySchedule', 'Daily schedule'],
  ['character', 'Character'],
];
const BACKSTORY_LABELS = new Map(BACKSTORY_FIELDS.map(([key, label]) => [label, key]));
const LEGACY_BACKSTORY_LABELS = new Map([...BACKSTORY_LABELS, ['Age', 'age'], ['Timezone', 'timezone']]);
const CANON_START = '[[GPOINT_PERSONA_CANON_V1]]';
const CANON_END = '[[/GPOINT_PERSONA_CANON_V1]]';
const BACKSTORY_AUTHORING_KEYS = ['biography', 'profession', 'dailySchedule', 'character'] as const;
const CANON_AUTHORING_KEYS = ['biography', 'age', 'profession', 'dailySchedule', 'timezone', 'character', 'gender', 'hometown', 'employed', 'outdoorsy'] as const;
const NATIVE_TEXT_FIELDS = ['timezone', 'gender', 'hometown', 'employed', 'outdoorsy'] as const;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function list(value: string): string[] {
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function backstoryFromAuthoring(input: PersonaGenomeAuthoring): string {
  return BACKSTORY_FIELDS
    .map(([key, label]) => [label, clean(input[key])])
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n');
}

function parseBackstory(value: unknown): Pick<PersonaGenomeAuthoring, 'biography' | 'profession' | 'dailySchedule' | 'character' | 'age' | 'timezone'> {
  const text = clean(value);
  const result: Record<string, string> = { biography: '', profession: '', dailySchedule: '', character: '', age: '', timezone: '' };
  if (!text) return result;
  const lines = text.split(/\r?\n/);
  const canonical = lines.some((line) => LEGACY_BACKSTORY_LABELS.has(line.match(/^([^:]+):/)?.[1] ?? ''));
  if (!canonical) return { ...result, biography: text };
  let current: string | undefined;
  for (const line of lines) {
    const match = line.match(/^([^:]+):\s*(.*)$/);
    const field = match ? LEGACY_BACKSTORY_LABELS.get(match[1]) : undefined;
    if (field) {
      current = field;
      result[current] = match?.[2] ?? '';
    } else if (current) {
      result[current] = `${result[current]}${result[current] ? '\n' : ''}${line}`;
    }
  }
  return result;
}

function promptCanonFromCard(systemPrompt: string): string {
  const start = systemPrompt.indexOf(CANON_START);
  const end = systemPrompt.indexOf(CANON_END);
  if (start < 0 || end < start) return '';
  return systemPrompt.slice(start + CANON_START.length, end).trim();
}

function replacePromptCanon(systemPrompt: string, canon: string): string {
  const start = systemPrompt.indexOf(CANON_START);
  const end = systemPrompt.indexOf(CANON_END);
  const block = canon ? `${CANON_START}\n${canon}\n${CANON_END}` : '';
  if (start >= 0 && end >= start) {
    const before = systemPrompt.slice(0, start).trimEnd();
    const after = systemPrompt.slice(end + CANON_END.length).trimStart();
    return [before, block, after].filter(Boolean).join('\n\n');
  }
  if (!block) return systemPrompt;
  const base = systemPrompt.trimEnd();
  return base ? `${base}\n\n${block}` : block;
}

function formatCanon(input: PersonaGenomeAuthoring): string {
  const fields: Array<[keyof PersonaGenomeAuthoring, string]> = [
    ['name', 'Name'], ['age', 'Age'], ['gender', 'Gender'], ['hometown', 'Hometown'],
    ['profession', 'Profession'], ['dailySchedule', 'Daily schedule'], ['timezone', 'Timezone'],
    ['employed', 'Employment level'], ['outdoorsy', 'Outdoor preference'], ['biography', 'Biography'], ['character', 'Character'],
  ];
  const details = fields.map(([key, label]) => [label, clean(input[key])]).filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`);
  if (!details.length) return '';
  return `Current canon for this character. If an earlier identity, biography, occupation, schedule, or personality statement above differs, use this section:\n${details.join('\n')}`;
}

export function personaGenomeAuthoringFromCard(card: ErosCharacterCard | null | undefined): Required<PersonaGenomeAuthoring> {
  const data = card?.data;
  const metadata = data?.art_metadata ?? {};
  const backstory = parseBackstory(metadata.backstory);
  const metadataList = (key: string) => Array.isArray(metadata[key])
    ? metadata[key].filter((item): item is string => typeof item === 'string').join('\n')
    : typeof metadata[key] === 'string' ? metadata[key] : '';
  const canon = promptCanonFromCard(data?.system_prompt ?? '');
  const canonValue = (label: string) => canon.match(new RegExp(`^${label}:\\s*(.*)$`, 'm'))?.[1] ?? '';
  return {
    name: data?.name ?? '',
    age: metadata.age == null ? backstory.age || canonValue('Age') : String(metadata.age),
    biography: backstory.biography ?? '',
    character: backstory.character || canonValue('Character'),
    communicationStyle: typeof metadata.speech_style === 'string' ? metadata.speech_style : '',
    interests: metadataList('topics'),
    habits: metadataList('quirks') || metadataList('habits'),
    profession: backstory.profession ?? '',
    dailySchedule: backstory.dailySchedule ?? '',
    timezone: typeof metadata.timezone === 'string' ? metadata.timezone : backstory.timezone ?? '',
    gender: typeof metadata.gender === 'string' ? metadata.gender : canonValue('Gender'),
    hometown: typeof metadata.hometown === 'string' ? metadata.hometown : canonValue('Hometown'),
    employed: typeof metadata.employed === 'string' ? metadata.employed : canonValue('Employment level'),
    outdoorsy: typeof metadata.outdoorsy === 'string' ? metadata.outdoorsy : canonValue('Outdoor preference'),
    luckyColor: typeof metadata.lucky_color === 'string' ? metadata.lucky_color : '',
    clothing: typeof metadata.clothing === 'string' ? metadata.clothing : '',
    sugar: typeof metadata.sugar === 'boolean' ? String(metadata.sugar) : '',
    salty: typeof metadata.salty === 'boolean' ? String(metadata.salty) : '',
    spicy: typeof metadata.spicy === 'boolean' ? String(metadata.spicy) : '',
    hotpot: typeof metadata.hotpot === 'boolean' ? String(metadata.hotpot) : '',
    ice: typeof metadata.ice === 'boolean' ? String(metadata.ice) : '',
  };
}

export function createErosCharacterFromAuthoring(
  input: PersonaGenomeAuthoring,
  existing?: ErosCharacterCard | null,
): ErosCharacterV1_4 {
  const name = clean(input.name) || clean(existing?.data.name);
  if (!name) throw new Error('persona_genome_name_required');
  const previous = personaGenomeAuthoringFromCard(existing);
  const effective = { ...previous, ...input, name };
  const metadata: Record<string, unknown> = { ...(existing?.data.art_metadata ?? {}) };

  const hasBackstoryInput = BACKSTORY_AUTHORING_KEYS.some((key) => Object.hasOwn(input, key)) || Boolean(existing && 'habits' in (existing.data.art_metadata ?? {}));
  if (hasBackstoryInput) {
    const backstory = backstoryFromAuthoring(effective);
    if (backstory) metadata.backstory = backstory;
    else delete metadata.backstory;
  }
  if (Object.hasOwn(input, 'age')) {
    const age = clean(input.age);
    const numericAge = Number(age);
    if (age && !/^\d+$/.test(age) && age === previous.age && metadata.age != null) {
      // Keep an existing legacy value intact unless the author edits it.
    } else if (age && (!/^\d+$/.test(age) || !Number.isSafeInteger(numericAge))) {
      throw new Error('persona_genome_age_invalid');
    } else if (age) metadata.age = numericAge;
    else delete metadata.age;
  }
  if (Object.hasOwn(input, 'timezone')) {
    const timezone = clean(input.timezone);
    if (timezone) metadata.timezone = timezone;
    else delete metadata.timezone;
  }
  if (Object.hasOwn(input, 'communicationStyle')) {
    const style = clean(input.communicationStyle);
    if (style) metadata.speech_style = style;
    else delete metadata.speech_style;
  }
  if (Object.hasOwn(input, 'interests')) {
    const topics = list(clean(input.interests));
    if (topics.length) metadata.topics = topics;
    else delete metadata.topics;
  }
  if (Object.hasOwn(input, 'habits') || 'habits' in metadata) {
    const quirks = Object.hasOwn(input, 'habits') ? list(clean(input.habits)) : metadataListFrom(metadata, 'habits');
    if (quirks.length) metadata.quirks = quirks;
    else delete metadata.quirks;
    delete metadata.habits;
  }
  for (const field of NATIVE_TEXT_FIELDS) {
    if (!Object.hasOwn(input, field)) continue;
    const value = clean(input[field]);
    const validValue = field === 'employed'
      ? ['free', 'part_time', 'full_time'].includes(value)
      : field === 'outdoorsy'
        ? ['outdoor', 'neutral', 'indoor'].includes(value)
        : true;
    if (!value) delete metadata[field];
    else if (validValue) metadata[field] = value;
    else if (value !== previous[field]) throw new Error(field === 'employed' ? 'persona_genome_employed_invalid' : 'persona_genome_outdoorsy_invalid');
  }

  // The new native metadata remains optional: absent is not false.
  for (const [field, key] of [['luckyColor', 'lucky_color'], ['clothing', 'clothing']] as const) {
    if (!Object.hasOwn(input, field)) continue;
    const value = clean(input[field]);
    if (value) metadata[key] = value;
    else if (typeof metadata[key] === 'string') delete metadata[key];
  }
  for (const key of NATIVE_PREFERENCE_KEYS) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (value === 'true' || value === 'false') metadata[key] = value === 'true';
    else if (value === '' || value === undefined) {
      if (typeof metadata[key] === 'boolean') delete metadata[key];
    } else throw new Error('persona_genome_preference_invalid');
  }

  const shouldUpdateCanon = CANON_AUTHORING_KEYS.some((key) => Object.hasOwn(input, key));
  const oldPrompt = existing?.data.system_prompt ?? 'Use the native Eros Character fields as canon. Do not infer missing personal facts.';
  const systemPrompt = shouldUpdateCanon ? replacePromptCanon(oldPrompt, formatCanon(effective)) : oldPrompt;
  return {
    spec: 'eros-character',
    spec_version: '1.4',
    data: {
      name,
      system_prompt: systemPrompt,
      tip_personality: existing?.data.tip_personality ?? null,
      art_metadata: metadata,
    },
  };
}

function metadataListFrom(metadata: Record<string, unknown>, key: string): string[] {
  const value = metadata[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : [];
}
