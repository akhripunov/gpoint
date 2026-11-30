import assert from 'node:assert/strict';
import test from 'node:test';
import { createErosCharacterFromAuthoring, personaGenomeAuthoringFromCard } from '../src/index.js';

test('authoring fields map to the official Eros Character v1.1 fields without adding facts', () => {
  const card = createErosCharacterFromAuthoring({
    name: 'Maya', age: '31', biography: 'Grew up near the coast.', character: 'Patient and observant.',
    communicationStyle: 'Warm, concise, and dryly funny.', interests: 'ceramics\nold libraries',
    habits: 'Keeps a paper planner', profession: 'Librarian', dailySchedule: 'Works weekday mornings', timezone: 'Europe/London',
  });

  assert.deepEqual(card, {
    spec: 'eros-character', spec_version: '1.1',
    data: {
      name: 'Maya',
      system_prompt: 'Use the authored Character details in this card as canon. Do not infer missing personal facts.',
      tip_personality: 'Patient and observant.',
      art_metadata: {
        backstory: 'Biography: Grew up near the coast.\nAge: 31\nProfession: Librarian\nDaily schedule: Works weekday mornings\nTimezone: Europe/London',
        speech_style: 'Warm, concise, and dryly funny.',
        topics: ['ceramics', 'old libraries'],
        habits: ['Keeps a paper planner'],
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
  assert.equal(card.data.system_prompt, 'Existing authored prompt.');
  assert.equal(card.data.tip_personality, 'Curious.');
  assert.equal(card.data.art_metadata.backstory, 'Biography: A new confirmed fact.');
  assert.equal(card.data.art_metadata.health, 'No health details provided.');
  assert.equal(card.data.art_metadata.setting, 'modern');
  assert.deepEqual(personaGenomeAuthoringFromCard(card), {
    name: 'Maya', age: '', biography: 'A new confirmed fact.', character: 'Curious.',
    communicationStyle: '', interests: '', habits: '', profession: '', dailySchedule: '', timezone: '',
  });
});

test('legacy Genome backstory is retained as authored biography when optional fields are absent', () => {
  const base = {
    spec: 'eros-character', spec_version: '1.1',
    data: { name: 'Maya', system_prompt: 'Existing prompt.', tip_personality: null, art_metadata: { backstory: 'A librarian who grew up in Bristol.', topics: ['books'], habits: 'takes long walks' } },
  } as const;
  const form = personaGenomeAuthoringFromCard(base);
  assert.equal(form.biography, 'A librarian who grew up in Bristol.');
  assert.equal(form.interests, 'books');
  assert.equal(form.habits, 'takes long walks');
  const saved = createErosCharacterFromAuthoring(form, base);
  assert.equal(saved.data.art_metadata.backstory, 'Biography: A librarian who grew up in Bristol.');
  assert.deepEqual(saved.data.art_metadata.topics, ['books']);
  assert.deepEqual(saved.data.art_metadata.habits, ['takes long walks']);
});
