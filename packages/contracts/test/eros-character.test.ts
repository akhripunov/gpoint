import assert from 'node:assert/strict';
import test from 'node:test';
import { createErosCharacterFromAuthoring, personaGenomeAuthoringFromCard } from '../src/index.js';

test('authoring fields map to the official Eros Character v1.4 fields without adding facts', () => {
  const card = createErosCharacterFromAuthoring({
    name: 'Maya', age: '31', biography: 'Grew up near the coast.', character: 'Patient and observant.',
    communicationStyle: 'Warm, concise, and dryly funny.', interests: 'ceramics\nold libraries',
    habits: 'Keeps a paper planner', profession: 'Librarian', dailySchedule: 'Works weekday mornings', timezone: 'Europe/London',
  });

  assert.deepEqual(card, {
    spec: 'eros-character', spec_version: '1.4',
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

test('v1.4 upgrades on save and round-trips native preferences without inventing facts', () => {
  const legacy = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Maya', system_prompt: 'Keep my voice.', tip_personality: 'Tip.', art_metadata: { custom: { keep: true }, hotpot: false } } } as const;
  const card = createErosCharacterFromAuthoring({ luckyColor: 'blue', clothing: 'Simple linen', sugar: 'true', salty: 'false', spicy: 'true', ice: 'false' }, legacy);
  assert.equal(card.spec_version, '1.4');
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
