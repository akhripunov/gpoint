import { createHash, randomInt } from 'node:crypto';

// Curated, gender-neutral building blocks. The Cartesian product provides a
// large deterministic-cost name space without sending profile data to a model.
export const IDENTITY_ADJECTIVES = `Amber Ancient Arctic Astral Autumn Azure Balanced Beryl Beyond Blazing Blissful Blue Brave Bright Brilliant Calm Celestial Centered Charming Clear Cloudless Cosmic Crimson Crystal Daring Dawn Deep Delicate Distant Dreaming Dusk Earthbound Eastern Electric Elegant Ember Emerald Enchanted Endless Ethereal Everlasting Fabled Fair Faraway Fearless Feathered Fernlike Fierce Fiery Fine First Floating Floral Flowing Focused Forest Fragrant Free Fresh Frosted Full Gallant Gentle Gilded Glacial Glimmering Glorious Golden Graceful Grand Grateful Green Growing Guiding Haloed Harmonious Hazy Heartfelt Hidden High Hollow Honest Hopeful Hushed Illustrious Imaginative Immortal Indigo Infinite Inner Inspired Ivory Jade Jolly Joyful Jubilant Kind Kindred Knowing Lapis Last Laughing Lavender Legendary Luminous Lunar Lush Lyrical Magic Majestic Marble Meadow Mellow Merry Midnight Mild Misty Modern Moonlit Morning Mountain Mysterious Mystic Natural Near Noble Nocturnal Northern Nurturing Oceanic Open Opal Orange Orchid Original Peaceful Pearl Perfect Perpetual Personal Petal Plain Pleasant Polished Positive Powerful Precious Pristine Pure Quiet Radiant Rainy Rare Refined Regal Remote Resilient Reverent Rich Rising Riverine Rocky Rosy Royal Ruby Sacred Sage Saffron Sapphire Scarlet Secluded Secret Serene Shaded Shining Silent Silver Simple Sincere Singing Skyward Sleek Sleeping Slow Small Smiling Smooth Snowy Soft Solar Solemn Soulful Southern Sparkling Special Spirited Splendid Starry Steady Sterling Still Sturdy Subtle Summer Sunny Superb Sweet Swift Tender Thankful Thoughtful Thundering Timeless Tranquil True Twilight Unbroken Uncommon Unfading United Unknown Unseen Unshaken Untamed Upbeat Valiant Vast Velvet Verdant Vibrant Victorious Vivid Warm Watermarked Welcoming Western Whimsical Whispering Whole Wild Willing Windy Winsome Wise Wistful Wondrous Wonderful Wooded Worthy Yearning Yellow Young Zealous Zenith`.split(' ');

export const IDENTITY_NOUNS = `Aerie Afterglow Alcove Alpenglow Amber Arc Aria Arrival Atelier Aurora Axis Balcony Bay Beacon Bell Birdsong Bloom Bluebird Bluehour Blueprint Breeze Brook Canyon Candle Canopy Canvas Cascade Cathedral Cavern Celeste Chamber Charm Citadel Clarity Cloud Coast Comet Compass Constellation Contour Cove Cradle Crest Crossing Crown Current Dapple Daybreak Decanter Deepwell Delta Den Dewdrop Diamond Diorama Discovery Distant Star Domain Drift Dune Echo Eden Elm Emblem Embrace Emerald Enclave Enigma Epiphany Equinox Escape Estuary Evening Everglade Evergreen Expanse Expedition Fable Falcon Fern Field Firefly Fjord Flame Flourish Flower Focus Folio Forest Fountain Fresco Frost Garden Gateway Gem Genesis Glade Gleam Glimmer Globe Glow Grotto Grove Guardian Gully Harbor Harmony Haven Hearth Heliograph Heritage Hideaway Highland Horizon House Hush Icicle Idea Imprint Infinity Inlet Insight Island Jasmine Journey Jubilee Juniper Kaleidoscope Keepsake Kingdom Knoll Lagoon Landmark Lantern Laurel Leaf Legend Letter Light Lighthouse Lilac Lily Lilt Locket Loom Lotus Lucent Lyric Madrigal Magnolia Map Meadow Memory Meridian Message Metropolis Midway Mirage Mission Mist Moment Monolith Moon Mountain Muse Museum Mystery Myth Nebula Nectar Nest Nightingale Nimbus Oasis Obelisk Observatory Ocean Odyssey Offering Olive Opal Orchard Origin Outpost Overlook Page Pavilion Peace Pebble Peninsula Perennial Petal Phoenix Picture Pine Planet Plateau Portal Prairie Presence Prism Promise Province Pulse Quay Quest Quiet Quill Raindrop Rainbow Realm Reflection Retreat Reunion Reverie Ridge Ripple River Road Rose Rosette Route Sanctuary Sandstone Sapphire Satellite Savanna Scarlet Season Seashore Secret Sequoia Serenity Shelter Shoreline Signal Silhouette Silver Sky Skylark Solace Solarium Song Spark Spectrum Sphere Spindle Spirit Spring Starlight State Stone Story Stream Summer Summit Sunrise Sunset Symbol Symphony Tale Tapestry Temple Thicket Thistle Threshold Tide Timber Token Topaz Torch Tranquility Treasure Tree Triumph Twilight Universe Upland Valley Velvet Venture Veranda Verse Vista Voice Voyage Waterfall Wayfarer Welcome Whisper Wilderness Willow Window Wing Winter Wonder Woodland World Wreath Zenith`.split(' ');

