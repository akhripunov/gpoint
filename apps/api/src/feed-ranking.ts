import { boundedAffinity, diversifyCandidates, PERSONALIZATION_EVENT_WEIGHTS, personalizedScore, recencyDecay } from './discovery-ranking.js';

type Event = { eventType: string; createdAt: Date | string };
type Candidate = {
  id: string;
  tagsJson: string;
  globalScore: number | bigint;
  impressions: number | bigint;
  opens: number | bigint;
  events: Event[];
  eventMultiplicity: number;
};

function tagsFromJson(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String).map(x => x.trim().toLowerCase()).filter(Boolean) : [];
  } catch { return []; }
}

/** Preserve the legacy join's event weighting without materializing its repeated rows. */
export function rankForYouCandidates<T extends Candidate>(input: T[], blocked: Set<string>, hidden: Set<string>, now = Date.now(), limit = Infinity) {
  const eligible = input.filter(c => !blocked.has(c.id) && !hidden.has('CREATOR:' + c.id));
  const tagWeights = new Map<string, number>();
  const prepared = eligible.map(c => ({ ...c, tags: tagsFromJson(c.tagsJson) }));
  const eventWeight = (e: Event) => (PERSONALIZATION_EVENT_WEIGHTS[e.eventType] ?? 0)
    * recencyDecay((now - new Date(e.createdAt).getTime()) / 86400000);
  for (const creator of prepared) {
    for (const event of creator.events) {
      const weight = eventWeight(event) * creator.eventMultiplicity;
      for (const tag of creator.tags) tagWeights.set(tag, (tagWeights.get(tag) ?? 0) + weight);
    }
  }
  const ranked = prepared.map(c => {
    const affinity = boundedAffinity(c.events.reduce((sum, e) => sum + eventWeight(e) * c.eventMultiplicity, 0));
    const tagAffinity = Math.min(4, c.tags.reduce((sum, tag) => sum + (tagWeights.get(tag) ?? 0) * 0.1, 0));
    const seenPenalty = Number(c.impressions) >= 3 && Number(c.opens) === 0 ? Math.min(4, Number(c.impressions) * 0.25) : 0;
    return { ...c, score: personalizedScore(Number(c.globalScore), affinity, tagAffinity, seenPenalty, affinity < 1 ? 2 : 0) };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return diversifyCandidates(ranked.map(c => ({ ...c, creatorId: c.id })), 5, limit);
}
