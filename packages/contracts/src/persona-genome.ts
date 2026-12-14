export const EROS_CHARACTER_VERSIONS = ['1', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.6.1', '1.6.2', '1.7', '1.7.1', '1.7.2', '1.7.3'] as const;
export type ErosCharacterVersion = typeof EROS_CHARACTER_VERSIONS[number];
export const CURRENT_EROS_CHARACTER_VERSION = '1.7.3' as const;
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
export type ErosCharacterV1_6_1 = ErosCharacterCard & { spec_version: '1.6.1' };
export type ErosCharacterV1_6_2 = ErosCharacterCard & { spec_version: '1.6.2' };
export type ErosCharacterV1_7_3 = ErosCharacterCard & { spec_version: typeof CURRENT_EROS_CHARACTER_VERSION };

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
  milk_tea?: string;
  traditional?: string;
  loves_family?: string;
  loves_money?: string;
  fear_cold?: string;
  fear_heat?: string;
  narcissistic?: string;
  cooking?: string;
  empathy?: string;
  carsick?: string;
  avoidant?: string;
  likes_butt?: string;
  likes_chest?: string;
  likes_legs?: string;
  reading?: string;
  bet?: string;
  decorum?: string;
  politics?: string;
  gaming?: string;
  love_animal?: string;
  underwear?: string;
  fighting?: string;
  camping?: string;
  lucky?: string;
  cute?: string;
  loves_stealing?: string;
  funny?: string;
  sea_activities?: string;
  water?: string;
  charity?: string;
  tv?: string;
  radio?: string;
  jewelry?: string;
  setting?: string | string[];
  music_taste?: string;
  species?: string;
}

export interface GuidedPersonalization {
  name: string;
  age: string;
  city: string;
  interests: string[];
  about: string;
  traits: string[];
  personalityDetails: string;
  tone: '' | 'casual' | 'warm' | 'playful' | 'romantic' | 'confident';
  messageLength: '' | 'short' | 'balanced' | 'detailed';
  emojis: '' | 'rarely' | 'sometimes' | 'often';
  communicationDetails: string;
}

export const GUIDED_PERSONALIZATION_INTERESTS = ['Travel', 'Fashion', 'Fitness', 'Music', 'Photography', 'Movies', 'Cooking', 'Gaming', 'Art', 'Animals', 'Beauty', 'Books'] as const;
export const GUIDED_PERSONALITY_TRAITS = ['Friendly', 'Playful', 'Romantic', 'Confident', 'Mysterious', 'Funny', 'Caring', 'Independent', 'Energetic', 'Calm', 'Curious', 'Adventurous'] as const;

const GUIDED_PERSONALIZATION_KEY = 'gpoint_guided_personalization_v2';
const GUIDED_TONES: Record<Exclude<GuidedPersonalization['tone'], ''>, string> = {
  casual: 'Casual', warm: 'Warm & caring', playful: 'Playful', romantic: 'Romantic', confident: 'Confident',
};
const GUIDED_LENGTHS: Record<Exclude<GuidedPersonalization['messageLength'], ''>, string> = {
  short: 'Short', balanced: 'Balanced', detailed: 'Detailed',
};
const GUIDED_EMOJIS: Record<Exclude<GuidedPersonalization['emojis'], ''>, string> = {
  rarely: 'Rarely', sometimes: 'Sometimes', often: 'Often',
};

function guidedList(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
}

function guidedValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T | '' = ''): T | '' {
  return typeof value === 'string' && allowed.includes(value as T) ? value as T : fallback;
}

function labelFor<T extends string>(value: T | '', labels: Partial<Record<T, string>>): string {
  return value ? labels[value] ?? '' : '';
}

function guidedCharacter(traits: string[], details: string): string {
  const sections = [traits.length ? `Traits: ${traits.join(', ')}.` : '', details ? `Additional personality details: ${details}` : ''].filter(Boolean);
  return sections.join('\n');
}

function guidedCommunication(input: GuidedPersonalization): string {
  return [
    input.tone ? `Tone of voice: ${labelFor(input.tone, GUIDED_TONES)}.` : '',
    input.messageLength ? `Message length: ${labelFor(input.messageLength, GUIDED_LENGTHS)}.` : '',
    input.emojis ? `Emoji use: ${labelFor(input.emojis, GUIDED_EMOJIS)}.` : '',
    input.communicationDetails ? `Additional style preferences: ${input.communicationDetails}` : '',
  ].filter(Boolean).join('\n');
}

