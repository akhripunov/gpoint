export type WebAnalyticsEvent = 'telegram_message_click' | 'page_view' | 'model_view' | 'post_view' | 'reel_view' |
  'user_registration' | 'creator_registration' | 'channel_connected' | 'creator_follow' |
  'purchase_started' | 'purchase_completed';

const allowedSources = new Set(['google', 'bing', 'telegram', 'direct', 'newsletter', 'social']);
const allowedMediums = new Set(['organic', 'cpc', 'referral', 'email', 'social', 'none']);
export function campaignAttribution(search: string) {
  const params = new URLSearchParams(search);
  const source = params.get('utm_source')?.toLowerCase();
  const medium = params.get('utm_medium')?.toLowerCase();
  return { ...(source && allowedSources.has(source) ? { campaign_source: source } : {}),
    ...(medium && allowedMediums.has(medium) ? { campaign_medium: medium } : {}) };
}

export function startWebAnalytics(containerId: string | null, kind: string, search: string) {
  const key = 'gpoint.analytics.consent';
  const layer = () => {
    const win = window as Window & { dataLayer?: Record<string, unknown>[] };
    return win.dataLayer ??= [];
  };
  let loaded = false;
  const seen = new Set<string>();
  const valid = !!containerId && /^GTM-[A-Z0-9]+$/.test(containerId);
  function emit(event: WebAnalyticsEvent, occurrence = '') {
    if (!valid || localStorage.getItem(key) !== 'granted') return;
    const dedupe = event + ':' + occurrence;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    // Route templates avoid identifiers, query strings and user-generated text.
    layer().push({ event, page_type: kind, ...campaignAttribution(search) });
  }
  function apply() {
    if (!valid || localStorage.getItem(key) !== 'granted') return;
    if (!loaded) {
      loaded = true;
      layer().push({ event: 'gpoint_analytics_consent', analytics_consent: 'granted' });
      layer().push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtm.js?id=' + containerId;
      document.head.appendChild(script);
    }
    emit('page_view');
    if (kind === 'model') emit('model_view');
    if (kind === 'post') emit('post_view');
    if (kind === 'reel') emit('reel_view');
  }
  function consent(granted: boolean) {
    localStorage.setItem(key, granted ? 'granted' : 'denied');
    if (!granted && loaded) {
      // GTM must also be configured to require analytics consent for its tags.
      layer().push({ event: 'gpoint_analytics_consent', analytics_consent: 'denied' });
      location.reload();
      return;
    }
    apply();
  }
  apply();
  return { consent, emit };
}
