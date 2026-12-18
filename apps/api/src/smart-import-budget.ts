import type { Prisma } from '@prisma/client';

const EVENT = 'SMART_IMPORT_AI_COST';
/** A durable reservation precedes every paid call. Unknown outcomes keep the
 * entire reservation and are never automatically retried. */
export async function reserveImportCall(tx: Prisma.TransactionClient, jobId: string, attempt: number, max: number, daily: number, batch: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319215)`;
  await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "id" = ${jobId} FOR UPDATE`;
  const job = await tx.smartImportJob.findFirst({ where: { id: jobId, state: 'PROCESSING', attempts: attempt, leaseUntil: { gt: new Date() } } });
  if (!job) throw Error('import lease lost');
  if (!(Number.isFinite(max) && max > 0 && Number.isFinite(daily) && daily >= max)) throw Error('invalid budget');
  const day = new Date().toISOString().slice(0, 10);
  const start = new Date(day + 'T00:00:00Z');
  const events = await tx.productEvent.findMany({ where: { eventType: EVENT, createdAt: { gte: start } }, select: { metadataJson: true } });
  const legacy = await tx.smartImportJob.findMany({ where: { usage: { path: ['day'], equals: day } }, select: { usage: true } });
  const spent = events.reduce((n, e) => n + Number((e.metadataJson as any)?.reserved ?? 0), 0)
    + legacy.reduce((n, e) => n + ((e.usage as any)?.ledger ? 0 : Number((e.usage as any)?.reserved ?? 0)), 0);
  if (!Number.isFinite(spent) || spent + max > daily) return null;
  const event = await tx.productEvent.create({ data: { eventType: EVENT, entityType: 'SMART_IMPORT_JOB', entityId: jobId,
    metadataJson: { day, batch, reserved: max, state: 'RESERVED' } } });
  await tx.smartImportJob.update({ where: { id: jobId }, data: { usage: { day, ledger: true, attempted: true, eventId: event.id } } });
  return event.id;
}
export async function settleImportCall(tx: Prisma.TransactionClient, eventId: string, actual: number) {
  if (!Number.isFinite(actual) || actual < 0) throw Error('invalid AI cost');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319215)`;
  const event = await tx.productEvent.findUniqueOrThrow({ where: { id: eventId } });
  const meta = event.metadataJson as any;
  if (event.eventType !== EVENT || meta.state !== 'RESERVED') throw Error('invalid reservation');
  await tx.productEvent.update({ where: { id: eventId }, data: { metadataJson: { ...meta, reserved: actual, actual, state: 'SETTLED' } } });
  return actual <= Number(meta.reserved);
}