const NATIVE_PREFERENCE_KEYS = ['sugar', 'salty', 'spicy', 'hotpot', 'ice', 'milk_tea', 'traditional', 'loves_family', 'loves_money', 'fear_cold', 'fear_heat', 'narcissistic', 'cooking', 'empathy', 'carsick', 'avoidant', 'likes_butt', 'likes_chest', 'likes_legs', 'lucky', 'cute', 'loves_stealing', 'funny'] as const;

// Exact upstream 1.7.3 authoring vocabulary. Missing values retain native defaults.
export const EROS_GENOME_PLACE_VALUES = ['modern', 'monster_trainer', 'industrial_revolution', 'communist_utopia', 'dream', 'wartime_spy', 'upheaval', 'rebuilding', 'outbreak', 'boom_years', 'great_depression', 'beastfolk_town', 'fantasy', 'medieval', 'renaissance', 'age_of_discovery', 'mmorpg', 'ancient_rome', 'ancient_greece', 'ancient_egypt', 'paleolithic', 'shang', 'battle_maidens', 'wizard_school', 'dawn_of_creation', 'dark_age', 'rainforest', 'harmony', 'body_cult', 'arabian_nights', 'ninja_village', 'fairy_tale', 'vikings', 'vedic', 'mesopotamia', 'dinosaur_age', 'atlantis', 'slave_feudal', 'silk_road', 'mesoamerica', 'land_of_the_dead', 'wasteland', 'steampunk', 'space', 'last_train', 'atompunk', 'deep_space', 'mecha_war', 'cyberpunk', 'digital', 'video_game', 'steppe', 'drowned_world', 'frozen', 'seaside', 'remote_island', 'wild_west'] as const;
export const EROS_GENOME_PREMISE_VALUES = ['ancient', 'unclothed', 'technocracy', 'alien_arrival', 'uncanny_powers', 'artists', 'philosophers', 'economists', 'eternal_night', 'eternal_day', 'survival_crisis', 'crime_city', 'nature', 'police_state', 'penguin_rule', 'time_currency', 'drinkers', 'eros_first', 'no_underwear', 'no_outerwear', 'leaf_clothes', 'no_firearms', 'always_raining', 'no_toilets', 'undersea'] as const;
export const EROS_GENOME_CHOICE_VALUES = {
  reading: ['love', 'neutral', 'dislike'],
  bet: ['love', 'neutral', 'dislike'],
  decorum: ['love', 'neutral', 'dislike'],
  politics: ['left', 'right', 'anarchist', 'utopian', 'apolitical'],
  gaming: ['nintendo', 'microsoft', 'sony', 'arcade', 'retro', 'none'],
  love_animal: ['dog', 'cat', 'cow', 'sheep', 'chicken', 'bird', 'penguin', 'monkey', 'human', 'none', 'scare'],
  underwear: ['love', 'neutral', 'dislike'],
  fighting: ['love', 'neutral', 'dislike'],
  camping: ['love', 'neutral', 'dislike'],
  sea_activities: ['love', 'neutral', 'dislike'],
  water: ['love', 'neutral', 'dislike'],
  charity: ['love', 'neutral', 'dislike'],
  tv: ['love', 'neutral', 'dislike'],
  radio: ['love', 'neutral', 'dislike'],
  jewelry: ['love', 'neutral', 'dislike'],
  setting: [...EROS_GENOME_PLACE_VALUES, ...EROS_GENOME_PREMISE_VALUES],
} as const;
export const EROS_GENOME_SPECIES = ['human', 'alien', 'beastkin', 'elf', 'deity', 'cyborg', 'robot', 'android', 'zombie', 'angel', 'half_demon', 'half_demon_beast'] as const;
type NativeChoiceKey = keyof typeof EROS_GENOME_CHOICE_VALUES;

function nativeChoice(metadata: Record<string, unknown>, key: NativeChoiceKey): string {
  const value = metadata[key];
  return typeof value === 'string' && (EROS_GENOME_CHOICE_VALUES[key] as readonly string[]).includes(value) ? value : '';
}

