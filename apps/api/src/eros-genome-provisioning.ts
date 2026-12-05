import { randomUUID } from 'node:crypto';
import { createErosEngineClient, erosGenomeCardFor, erosGenomeIdentityFor, ErosAdapterError, parseErosGenomeCard } from './eros-adapter.js';

let prismaClient: ProvisioningDb | undefined;
const LEASE_MS = 120_000;
const TICK_MS = 30_000;
const MAX_BACKFILL_PER_TICK = 100;

type ProvisioningJob = {
  creatorId: string;
  genomeId: string;
  syncRequested: boolean;
  attempts: number;
  generation: number;
  leaseToken: string;
};

type ProvisioningDb = any;

export async function enqueueErosGenomeProvisioning(db: ProvisioningDb, creatorId: string, syncRequested = false): Promise<void> {
  const profile = await db.creatorProfile.findUnique({ where: { creatorId }, select: { erosGenomeId: true } });
  const genomeId = erosGenomeIdentityFor(creatorId);
  if (profile?.erosGenomeId && (!syncRequested || profile.erosGenomeId !== genomeId)) return;
  await db.erosGenomeProvisioningJob.upsert({
    where: { creatorId },
    create: { creatorId, genomeId, syncRequested },
    update: syncRequested
      ? { generation: { increment: 1 }, nextAttemptAt: new Date(), syncRequested: true }
      : {},
  });
}

export function erosGenomeNameNeedsSync(personaGenomeJson: string | null | undefined, displayName: string): boolean {
  if (!personaGenomeJson) return true;
  try {
    const savedName = parseErosGenomeCard(JSON.parse(personaGenomeJson)).data.name;
    return savedName !== displayName.trim().slice(0, 160);
  } catch {
    return true;
  }
}

async function claimNextJob(db: ProvisioningDb, onlyCreatorId?: string): Promise<ProvisioningJob | null> {
  const token = randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + LEASE_MS);
  const selector = onlyCreatorId === undefined ? '' : 'AND job."creatorId" = $3';
  const values = onlyCreatorId === undefined ? [token, expires] : [token, expires, onlyCreatorId];
  const creatorParam = onlyCreatorId === undefined ? '' : '$3';
  const rows = await db.$queryRawUnsafe(
    `WITH candidate AS (
       SELECT job."creatorId" FROM "ErosGenomeProvisioningJob" AS job
       WHERE job."nextAttemptAt" <= now()
         AND (job."leaseExpiresAt" IS NULL OR job."leaseExpiresAt" <= now())
         ${selector}
       ORDER BY job."nextAttemptAt", job."createdAt"
       LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE "ErosGenomeProvisioningJob" AS job
       SET "leaseToken" = $1::uuid, "leaseExpiresAt" = $2, "updatedAt" = now()
       FROM candidate WHERE job."creatorId" = candidate."creatorId"
       ${onlyCreatorId === undefined ? '' : `AND job."creatorId" = ${creatorParam}`}
       RETURNING job."creatorId", job."genomeId"::text, job."syncRequested", job."attempts", job."generation", job."leaseToken"::text`,
    ...values,
  ) as Array<ProvisioningJob>;
  return rows[0] ?? null;
}

function safeErrorCode(error: unknown): string {
  if (error instanceof ErosAdapterError && /^[a-z0-9_-]{1,64}$/.test(error.code)) return error.code;
  return 'provisioning_failed';
}

async function rescheduleJob(db: ProvisioningDb, job: ProvisioningJob, error: unknown): Promise<void> {
  const delayMs = Math.min(60 * 60_000, 30_000 * (2 ** Math.min(job.attempts, 7)));
  const rescheduled = await db.erosGenomeProvisioningJob.updateMany({
    where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation },
    data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + delayMs), leaseToken: null, leaseExpiresAt: null, lastErrorCode: safeErrorCode(error) },
  });
  if (rescheduled.count !== 1) {
    // A newer generation may have inherited this lease while the Eros request
    // was in flight. Release only our token; never reschedule that new job.
    await db.erosGenomeProvisioningJob.updateMany({
      where: { creatorId: job.creatorId, leaseToken: job.leaseToken },
      data: { leaseToken: null, leaseExpiresAt: null },
    });
  }
}

