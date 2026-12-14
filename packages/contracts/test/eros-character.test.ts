import assert from 'node:assert/strict';
import test from 'node:test';
import { createErosCharacterFromAuthoring, createErosCharacterFromGuidedPersonalization, guidedPersonalizationFromCard, personaGenomeAuthoringFromCard, EROS_CHARACTER_VERSIONS, EROS_GENOME_CHOICE_VALUES, EROS_GENOME_SPECIES, type GuidedPersonalization } from '../src/index.js';

test('guided personalization round-trips its supported fields and preserves the native card', () => {
  const original = {
    spec: 'eros-character', spec_version: '1.4',
    data: {
      name: 'Maya', system_prompt: 'An authored opening.\n\n[[GPOINT_PERSONA_CANON_V1]]\nOld canon.\n[[/GPOINT_PERSONA_CANON_V1]]',
      tip_personality: 'Existing tip.',
      art_metadata: {
        age: 31, hometown: 'Bristol', backstory: 'Biography: Loves old libraries.\nProfession: Librarian',
        speech_style: 'Speaks gently.', topics: ['books', 'old libraries'],
        setting: 'modern', custom_extension: { keep: true },
      },
    },
  } as const;
  const form = guidedPersonalizationFromCard(original);
  const updatedForm: GuidedPersonalization = structuredClone(form);
  assert.deepEqual(form, {
    name: 'Maya', age: '31', city: 'Bristol', interests: ['books', 'old libraries'], about: 'Loves old libraries.',
    traits: [], personalityDetails: '', tone: '', messageLength: '', emojis: '', communicationDetails: 'Speaks gently.',
  });
  updatedForm.interests = ['Travel', 'old libraries', 'Custom hobby'];
  updatedForm.traits = ['Friendly', 'Curious'];
  updatedForm.personalityDetails = 'A little shy at first.';
  updatedForm.tone = 'warm'; updatedForm.messageLength = 'short'; updatedForm.emojis = 'sometimes';
  updatedForm.communicationDetails = 'Use informal jokes.';
  const saved = createErosCharacterFromGuidedPersonalization(updatedForm, original);
  assert.equal(saved.data.name, original.data.name);
  assert.equal(saved.data.tip_personality, original.data.tip_personality);
  assert.equal(saved.data.art_metadata.setting, 'modern');
  assert.deepEqual(saved.data.art_metadata.custom_extension, { keep: true });
  assert.match(String(saved.data.art_metadata.backstory), /Biography: Loves old libraries\./);
  assert.match(String(saved.data.art_metadata.backstory), /Profession: Librarian/);
  assert.deepEqual(saved.data.art_metadata.topics, ['Travel', 'old libraries', 'Custom hobby']);
  assert.match(String(saved.data.art_metadata.backstory), /Traits: Friendly, Curious/);
  assert.match(String(saved.data.art_metadata.backstory), /A little shy at first\./);
  assert.match(String(saved.data.art_metadata.speech_style), /Tone of voice: Warm & caring\./);
  assert.match(String(saved.data.art_metadata.speech_style), /Message length: Short\./);
  assert.match(String(saved.data.art_metadata.speech_style), /Emoji use: Sometimes\./);
  assert.match(saved.data.system_prompt, /A little shy at first\./);
  const reopened = guidedPersonalizationFromCard(saved);
  assert.deepEqual(reopened, updatedForm);
  const savedAgain = createErosCharacterFromGuidedPersonalization(reopened, saved);
  assert.deepEqual(savedAgain.data, saved.data);
});

test('guided personalization keeps legacy freeform personality and communication details visible', () => {
  const legacy = {
    spec: 'eros-character', spec_version: '1.1',
    data: { name: 'June', system_prompt: 'Keep my opening.', tip_personality: null, art_metadata: { backstory: 'Character: Thoughtful and observant.', speech_style: 'Warm and concise.', topics: ['ceramics'], unknown: 42 } },
  } as const;
  const guided = guidedPersonalizationFromCard(legacy);
  assert.equal(guided.personalityDetails, 'Thoughtful and observant.');
  assert.equal(guided.communicationDetails, 'Warm and concise.');
  const card = createErosCharacterFromGuidedPersonalization(guided, legacy);
  assert.equal(guidedPersonalizationFromCard(card).personalityDetails, 'Thoughtful and observant.');
  assert.equal(guidedPersonalizationFromCard(card).communicationDetails, 'Warm and concise.');
  assert.equal(card.data.art_metadata.unknown, 42);
  assert.match(card.data.system_prompt, /^Keep my opening\./);
});