function validNativeSettingArray(value: unknown): value is string[] {
  if (!Array.isArray(value) || !value.length || value.length > 13 || new Set(value).size !== value.length) return false;
  const places = value.filter(item => typeof item === 'string' && (EROS_GENOME_PLACE_VALUES as readonly string[]).includes(item)).length;
  const premises = value.filter(item => typeof item === 'string' && (EROS_GENOME_PREMISE_VALUES as readonly string[]).includes(item)).length;
  return places + premises === value.length && places <= 5 && premises <= 8;
}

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
    milk_tea: typeof metadata.milk_tea === 'boolean' ? String(metadata.milk_tea) : '',
    traditional: typeof metadata.traditional === 'boolean' ? String(metadata.traditional) : '',
    loves_family: typeof metadata.loves_family === 'boolean' ? String(metadata.loves_family) : '',
    loves_money: typeof metadata.loves_money === 'boolean' ? String(metadata.loves_money) : '',
    fear_cold: typeof metadata.fear_cold === 'boolean' ? String(metadata.fear_cold) : '',
    fear_heat: typeof metadata.fear_heat === 'boolean' ? String(metadata.fear_heat) : '',
    narcissistic: typeof metadata.narcissistic === 'boolean' ? String(metadata.narcissistic) : '',
    cooking: typeof metadata.cooking === 'boolean' ? String(metadata.cooking) : '',
    empathy: typeof metadata.empathy === 'boolean' ? String(metadata.empathy) : '',
    carsick: typeof metadata.carsick === 'boolean' ? String(metadata.carsick) : '',
    avoidant: typeof metadata.avoidant === 'boolean' ? String(metadata.avoidant) : '',
    likes_butt: typeof metadata.likes_butt === 'boolean' ? String(metadata.likes_butt) : '',
    likes_chest: typeof metadata.likes_chest === 'boolean' ? String(metadata.likes_chest) : '',
    likes_legs: typeof metadata.likes_legs === 'boolean' ? String(metadata.likes_legs) : '',
    reading: nativeChoice(metadata, 'reading'),
    bet: nativeChoice(metadata, 'bet'),
    decorum: nativeChoice(metadata, 'decorum'),
    politics: nativeChoice(metadata, 'politics'),
    gaming: nativeChoice(metadata, 'gaming'),
    love_animal: nativeChoice(metadata, 'love_animal'),
    underwear: nativeChoice(metadata, 'underwear'),
    fighting: nativeChoice(metadata, 'fighting'),
    camping: nativeChoice(metadata, 'camping'),
    lucky: typeof metadata.lucky === 'boolean' ? String(metadata.lucky) : '',
    cute: typeof metadata.cute === 'boolean' ? String(metadata.cute) : '',
    loves_stealing: typeof metadata.loves_stealing === 'boolean' ? String(metadata.loves_stealing) : '',
    funny: typeof metadata.funny === 'boolean' ? String(metadata.funny) : '',
    sea_activities: nativeChoice(metadata, 'sea_activities'),
    water: nativeChoice(metadata, 'water'),
    charity: nativeChoice(metadata, 'charity'),
    tv: nativeChoice(metadata, 'tv'),
    radio: nativeChoice(metadata, 'radio'),
    jewelry: nativeChoice(metadata, 'jewelry'),
    setting: validNativeSettingArray(metadata.setting) ? [...metadata.setting] : nativeChoice(metadata, 'setting'),
    music_taste: typeof metadata.music_taste === 'string' ? metadata.music_taste : '',
    species: typeof metadata.species === 'string' ? metadata.species : '',
  };
}