const RESERVED_TERMS = new Set([
  'admin', 'administrator', 'api', 'bot', 'gpoint', 'help', 'official',
  'moderator', 'root', 'security', 'staff', 'support', 'system', 'telegram',
]);
const BLOCKED_TERMS = new Set([
  'asshole', 'bastard', 'bitch', 'cunt', 'fuck', 'hitler', 'nazi', 'shit',
]);
const tokenPattern = /[\p{L}\p{N}]+/gu;

export type IdentityNameError = 'invalid_display_name' | 'reserved_display_name' | 'blocked_display_name' | 'invalid_username' | 'reserved_username' | 'blocked_username';
export class IdentityValidationError extends Error {
  constructor(readonly code: IdentityNameError) { super(code); }
}

export function normalizeDisplayName(input: unknown): string {
  if (typeof input !== 'string') throw new IdentityValidationError('invalid_display_name');
  const value = input.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if ([...value].length < 2 || [...value].length > 40 || !/^[\p{L}\p{M}][\p{L}\p{M} .’'-]*[\p{L}\p{M}]$/u.test(value)) {
    throw new IdentityValidationError('invalid_display_name');
  }
  const tokens = [...value.matchAll(tokenPattern)].map((match) => match[0].toLocaleLowerCase('en'));
  if (tokens.join('').startsWith('gpoint') || tokens.some((token) => RESERVED_TERMS.has(token))) throw new IdentityValidationError('reserved_display_name');
  if (tokens.some((token) => BLOCKED_TERMS.has(token))) throw new IdentityValidationError('blocked_display_name');
  return value;
}

export function normalizePublicUsername(input: unknown): string {
  if (typeof input !== 'string') throw new IdentityValidationError('invalid_username');
  const value = input.trim().replace(/^@/u, '').toLowerCase();
  if (value.length < 3 || value.length > 32 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) {
    throw new IdentityValidationError('invalid_username');
  }
  const tokens = value.split('-');
  if (tokens.join('').startsWith('gpoint') || tokens.some((token) => RESERVED_TERMS.has(token))) throw new IdentityValidationError('reserved_username');
  if (tokens.some((token) => BLOCKED_TERMS.has(token))) throw new IdentityValidationError('blocked_username');
  return value;
}

export function initialsForDisplayName(name: string): string {
  return name.trim().split(/\s+/u).slice(0, 2).map((part) => [...part][0] ?? '').join('').toLocaleUpperCase('en');
}

export function stableAvatarColor(userId: string): number {
  return createHash('sha256').update(userId).digest().readUInt16BE(0) % 4;
}

function slugPart(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
}

export function generatedIdentityName(random = randomInt): { displayName: string; username: string } {
  const adjective = IDENTITY_ADJECTIVES[random(IDENTITY_ADJECTIVES.length)];
  const noun = IDENTITY_NOUNS[random(IDENTITY_NOUNS.length)];
  const displayName = `${adjective} ${noun}`;
  const suffix = String(random(10_000)).padStart(4, '0');
  return { displayName, username: `${slugPart(adjective)}-${slugPart(noun)}-${suffix}` };
}

export function generatedUsernameForName(displayName: string, random = randomInt): string {
  const stem = slugPart(displayName) || 'gpoint-member';
  const suffix = String(random(10_000)).padStart(4, '0');
  return `${stem.slice(0, 27).replace(/-+$/u, '')}-${suffix}`;
}

type IdentityRecord = { id: string; publicDisplayName: string | null; publicUsername: string | null };
type IdentityStore = { user: {
  findUnique(args: { where: { id: string }; select: { id: true; publicDisplayName: true; publicUsername: true } }): Promise<IdentityRecord | null>;
  updateMany(args: { where: { id: string; publicDisplayName: string | null; publicUsername: string | null }; data: { publicDisplayName: string; publicUsername: string } }): Promise<{ count: number }>;
} };
export type PublicIdentityDTO = { displayName: string; username: string; initials: string; avatarColor: number };

export async function ensurePublicIdentity(store: IdentityStore, userId: string, random = randomInt): Promise<PublicIdentityDTO> {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const user = await store.user.findUnique({ where: { id: userId }, select: { id: true, publicDisplayName: true, publicUsername: true } });
    if (!user) throw new Error('identity_user_not_found');
    if (user.publicDisplayName && user.publicUsername) {
      return { displayName: user.publicDisplayName, username: user.publicUsername, initials: initialsForDisplayName(user.publicDisplayName), avatarColor: stableAvatarColor(user.id) };
    }
    const generated = generatedIdentityName(random);
    const displayName = user.publicDisplayName ?? generated.displayName;
    const username = user.publicUsername ?? (user.publicDisplayName ? generatedUsernameForName(displayName, random) : generated.username);
    try {
      const updated = await store.user.updateMany({
        where: { id: user.id, publicDisplayName: user.publicDisplayName, publicUsername: user.publicUsername },
        data: { publicDisplayName: displayName, publicUsername: username },
      });
      if (updated.count) continue;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002' && !user.publicUsername) continue;
      throw error;
    }
  }
  throw new Error('identity_assignment_retry_exhausted');
}

export function isIdentityUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002');
}
