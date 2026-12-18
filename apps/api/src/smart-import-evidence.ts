import { creatorAgreementConfig } from './telegram-channel.js';

/** Facts about the channel owner. These do not identify other people in media. */
export async function smartImportAuthorEvidence(tx: any, creatorId: string, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const owners: { userId: string }[] = await tx.creatorOwner.findMany({ where: { creatorId, role: 'OWNER' }, select: { userId: true } });
  const ages = await tx.gpointAgeAssurance.findMany({ where: { userId: { in: owners.map(o => o.userId) } }, orderBy: { version: 'desc' } });
  const adult = owners.length > 0 && owners.every(o => {
    const a = ages.find((x: any) => x.userId === o.userId);
    return a?.ageBand === 'adult' && a.status === 'verified' && !!a.verifiedAt && a.verifiedAt <= now
      && (a.expiresAt === null || a.expiresAt > now);
  });
  const agreement = creatorAgreementConfig(env);
  const acceptances = agreement ? await tx.creatorAgreementAcceptance.findMany({ where: {
    userId: { in: owners.map(o => o.userId) }, version: agreement.version, documentUrl: agreement.url
  }, select: { userId: true } }) : [];
  return { adult, currentAgreementAccepted: !!agreement && owners.length > 0 && owners.every(o => acceptances.some((a: any) => a.userId === o.userId)) };
}
