import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { erosGenomeIdentityFor, parseErosGenomeCard } from './eros-adapter.js';
import { enqueueErosGenomeProvisioning } from './eros-genome-provisioning.js';

type RecoveryInput = { creatorId: string; genomeId: string; expectedTitle: string; card: unknown };

/** Privileged, explicitly invoked legacy import. Never exposed as an HTTP endpoint.
 * Supply the exact original native card from a verified read-only Eros export.
 * This restores the missing local source and queues the ordinary name sync;
 * it never creates or replaces a Genome, Instance, Session or relationship.
 */
export async function restoreLegacyErosGenomeCard(db: PrismaClient, input: RecoveryInput) {
  if (!input || typeof input.creatorId !== 'string' || typeof input.genomeId !== 'string' ||
      typeof input.expectedTitle !== 'string' || !input.expectedTitle.trim() ||
      input.genomeId !== erosGenomeIdentityFor(input.creatorId)) throw new Error('recovery_identity_invalid');
  const card = parseErosGenomeCard(input.card);
  if (!isDeepStrictEqual(card, input.card)) throw new Error('recovery_card_not_exact');
  const renamed = { ...card, data: { ...card.data, name: input.expectedTitle.trim().slice(0, 160) } };
  return db.$transaction(async tx => {
    const creator = await tx.creator.findUnique({
      where: { id: input.creatorId },
      select: { displayName: true, profile: { select: { erosGenomeId: true, personaGenomeJson: true, isTestPersona: true } },
        telegramChannel: { select: { status: true, title: true } } },
    });
    if (!creator?.profile || creator.profile.isTestPersona || creator.profile.erosGenomeId !== input.genomeId ||
        creator.telegramChannel?.status !== 'CONNECTED' || creator.telegramChannel.title !== input.expectedTitle ||
        creator.displayName !== input.expectedTitle) throw new Error('recovery_target_changed');
    if (creator.profile.personaGenomeJson) {
      const current = parseErosGenomeCard(JSON.parse(creator.profile.personaGenomeJson));
      if (isDeepStrictEqual(current, card) || isDeepStrictEqual(current, renamed)) return 'ALREADY_RECOVERED' as const;
      throw new Error('recovery_existing_card_conflict');
    }
    const saved = await tx.creatorProfile.updateMany({
      where: { creatorId: input.creatorId, erosGenomeId: input.genomeId, isTestPersona: false,
        personaGenomeJson: creator.profile.personaGenomeJson,
        creator: { displayName: input.expectedTitle, telegramChannel: { is: { status: 'CONNECTED', title: input.expectedTitle } } } },
      data: { personaGenomeJson: JSON.stringify(card) },
    });
    if (saved.count !== 1) throw new Error('recovery_target_changed');
    await enqueueErosGenomeProvisioning(tx, input.creatorId, true);
    return 'RECOVERY_QUEUED' as const;
  });
}

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--restore-verified-original') throw new Error('recovery_explicit_command_required');
  const raw = readFileSync(0, 'utf8');
  if (Buffer.byteLength(raw, 'utf8') > 128 * 1024) throw new Error('recovery_input_too_large');
  const db = new PrismaClient();
  try {
    console.log(await restoreLegacyErosGenomeCard(db, JSON.parse(raw)));
  } finally { await db.$disconnect(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => { console.error('LEGACY_GENOME_RECOVERY_FAILED'); process.exitCode = 1; });
}
