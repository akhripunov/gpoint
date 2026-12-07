import { HttpException } from '@nestjs/common';

export type CreatorPolicyNotice = {
  accepted: boolean;
  termsAccepted: boolean;
  privacyAccepted: boolean;
  disclosureAccepted: boolean;
  termsVersion: string;
  privacyVersion: string;
  disclosureVersion: number;
  termsUrl: string;
  privacyUrl: string;
};

export type CreatorPolicyUrls = { termsUrl: string; privacyUrl: string };

function publishedUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** Returns the public policy links only when both published URLs are configured. */
export function creatorPolicyUrls(env: NodeJS.ProcessEnv = process.env): CreatorPolicyUrls | null {
  const termsUrl = publishedUrl(env.GPOINT_TERMS_URL ?? env.GPOINT_CREATOR_MESSAGES_TERMS_URL);
  const privacyUrl = publishedUrl(env.GPOINT_PRIVACY_URL ?? env.GPOINT_CREATOR_MESSAGES_PRIVACY_URL);
  return termsUrl && privacyUrl ? { termsUrl, privacyUrl } : null;
}

/** Missing Creator Messages policy may omit its notice; all other failures remain closed. */
export async function withOptionalCreatorPolicyNotice<T extends object>(
  userId: string,
  ageAssurance: T,
  loadNotice: (userId: string) => Promise<CreatorPolicyNotice>,
): Promise<T & { creatorPolicyNotice: CreatorPolicyNotice | null }> {
  try {
    return { ...ageAssurance, creatorPolicyNotice: await loadNotice(userId) };
  } catch (error) {
    if (error instanceof HttpException && error.getStatus() === 503 &&
        (error.getResponse() as { code?: string })?.code === 'GPOINT_TERMS_PRIVACY_UNAVAILABLE') {
      return { ...ageAssurance, creatorPolicyNotice: null };
    }
    throw error;
  }
}