test('authoring fields map to the official Eros Character v1.7.3 fields without adding facts', () => {
  const card = createErosCharacterFromAuthoring({
    name: 'Maya', age: '31', biography: 'Grew up near the coast.', character: 'Patient and observant.',
    communicationStyle: 'Warm, concise, and dryly funny.', interests: 'ceramics\nold libraries',
    habits: 'Keeps a paper planner', profession: 'Librarian', dailySchedule: 'Works weekday mornings', timezone: 'Europe/London',
  });

  assert.deepEqual(card, {
    spec: 'eros-character', spec_version: '1.7.3',
    data: {
      name: 'Maya',
      system_prompt: 'Use the native Eros Character fields as canon. Do not infer missing personal facts.\n\n[[GPOINT_PERSONA_CANON_V1]]\nCurrent canon for this character. If an earlier identity, biography, occupation, schedule, or personality statement above differs, use this section:\nName: Maya\nAge: 31\nProfession: Librarian\nDaily schedule: Works weekday mornings\nTimezone: Europe/London\nBiography: Grew up near the coast.\nCharacter: Patient and observant.\n[[/GPOINT_PERSONA_CANON_V1]]',
      tip_personality: null,
      art_metadata: {
        backstory: 'Biography: Grew up near the coast.\nProfession: Librarian\nDaily schedule: Works weekday mornings\nCharacter: Patient and observant.',
        age: 31, timezone: 'Europe/London',
        speech_style: 'Warm, concise, and dryly funny.',
        topics: ['ceramics', 'old libraries'],
        quirks: ['Keeps a paper planner'],
      },
    },
  });
});

test('optional details can be omitted and existing native fields remain intact when authoring edits are applied', () => {
  const base = {
    spec: 'eros-character', spec_version: '1.1',
    data: { name: 'Maya', system_prompt: 'Existing authored prompt.', tip_personality: 'Curious.', art_metadata: { backstory: 'Existing biography.', health: 'No health details provided.', setting: 'modern' } },
  } as const;
  const card = createErosCharacterFromAuthoring({ biography: 'A new confirmed fact.' }, base);
  assert.equal(card.data.name, 'Maya');
  assert.match(card.data.system_prompt, /^Existing authored prompt\./);
  assert.equal(card.data.tip_personality, 'Curious.');
  assert.equal(card.data.art_metadata.backstory, 'Biography: A new confirmed fact.');
  assert.equal(card.data.art_metadata.health, 'No health details provided.');
  assert.equal(card.data.art_metadata.setting, 'modern');
  assert.deepEqual(personaGenomeAuthoringFromCard(card), {
    name: 'Maya', age: '', biography: 'A new confirmed fact.', character: '',
    communicationStyle: '', interests: '', habits: '', profession: '', dailySchedule: '', timezone: '', gender: '', hometown: '', employed: '', outdoorsy: '',
    luckyColor: '', clothing: '', sugar: '', salty: '', spicy: '', hotpot: '', ice: '',
    milk_tea: '', traditional: '', loves_family: '', loves_money: '', fear_cold: '', fear_heat: '', narcissistic: '', cooking: '', empathy: '', carsick: '', avoidant: '', likes_butt: '', likes_chest: '', likes_legs: '', reading: '', bet: '', decorum: '', politics: '', gaming: '', love_animal: '', underwear: '', fighting: '', camping: '', lucky: '', cute: '', loves_stealing: '', funny: '', sea_activities: '', water: '', charity: '', tv: '', radio: '', jewelry: '', setting: 'modern', music_taste: '', species: '',
  });
});

