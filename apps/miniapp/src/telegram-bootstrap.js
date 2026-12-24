// A real Telegram launch can deliver initData after the bridge is installed.
// Without a launch signal there is no reason to hold the browser on the splash.
export async function waitForTelegramInitData(read, hasTelegramLaunch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const available = read();
  if (available) return available;
  const attempts = hasTelegramLaunch() ? 100 : 3;
  for (let attempt = 0; attempt < attempts; attempt++) {
    await sleep(100);
    const data = read();
    if (data) return data;
  }
  return null;
}
