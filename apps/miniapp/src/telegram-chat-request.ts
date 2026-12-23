/** The Telegram SDK owns its native dialog lock until its callback runs.
 * Keep the request outside React so navigation cannot start a second dialog.
 */
type ChatSdk = { requestChat?: (id: string, callback: (sent: boolean) => void) => void };
export type ChatRequestResult = "sent" | "cancelled" | "busy" | "unavailable" | "timed-out";
let pending = false;

export function requestTelegramChat(sdk: ChatSdk | undefined, id: string, signal?: AbortSignal): Promise<ChatRequestResult> {
  if (signal?.aborted) return Promise.resolve("cancelled");
  if (pending) return Promise.resolve("busy");
  if (!sdk?.requestChat || !id) return Promise.resolve("unavailable");
  pending = true;
  return new Promise(resolve => {
    let settled = false;
    const finish = (result: ChatRequestResult) => {
      if (settled) return;
      settled = true;
      pending = false;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(result);
    };
    const abort = () => finish('cancelled');
    // A missing native response must not leave the UI permanently disabled.
    // The SDK may still be locked, so a subsequent SDK error is handled safely.
    const timer = setTimeout(() => finish("timed-out"), 120_000);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      sdk.requestChat!(id, sent => finish(sent ? "sent" : "cancelled"));
    } catch (error) {
      finish(error instanceof Error && error.message === "WebAppRequestChatOpened" ? "busy" : "unavailable");
    }
  });
}
