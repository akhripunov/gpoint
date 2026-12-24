// An explicitly configured support destination is required before accepting new payments.
export function paymentSupportUrl(env: NodeJS.ProcessEnv = process.env) {
  const value = env.GPOINT_PAYMENT_SUPPORT_URL ?? '';
  return /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) ||
    /^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value) ? value : null;
}
export function paymentTermsUrl(env: NodeJS.ProcessEnv = process.env) {
  try {
    const raw = env.GPOINT_PAYMENT_TERMS_URL;
    if (!raw) return null;
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !['localhost','127.0.0.1'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}