export function createErosCharacterFromAuthoring(
  input: PersonaGenomeAuthoring,
  existing?: ErosCharacterCard | null,
): ErosCharacterV1_7_3 {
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

  for (const key of Object.keys(EROS_GENOME_CHOICE_VALUES) as NativeChoiceKey[]) {
    if (!Object.hasOwn(input, key)) continue;
    if (key === 'setting' && Array.isArray(input.setting)) {
      if (!input.setting.length) {
        if (nativeChoice(metadata, key) || validNativeSettingArray(metadata.setting)) delete metadata.setting;
      } else if (validNativeSettingArray(input.setting)) metadata.setting = [...input.setting];
      else throw new Error('persona_genome_choice_invalid');
      continue;
    }
    const value = clean(input[key]);
    if (!value) {
      // Preserve an unrecognized legacy/extension value when the form cannot represent it.
      if (nativeChoice(metadata, key) || (key === 'setting' && validNativeSettingArray(metadata.setting))) delete metadata[key];
    } else if ((EROS_GENOME_CHOICE_VALUES[key] as readonly string[]).includes(value)) {
      metadata[key] = value;
    } else {
      throw new Error('persona_genome_choice_invalid');
    }
  }
  for (const key of ['music_taste', 'species'] as const) {
    if (!Object.hasOwn(input, key)) continue;
    const value = clean(input[key]);
    if (value) metadata[key] = value;
    else if (typeof metadata[key] === 'string') delete metadata[key];
  }

  const shouldUpdateCanon = CANON_AUTHORING_KEYS.some((key) => Object.hasOwn(input, key));
  const oldPrompt = existing?.data.system_prompt ?? 'Use the native Eros Character fields as canon. Do not infer missing personal facts.';
  const systemPrompt = shouldUpdateCanon ? replacePromptCanon(oldPrompt, formatCanon(effective)) : oldPrompt;
  return {
    spec: 'eros-character',
    spec_version: CURRENT_EROS_CHARACTER_VERSION,
    data: {
      name,
      system_prompt: systemPrompt,
      tip_personality: existing?.data.tip_personality ?? null,
      art_metadata: metadata,
    },
  };
}

export function guidedPersonalizationFromCard(card: ErosCharacterCard | null | undefined): GuidedPersonalization {
  const authoring = personaGenomeAuthoringFromCard(card);
  const extension = card?.data.art_metadata[GUIDED_PERSONALIZATION_KEY];
  const saved = extension && typeof extension === 'object' && !Array.isArray(extension)
    ? extension as Record<string, unknown>
    : undefined;
  return {
    name: authoring.name,
    age: authoring.age,
    city: authoring.hometown,
    interests: Array.isArray(saved?.interests) ? guidedList(saved.interests) : list(authoring.interests),
    about: authoring.biography,
    traits: guidedList(saved?.traits),
    personalityDetails: typeof saved?.personalityDetails === 'string' ? saved.personalityDetails : authoring.character,
    tone: guidedValue(saved?.tone, ['casual', 'warm', 'playful', 'romantic', 'confident'] as const),
    messageLength: guidedValue(saved?.messageLength, ['short', 'balanced', 'detailed'] as const),
    emojis: guidedValue(saved?.emojis, ['rarely', 'sometimes', 'often'] as const),
    communicationDetails: typeof saved?.communicationDetails === 'string' ? saved.communicationDetails : authoring.communicationStyle,
  };
}

export function createErosCharacterFromGuidedPersonalization(
  input: GuidedPersonalization,
  existing?: ErosCharacterCard | null,
): ErosCharacterV1_7_3 {
  const previous = personaGenomeAuthoringFromCard(existing);
  const guided: GuidedPersonalization = {
    name: clean(input.name) || previous.name,
    age: clean(input.age), city: clean(input.city),
    interests: input.interests.map((value) => value.trim()).filter(Boolean),
    about: clean(input.about),
    traits: input.traits.map((value) => value.trim()).filter(Boolean),
    personalityDetails: clean(input.personalityDetails),
    tone: guidedValue(input.tone, ['casual', 'warm', 'playful', 'romantic', 'confident'] as const),
    messageLength: guidedValue(input.messageLength, ['short', 'balanced', 'detailed'] as const),
    emojis: guidedValue(input.emojis, ['rarely', 'sometimes', 'often'] as const),
    communicationDetails: clean(input.communicationDetails),
  };
  const card = createErosCharacterFromAuthoring({
    name: guided.name,
    age: guided.age,
    hometown: guided.city,
    interests: guided.interests.join('\n'),
    biography: guided.about,
    character: guidedCharacter(guided.traits, guided.personalityDetails),
    communicationStyle: guidedCommunication(guided),
  }, existing);
  return {
    ...card,
    data: {
      ...card.data,
      art_metadata: {
        ...card.data.art_metadata,
        [GUIDED_PERSONALIZATION_KEY]: {
          interests: guided.interests,
          traits: guided.traits,
          personalityDetails: guided.personalityDetails,
          tone: guided.tone,
          messageLength: guided.messageLength,
          emojis: guided.emojis,
          communicationDetails: guided.communicationDetails,
        },
      },
    },
  };
}

function metadataListFrom(metadata: Record<string, unknown>, key: string): string[] {
  const value = metadata[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : [];
}
