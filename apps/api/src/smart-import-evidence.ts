import { appAgeState } from './app-age-store.js';
import { creatorAgreementConfig } from './telegram-channel.js';

/** Facts about the channel owner. These do not identify other people in media. */
export async function smartImportAuthorEvidence(tx: any, creatorId: string, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const owners: { userId: string }[] = await tx.creatorOwner.findMany({ where: { creatorId, role: 'OWNER' }, select: { userId: true } });
  const states = await Promise.all(owners.map(o => appAgeState(tx, o.userId, env)));
  const adult = owners.length > 0 && states.every(state => state.eligible);
  const agreement = creatorAgreementConfig(env);
  const acceptances = agreement ? await tx.creatorAgreementAcceptance.findMany({ where: {
    userId: { in: owners.map(o => o.userId) }, version: agreement.version, documentUrl: agreement.url
  }, select: { userId: true } }) : [];
  const ageEvidence = !adult ? 'UNKNOWN' as const
    : states.every(s => s.status === 'verified' && s.method === 'document') ? 'VERIFIED' as const
    : states.every(s => s.status === 'self_attested' && s.method === 'self_attested') ? 'SELF_ATTESTED' as const : 'UNKNOWN' as const;
  return { adult, ageEvidence, currentAgreementAccepted: !!agreement && owners.length > 0 && owners.every(o => acceptances.some((a: any) => a.userId === o.userId)) };
}

/** Server-side authorization of an existing agreement's actual scope. The
 * operator must verify the referenced grant covers this channel, external AI
 * processing and all depicted participants. An allowlist alone is no grant. */
export function channelImportGrant(channel: { id: string; creatorId: string; telegramChatId: string; connectedAt: Date | null },
  evidence: { adult: boolean; currentAgreementAccepted: boolean }, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  if (!evidence.adult || !evidence.currentAgreementAccepted || !channel.connectedAt) return false;
  const agreement = creatorAgreementConfig(env);
  try {
    const grant = JSON.parse(env.GPOINT_IMPORT_CHANNEL_GRANT ?? 'null');
    return !!agreement && !!grant && grant.creatorId === channel.creatorId && grant.channelId === channel.id
      && grant.telegramChatId === channel.telegramChatId && grant.connectedAt === channel.connectedAt.toISOString()
      && grant.agreementVersion === agreement.version && grant.agreementUrl === agreement.url
      && typeof grant.evidenceReference === 'string' && !!grant.evidenceReference.trim()
      && grant.coversFuturePosts === true
      && grant.rights === true && grant.aiProcessing === true && grant.participantConsentAndAge === true
      && grant.privacy === true && Number.isFinite(Date.parse(grant.expiresAt)) && Date.parse(grant.expiresAt) > now.getTime();
  } catch { return false; }
}

/** A separate grant for ordinary, non-intimate images only. It never asserts
 * verified age or authority for intimate material. Scope and evidence remain
 * tied to the exact connected channel and expire independently. */
export function ordinaryChannelImportGrant(channel: { id: string; creatorId: string; telegramChatId: string; connectedAt: Date | null },
  env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  if (!channel.connectedAt) return false;
  try {
    const grant = JSON.parse(env.GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT ?? 'null');
    return !!grant && grant.scope === 'ordinary-images-only'
      && grant.creatorId === channel.creatorId && grant.channelId === channel.id
      && grant.telegramChatId === channel.telegramChatId && grant.connectedAt === channel.connectedAt.toISOString()
      && typeof grant.evidenceReference === 'string' && !!grant.evidenceReference.trim()
      && grant.rights === true && grant.aiProcessing === true && grant.participantConsent === true
      && grant.privacy === true && grant.coversFuturePosts === true
      && Number.isFinite(Date.parse(grant.expiresAt)) && Date.parse(grant.expiresAt) > now.getTime();
  } catch { return false; }
}
