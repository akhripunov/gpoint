/** The Telegram SDK owns its native dialog lock until its callback runs.
 * Keep the request outside React so navigation cannot start a second dialog.
 */
type ChatSdk = { requestChat?: (id: string, callback: (sent: boolean) => void) => void };
export type ChatRequestResult = "sent" | "cancelled" | "busy" | "unavailable";
let pending = false;

export function requestTelegramChat(sdk: ChatSdk | undefined, id: string): Promise<ChatRequestResult> {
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
      resolve(result);
    };
    // A missing native response must not leave the UI permanently disabled.
    // The SDK may still be locked, so a subsequent SDK error is handled safely.
    const timer = setTimeout(() => finish("unavailable"), 120_000);
    try {
      sdk.requestChat!(id, sent => finish(sent ? "sent" : "cancelled"));
    } catch (error) {
      finish(error instanceof Error && error.message === "WebAppRequestChatOpened" ? "busy" : "unavailable");
    }
  });
}