test('legacy Genome backstory is retained as authored biography when optional fields are absent', () => {
  const base = {
    spec: 'eros-character', spec_version: '1.1',
    data: { name: 'Maya', system_prompt: 'Existing prompt.', tip_personality: 'Existing tip.', art_metadata: { backstory: 'Biography: A librarian who grew up in Bristol.\nAge: 32\nProfession: Librarian\nDaily schedule: Works mornings\nTimezone: Europe/London', topics: ['books'], habits: 'takes long walks' } },
  } as const;
  const form = personaGenomeAuthoringFromCard(base);
  assert.equal(form.biography, 'A librarian who grew up in Bristol.');
  assert.equal(form.age, '32');
  assert.equal(form.timezone, 'Europe/London');
  assert.equal(form.interests, 'books');
  assert.equal(form.habits, 'takes long walks');
  const saved = createErosCharacterFromAuthoring(form, base);
  assert.equal(saved.data.art_metadata.backstory, 'Biography: A librarian who grew up in Bristol.\nProfession: Librarian\nDaily schedule: Works mornings');
  assert.equal(saved.data.art_metadata.age, 32);
  assert.equal(saved.data.art_metadata.timezone, 'Europe/London');
  assert.equal(saved.data.tip_personality, 'Existing tip.');
  assert.deepEqual(saved.data.art_metadata.topics, ['books']);
  assert.deepEqual(saved.data.art_metadata.quirks, ['takes long walks']);
  assert.equal('habits' in saved.data.art_metadata, false);
  assert.equal(saved.data.system_prompt.includes('Age: 32'), true);
});


test('maps existing authoring fields to native Eros locations and preserves a user tip', () => {
  const base = {
    spec: 'eros-character', spec_version: '1.1',
    data: { name: 'Maya', system_prompt: 'You are Maya.', tip_personality: 'Keep replies warm.', art_metadata: { custom_extension: { keep: true }, setting: 'modern' } },
  } as const;
  const card = createErosCharacterFromAuthoring({
    name: 'Maya', age: '31', biography: 'Grew up in Bristol.', character: 'Thoughtful and curious.',
    communicationStyle: 'Warm and concise.', interests: 'ceramics\nold libraries', habits: 'Keeps a planner',
    profession: 'Librarian', dailySchedule: 'Works mornings', timezone: 'Europe/London',
    gender: 'female', hometown: 'Bristol', employed: 'full_time', outdoorsy: 'neutral',
  }, base);
  assert.equal(card.data.art_metadata.age, 31);
  assert.equal(card.data.art_metadata.timezone, 'Europe/London');
  assert.deepEqual(card.data.art_metadata.quirks, ['Keeps a planner']);
  assert.equal('habits' in card.data.art_metadata, false);
  assert.deepEqual(card.data.art_metadata.topics, ['ceramics', 'old libraries']);
  assert.equal(card.data.art_metadata.speech_style, 'Warm and concise.');
  assert.equal(card.data.art_metadata.gender, 'female');
  assert.equal(card.data.art_metadata.hometown, 'Bristol');
  assert.equal(card.data.art_metadata.employed, 'full_time');
  assert.equal(card.data.art_metadata.outdoorsy, 'neutral');
  assert.match(String(card.data.art_metadata.backstory), /Profession: Librarian/);
  assert.match(String(card.data.art_metadata.backstory), /Character: Thoughtful and curious\./);
  assert.match(card.data.system_prompt, /Thoughtful and curious\./);
  assert.equal(card.data.tip_personality, 'Keep replies warm.');
  assert.deepEqual(card.data.art_metadata.custom_extension, { keep: true });
});