export async function runErosGenomeProvisioningOnce(
  db: ProvisioningDb,
  client = createErosEngineClient(),
  onlyCreatorId?: string,
): Promise<'IDLE' | 'READY' | 'RETRY'> {
  const job = await claimNextJob(db, onlyCreatorId);
  if (!job) return 'IDLE';
  try {
    const creator = await db.creator.findUnique({
      where: { id: job.creatorId },
      include: { profile: true, telegramChannel: { select: { status: true } } },
    });
    if (!creator || (!creator.profile?.isTestPersona && creator.telegramChannel?.status !== 'CONNECTED') || !creator.profile) {
      await db.erosGenomeProvisioningJob.deleteMany({ where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation } });
      return 'IDLE';
    }
    const storedGenomeId = creator.profile.erosGenomeId as string | null;
    if (storedGenomeId && storedGenomeId !== job.genomeId) {
      // Existing mapped personas belong to older/approved identity flows; never replace them.
      await db.erosGenomeProvisioningJob.deleteMany({ where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation } });
      return 'READY';
    }
    if (!client) throw new ErosAdapterError('eros_not_configured');
    const personaGenomeJsonSnapshot = creator.profile.personaGenomeJson as string | null;
    if (storedGenomeId && !personaGenomeJsonSnapshot) {
      // PUT replaces the full Eros card and stock Eros has no Genome read API.
      // Do not replace an existing personality with a generated default card.
      throw new ErosAdapterError('eros_genome_card_missing', 409);
    }
    const savedCard = personaGenomeJsonSnapshot
      ? parseErosGenomeCard(JSON.parse(personaGenomeJsonSnapshot))
      : erosGenomeCardFor(creator.displayName);
    const card = creator.telegramChannel?.status === 'CONNECTED'
      ? { ...savedCard, data: { ...savedCard.data, name: creator.displayName.trim().slice(0, 160) } }
      : savedCard;
    if (storedGenomeId && job.syncRequested) await client.updateGenome(job.genomeId, card);
    else if (!storedGenomeId) await client.createGenome(job.genomeId, card);
    const finalized = await db.$transaction(async (tx: ProvisioningDb) => {
      const currentJob = await tx.erosGenomeProvisioningJob.updateMany({
        where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation },
        data: { updatedAt: new Date() },
      });
      if (currentJob.count !== 1) {
        // enqueue may advance generation while retaining this worker's lease.
        // Release only if the token is still ours; a newer claimant is untouched.
        await tx.erosGenomeProvisioningJob.updateMany({
          where: { creatorId: job.creatorId, leaseToken: job.leaseToken },
          data: { leaseToken: null, leaseExpiresAt: null },
        });
        return false;
      }
      const saved = await tx.creatorProfile.updateMany({
        where: { creatorId: job.creatorId, erosGenomeId: storedGenomeId, personaGenomeJson: personaGenomeJsonSnapshot },
        data: { ...(storedGenomeId ? {} : { erosGenomeId: job.genomeId }), personaGenomeJson: JSON.stringify(card) },
      });
      if (saved.count !== 1) {
        await tx.erosGenomeProvisioningJob.updateMany({
          where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation },
          data: { generation: { increment: 1 }, nextAttemptAt: new Date(), leaseToken: null, leaseExpiresAt: null, lastErrorCode: 'persona_card_changed' },
        });
        return false;
      }
      const deleted = await tx.erosGenomeProvisioningJob.deleteMany({ where: { creatorId: job.creatorId, leaseToken: job.leaseToken, generation: job.generation } });
      if (deleted.count !== 1) throw new ErosAdapterError('eros_genome_mapping_conflict', 409);
      return true;
    });
    return finalized ? 'READY' : 'RETRY';
  } catch (error) {
    await rescheduleJob(db, job, error);
    return 'RETRY';
  }
}

async function backfillConnectedCreators(db: ProvisioningDb): Promise<void> {
  const profiles = await db.creatorProfile.findMany({
    where: { erosGenomeId: null, creator: { telegramChannel: { is: { status: 'CONNECTED' } } } },
    select: { creatorId: true }, take: MAX_BACKFILL_PER_TICK, orderBy: { creatorId: 'asc' },
  });
  for (const { creatorId } of profiles) await enqueueErosGenomeProvisioning(db, creatorId);
}

async function productionDb(): Promise<ProvisioningDb> {
  if (!prismaClient) {
    const { PrismaClient } = await import('@prisma/client');
    prismaClient = new PrismaClient();
  }
  return prismaClient;
}

export async function runErosGenomeProvisioningTick(database?: ProvisioningDb): Promise<void> {
  const db = database ?? await productionDb();
  await backfillConnectedCreators(db);
  await runErosGenomeProvisioningOnce(db);
}

export async function erosGenomeProvisioningState(db: ProvisioningDb, creatorId: string): Promise<'READY' | 'PENDING'> {
  const profile = await db.creatorProfile.findUnique({ where: { creatorId }, select: { erosGenomeId: true } });
  if (profile?.erosGenomeId) return 'READY';
  await enqueueErosGenomeProvisioning(db, creatorId);
  return 'PENDING';
}

export function startErosGenomeProvisioning(): () => void {
  const timer = setInterval(() => { void runErosGenomeProvisioningTick().catch(() => undefined); }, TICK_MS);
  timer.unref();
  void runErosGenomeProvisioningTick().catch(() => undefined);
  return () => clearInterval(timer);
}
