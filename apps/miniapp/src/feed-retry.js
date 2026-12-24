/** Retry only transient transport and server failures, at most twice. */
export function shouldRetryFeed(failureCount, error) {
  if (failureCount >= 2) return false;
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  return status === 408 || status === 429 || (typeof status === 'number' && status >= 500 && status <= 599)
    || (status === undefined && error instanceof TypeError);
}
export function feedRetryDelay(attempt) { return Math.min(500 * 2 ** attempt, 2000); }