test('round-trips native locations through form edits without changing genome identity or authored prompt text', () => {
  const initial = createErosCharacterFromAuthoring({
    name: 'Maya', age: '31', biography: 'Grew up in Bristol.', character: 'Thoughtful.',
    communicationStyle: 'Warm.', interests: 'ceramics', habits: 'Keeps a planner', profession: 'Librarian',
    dailySchedule: 'Works mornings', timezone: 'Europe/London', gender: 'female', hometown: 'Bristol', employed: 'full_time', outdoorsy: 'neutral',
  }, { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Authored opening.\n', tip_personality: 'Existing tip.', art_metadata: { custom_extension: 'preserve-me' } } });
  const reopened = personaGenomeAuthoringFromCard(initial);
  assert.equal(reopened.age, '31');
  assert.equal(reopened.timezone, 'Europe/London');
  assert.equal(reopened.habits, 'Keeps a planner');
  assert.equal(reopened.character, 'Thoughtful.');
  const edited = createErosCharacterFromAuthoring({ ...reopened, character: 'Thoughtful and playful.', biography: 'Grew up in Bristol; now works near the river.' }, initial);
  assert.equal(edited.data.name, initial.data.name);
  assert.equal(edited.data.tip_personality, 'Existing tip.');
  assert.match(edited.data.system_prompt, /Authored opening\./);
  assert.match(edited.data.system_prompt, /Thoughtful and playful\./);
  assert.doesNotMatch(edited.data.system_prompt, /Thoughtful\.(?! and playful)/);
  assert.deepEqual(edited.data.art_metadata.custom_extension, 'preserve-me');
  assert.equal(edited.data.art_metadata.hometown, 'Bristol');
  assert.equal(edited.data.art_metadata.employed, 'full_time');
  assert.equal(edited.data.art_metadata.outdoorsy, 'neutral');
  assert.match(String(edited.data.art_metadata.backstory), /Grew up in Bristol; now works near the river\./);
});

test('retains existing native facts when authoring omits them and only clears explicitly edited fields', () => {
  const base = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Authored.', tip_personality: 'Tip.', art_metadata: { age: 31, timezone: 'Europe/London', gender: 'female', hometown: 'Bristol', employed: 'full_time', outdoorsy: 'outdoor', quirks: ['Keeps a planner'], custom: 7 } } } as const;
  const unchanged = createErosCharacterFromAuthoring({ name: 'Maya' }, base);
  assert.deepEqual(unchanged.data.art_metadata, base.data.art_metadata);
  const edited = createErosCharacterFromAuthoring({ age: '', habits: '', gender: '' }, base);
  assert.equal('age' in edited.data.art_metadata, false);
  assert.equal('quirks' in edited.data.art_metadata, false);
  assert.equal('gender' in edited.data.art_metadata, false);
  assert.equal(edited.data.art_metadata.timezone, 'Europe/London');
  assert.equal(edited.data.art_metadata.hometown, 'Bristol');
  assert.equal(edited.data.art_metadata.employed, 'full_time');
  assert.equal(edited.data.art_metadata.outdoorsy, 'outdoor');
  assert.equal(edited.data.art_metadata.custom, 7);
  assert.equal(edited.data.tip_personality, 'Tip.');
});


test('rejects non-native age and life-setting enum values rather than writing unsupported Genome metadata', () => {
  const base = { name: 'Maya' };
  assert.throws(() => createErosCharacterFromAuthoring({ ...base, age: 'about thirty' }), /persona_genome_age_invalid/);
  assert.throws(() => createErosCharacterFromAuthoring({ ...base, employed: 'contractor' }), /persona_genome_employed_invalid/);
  assert.throws(() => createErosCharacterFromAuthoring({ ...base, outdoorsy: 'sometimes' }), /persona_genome_outdoorsy_invalid/);
});


test('does not rewrite legacy unsupported native values when another field is edited', () => {
  const base = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Authored.', tip_personality: null, art_metadata: { age: 'unknown', employed: 'contractor', outdoorsy: 'sometimes' } } } as const;
  const unchanged = createErosCharacterFromAuthoring(personaGenomeAuthoringFromCard(base), base);
  assert.equal(unchanged.data.art_metadata.age, 'unknown');
  assert.equal(unchanged.data.art_metadata.employed, 'contractor');
  assert.equal(unchanged.data.art_metadata.outdoorsy, 'sometimes');
  assert.throws(() => createErosCharacterFromAuthoring({ age: 'about thirty-three' }, base), /persona_genome_age_invalid/);
  assert.throws(() => createErosCharacterFromAuthoring({ employed: 'seasonal' }, base), /persona_genome_employed_invalid/);
});

test('v1.7.3 upgrades on save and round-trips native preferences without inventing facts', () => {
  const legacy = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Keep my voice.', tip_personality: 'Tip.', art_metadata: { custom: { keep: true }, hotpot: false } } } as const;
  const card = createErosCharacterFromAuthoring({ luckyColor: 'blue', clothing: 'Simple linen', sugar: 'true', salty: 'false', spicy: 'true', ice: 'false' }, legacy);
  assert.equal(card.spec_version, '1.7.3');
  assert.deepEqual(card.data.art_metadata, { custom: { keep: true }, hotpot: false, lucky_color: 'blue', clothing: 'Simple linen', sugar: true, salty: false, spicy: true, ice: false });
  assert.equal(card.data.system_prompt, legacy.data.system_prompt);
  assert.equal(card.data.tip_personality, 'Tip.');
  const form = personaGenomeAuthoringFromCard(card);
  assert.equal(form.hotpot, 'false');
  assert.equal(form.luckyColor, 'blue');
  assert.deepEqual(createErosCharacterFromAuthoring({ ...form, hotpot: '', luckyColor: '' }, card).data.art_metadata.custom, { keep: true });
  const cleared = createErosCharacterFromAuthoring({ hotpot: '', luckyColor: '' }, card);
  assert.equal('hotpot' in cleared.data.art_metadata, false);
  assert.equal('lucky_color' in cleared.data.art_metadata, false);
  assert.equal(cleared.data.art_metadata.ice, false);
  assert.throws(() => createErosCharacterFromAuthoring({ name: 'Maya', ice: 'maybe' }), /persona_genome_preference_invalid/);
});


test('all 22 new native keys and world/species round-trip, including explicit false', () => {
  const authored = {
    "milk_tea": "true",
    "traditional": "false",
    "loves_family": "true",
    "loves_money": "false",
    "fear_cold": "true",
    "fear_heat": "false",
    "narcissistic": "true",
    "cooking": "false",
    "empathy": "false",
    "carsick": "false",
    "avoidant": "false",
    "likes_butt": "false",
    "likes_chest": "true",
    "likes_legs": "false",
    "reading": "love",
    "bet": "love",
    "decorum": "love",
    "politics": "left",
    "gaming": "nintendo",
    "love_animal": "dog",
    "underwear": "love",
    "setting": "cyberpunk",
    "music_taste": "Jazz",
    "species": "angel"
  };
  const old = { spec: 'eros-character', spec_version: '1.4', data: { name: 'Maya', system_prompt: 'Keep my canon.', tip_personality: 'Tip.', art_metadata: { extension: { preserve: true } } } } as const;
  const card = createErosCharacterFromAuthoring(authored, old);
  assert.equal(card.spec_version, '1.7.3');
  assert.deepEqual(card.data.art_metadata, { extension: { preserve: true }, ...{
    "milk_tea": true,
    "traditional": false,
    "loves_family": true,
    "loves_money": false,
    "fear_cold": true,
    "fear_heat": false,
    "narcissistic": true,
    "cooking": false,
    "empathy": false,
    "carsick": false,
    "avoidant": false,
    "likes_butt": false,
    "likes_chest": true,
    "likes_legs": false,
    "reading": "love",
    "bet": "love",
    "decorum": "love",
    "politics": "left",
    "gaming": "nintendo",
    "love_animal": "dog",
    "underwear": "love",
    "setting": "cyberpunk",
    "music_taste": "Jazz",
    "species": "angel"
  } });
  const reopened = personaGenomeAuthoringFromCard(card);
  for (const key of Object.keys(authored) as Array<keyof typeof authored>) assert.equal(reopened[key], authored[key]);
  assert.equal(card.data.system_prompt, old.data.system_prompt);
  assert.equal(card.data.tip_personality, 'Tip.');
  const cleared = createErosCharacterFromAuthoring({ avoidant: '', empathy: '', setting: '', music_taste: '' }, card);
  for (const key of ['avoidant', 'empathy', 'setting', 'music_taste']) assert.equal(Object.hasOwn(cleared.data.art_metadata, key), false);
  assert.equal(cleared.data.art_metadata.cooking, card.data.art_metadata.cooking);
  assert.deepEqual(cleared.data.art_metadata.extension, { preserve: true });
});

test('v1.7.3 validates native choices, preserves unrecognized legacy values and keeps absent fields absent', () => {
  assert.deepEqual(EROS_CHARACTER_VERSIONS, ['1', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.6.1', '1.6.2', '1.7', '1.7.1', '1.7.2', '1.7.3']);
  assert.equal(EROS_GENOME_CHOICE_VALUES.setting.length, 82);
  assert.equal(new Set(EROS_GENOME_CHOICE_VALUES.setting).size, 82);
  assert.ok(EROS_GENOME_SPECIES.includes('half_demon_beast'));
  for (const setting of EROS_GENOME_CHOICE_VALUES.setting) {
    const card = createErosCharacterFromAuthoring({ name: 'Maya', setting });
    assert.equal(card.data.art_metadata.setting, setting);
  }
  for (const input of [{ empathy: 'maybe' }, { avoidant: 'secure' }, { reading: 'sometimes' }, { politics: 'unknown' }, { gaming: 'pc' }, { setting: 'unlisted' }]) {
    assert.throws(() => createErosCharacterFromAuthoring({ name: 'Maya', ...input }), /persona_genome_(preference|choice)_invalid/);
  }
  const old = { spec: 'eros-character', spec_version: '1.4', data: { name: 'Maya', system_prompt: 'Existing.', tip_personality: null, art_metadata: { setting: 'custom_legacy_world', gaming: 'unlisted', empathy: 'legacy', extra: 7 } } } as const;
  const saved = createErosCharacterFromAuthoring(personaGenomeAuthoringFromCard(old), old);
  assert.deepEqual(saved.data.art_metadata, old.data.art_metadata);
  const empty = createErosCharacterFromAuthoring({ name: 'Maya' });
  assert.deepEqual(empty.data.art_metadata, {});
});

test('v1.7.3 preserves old cards and native world defaults while authoring fighting and camping', () => {
  const legacy = { spec: 'eros-character', spec_version: '1.6.1', data: { name: 'Maya', system_prompt: 'Keep my canon.', tip_personality: null, art_metadata: { extension: { preserve: true }, loves_money: false, hygienic: false } } } as const;
  const card = createErosCharacterFromAuthoring({ setting: 'boom_years', fighting: 'dislike', camping: 'love' }, legacy);
  assert.equal(card.spec_version, '1.7.3');
  assert.deepEqual(card.data.art_metadata, { ...legacy.data.art_metadata, setting: 'boom_years', fighting: 'dislike', camping: 'love' });
  assert.equal(card.data.system_prompt, legacy.data.system_prompt);
  const reopened = personaGenomeAuthoringFromCard(card);
  assert.equal(reopened.fighting, 'dislike');
  assert.equal(reopened.camping, 'love');
  const cleared = createErosCharacterFromAuthoring({ fighting: '', camping: '' }, card);
  assert.equal(Object.hasOwn(cleared.data.art_metadata, 'fighting'), false);
  assert.equal(Object.hasOwn(cleared.data.art_metadata, 'camping'), false);
  assert.deepEqual(createErosCharacterFromAuthoring({ name: 'Maya', setting: 'outbreak' }).data.art_metadata, { setting: 'outbreak' });
  assert.throws(() => createErosCharacterFromAuthoring({ name: 'Maya', fighting: 'unknown' }), /persona_genome_choice_invalid/);
  assert.throws(() => createErosCharacterFromAuthoring({ name: 'Maya', camping: 'unknown' }), /persona_genome_choice_invalid/);
});

test('v1.7.3 round-trips composite worlds and native preference values without inference', () => {
  const card = createErosCharacterFromAuthoring({ name: 'Maya', setting: ['shang', 'ancient', 'nature'], lucky: 'false', cute: 'true', loves_stealing: 'false', funny: 'true', sea_activities: 'love', water: 'dislike', charity: 'neutral', tv: 'love', radio: 'dislike', jewelry: 'neutral' });
  assert.deepEqual(card.data.art_metadata, { setting: ['shang', 'ancient', 'nature'], lucky: false, cute: true, loves_stealing: false, funny: true, sea_activities: 'love', water: 'dislike', charity: 'neutral', tv: 'love', radio: 'dislike', jewelry: 'neutral' });
  const reopened = personaGenomeAuthoringFromCard(card);
  assert.deepEqual(reopened.setting, ['shang', 'ancient', 'nature']);
  assert.equal(reopened.lucky, 'false');
  assert.deepEqual(createErosCharacterFromAuthoring(reopened, card).data.art_metadata, card.data.art_metadata);
  assert.equal(Object.hasOwn(createErosCharacterFromAuthoring({ setting: [] }, card).data.art_metadata, 'setting'), false);
  for (const setting of [['modern', 'modern'], ['not_a_world'], ['modern', 'monster_trainer', 'industrial_revolution', 'communist_utopia', 'dream', 'wartime_spy'], ['ancient', 'unclothed', 'technocracy', 'alien_arrival', 'uncanny_powers', 'artists', 'philosophers', 'economists', 'eternal_night']]) {
    assert.throws(() => createErosCharacterFromAuthoring({ name: 'Maya', setting }), /persona_genome_choice_invalid/);
  }
  const legacy = { ...card, spec_version: '1.6.2' as const, data: { ...card.data, art_metadata: { setting: ['custom_unknown', 'modern'], custom: 1 } } };
  assert.deepEqual(createErosCharacterFromAuthoring(personaGenomeAuthoringFromCard(legacy), legacy).data.art_metadata, legacy.data.art_metadata);
});
