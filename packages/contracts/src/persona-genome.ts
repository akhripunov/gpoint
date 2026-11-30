export interface ErosCharacterV1_1 {
  spec: 'eros-character';
  spec_version: '1.1';
  data: {
    name: string;
    system_prompt: string;
    tip_personality: string | null;
    art_metadata: Record<string, unknown>;
  };
}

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
}

const BACKSTORY_FIELDS: Array<[keyof PersonaGenomeAuthoring, string]> = [
  ['biography', 'Biography'],
  ['age', 'Age'],
  ['profession', 'Profession'],
  ['dailySchedule', 'Daily schedule'],
  ['timezone', 'Timezone'],
];

const BACKSTORY_LABELS = new Map(BACKSTORY_FIELDS.map(([key, label]) => [label, key]));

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

function parseBackstory(value: unknown): Pick<PersonaGenomeAuthoring, 'biography' | 'age' | 'profession' | 'dailySchedule' | 'timezone'> {
  const text = clean(value);
  const result: Record<string, string> = { biography: '', age: '', profession: '', dailySchedule: '', timezone: '' };
  if (!text) return result;
  const lines = text.split(/\r?\n/);
  let current: string | undefined;
  const canonical = lines.some((line) => BACKSTORY_LABELS.has(line.match(/^([^:]+):/)?.[1] ?? ''));
  if (!canonical) return { ...result, biography: text };
  for (const line of lines) {
    const match = line.match(/^([^:]+):\s*(.*)$/);
    const field = match ? BACKSTORY_LABELS.get(match[1]) : undefined;
    if (field) {
      current = field;
      result[current] = match?.[2] ?? '';
    } else if (current) {
      result[current] = `${result[current]}${result[current] ? '\n' : ''}${line}`;
    }
  }
  return result;
}

export function personaGenomeAuthoringFromCard(card: ErosCharacterV1_1 | null | undefined): Required<PersonaGenomeAuthoring> {
  const data = card?.data;
  const metadata = data?.art_metadata ?? {};
  const backstory = parseBackstory(metadata.backstory);
  const metadataList = (key: string) => Array.isArray(metadata[key])
    ? metadata[key].filter((item): item is string => typeof item === 'string').join('\n')
    : typeof metadata[key] === 'string' ? metadata[key] : '';
  return {
    name: data?.name ?? '',
    age: backstory.age ?? '',
    biography: backstory.biography ?? '',
    character: data?.tip_personality ?? '',
    communicationStyle: typeof metadata.speech_style === 'string' ? metadata.speech_style : '',
    interests: metadataList('topics'),
    habits: metadataList('habits'),
    profession: backstory.profession ?? '',
    dailySchedule: backstory.dailySchedule ?? '',
    timezone: backstory.timezone ?? '',
  };
}

export function createErosCharacterFromAuthoring(
  input: PersonaGenomeAuthoring,
  existing?: ErosCharacterV1_1 | null,
): ErosCharacterV1_1 {
  const name = clean(input.name) || clean(existing?.data.name);
  if (!name) throw new Error('persona_genome_name_required');
  const metadata: Record<string, unknown> = { ...(existing?.data.art_metadata ?? {}) };
  const hasBackstoryInput = BACKSTORY_FIELDS.some(([key]) => Object.hasOwn(input, key));
  if (hasBackstoryInput) {
    const backstory = backstoryFromAuthoring(input);
    if (backstory) metadata.backstory = backstory;
    else delete metadata.backstory;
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
  if (Object.hasOwn(input, 'habits')) {
    const habits = list(clean(input.habits));
    if (habits.length) metadata.habits = habits;
    else delete metadata.habits;
  }
  const character = Object.hasOwn(input, 'character') ? clean(input.character) || null : existing?.data.tip_personality ?? null;
  return {
    spec: 'eros-character',
    spec_version: '1.1',
    data: {
      name,
      system_prompt: existing?.data.system_prompt ?? 'Use the authored Character details in this card as canon. Do not infer missing personal facts.',
      tip_personality: character,
      art_metadata: metadata,
    },
  };
}
