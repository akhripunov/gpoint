const views = new Set(['for-you', 'reels', 'explore', 'following', 'vip', 'stars', 'account', 'settings']);
const isMiniApp = pathname => pathname === '/miniapp' || pathname === '/miniapp/';
const postId = /^[a-zA-Z0-9_-]{1,128}$/;

// Public /model, /post and /reels URLs render the website. Navigation inside
// the Mini App uses /miniapp so a reload keeps the authenticated application.
export function miniAppPostPath(id) {
  return '/miniapp?gpointLaunch=' + encodeURIComponent('post_' + id);
}
export function miniAppPostIdFromLocation(pathname, search = '') {
  const legacy = pathname.match(/^\/(?:post|reel)\/([a-zA-Z0-9_-]{1,128})\/?$/)?.[1];
  if (legacy) return legacy;
  const launch = isMiniApp(pathname) ? new URLSearchParams(search).get('gpointLaunch') : null;
  const id = launch?.startsWith('post_') ? launch.slice(5) : null;
  return id && postId.test(id) ? id : null;
}
export function miniAppViewPath(view) {
  return '/miniapp?gpointView=' + encodeURIComponent(views.has(view) ? view : 'for-you');
}
export function miniAppViewFromLocation(pathname, search = '') {
  if (!isMiniApp(pathname)) return null;
  const view = new URLSearchParams(search).get('gpointView');
  return views.has(view) ? view : 'for-you';
}

export function miniAppLaunchFromLocation(search, telegramStart) {
  const params = new URLSearchParams(search);
  if (params.has('gpointView')) return null;
  return params.get('gpointLaunch') || telegramStart || null;
}
export function miniAppTelegramReopenUrl(search, pathname = '') {
  const chat = pathname.match(/^\/messages\/([a-z0-9][a-z0-9_-]{1,48}[a-z0-9])\/?$/)?.[1];
  const launch = new URLSearchParams(search).get('gpointLaunch') || (chat ? 'message_' + chat : null);
  if (!launch || !/^(?:model_[a-z0-9][a-z0-9_-]{0,49}|message_[a-z0-9][a-z0-9_-]{0,49}|post_[a-zA-Z0-9_-]{1,128})$/.test(launch)) return null;
  return 'https://t.me/gpointappbot?startapp=' + encodeURIComponent(launch);
}
