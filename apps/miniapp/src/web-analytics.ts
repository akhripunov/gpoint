export type WebAnalyticsEvent = 'telegram_follow_click' | 'telegram_message_click' | 'page_view' | 'model_view' | 'post_view' | 'reel_view' |
  'user_registration' | 'creator_registration' | 'channel_connected' | 'creator_follow' |
  'purchase_started' | 'purchase_completed';

const allowedSources = new Set(['google', 'bing', 'telegram', 'direct', 'newsletter', 'social']);
const allowedMediums = new Set(['organic', 'cpc', 'referral', 'email', 'social', 'none']);
const consentKey = 'gpoint.analytics.consent';
export function readWebAnalyticsConsent(): 'granted'|'denied'|null {
  try {
    const value=localStorage.getItem(consentKey);
    return value==='granted'||value==='denied' ? value : null;
  } catch { return null; }
}
export function campaignAttribution(search: string) {
  const params = new URLSearchParams(search);
  const source = params.get('utm_source')?.toLowerCase();
  const medium = params.get('utm_medium')?.toLowerCase();
  return { ...(source && allowedSources.has(source) ? { campaign_source: source } : {}),
    ...(medium && allowedMediums.has(medium) ? { campaign_medium: medium } : {}) };
}

export function startWebAnalytics(containerId: string | null, kind: string, search: string) {
  const layer = () => {
    const win = window as Window & { dataLayer?: Record<string, unknown>[] };
    return win.dataLayer ??= [];
  };
  let loaded = false;
  const seen = new Set<string>();
  const direct = !!containerId && /^G-[A-Z0-9]{6,20}$/.test(containerId);
  const valid = direct || (!!containerId && /^GTM-[A-Z0-9]+$/.test(containerId));
  const pagePath = ({feed:'/',reels:'/reels',model:'/model',post:'/post',reel:'/reel'} as Record<string,string>)[kind] ?? '/';
  const pageLocation = 'https://gpoint.one'+pagePath;
  // gtag consumes arguments objects from the same dataLayer used by GTM.
  function tag(..._args:unknown[]) {
    function pushArguments(..._values:unknown[]) { layer().push(arguments as unknown as Record<string,unknown>); }
    pushArguments(..._args);
  }
  function emit(event: WebAnalyticsEvent, occurrence = '') {
    if (!valid || readWebAnalyticsConsent() !== 'granted') return;
    const dedupe = event + ':' + occurrence;
    const click=event==='telegram_follow_click'||event==='telegram_message_click';
    if (!click && seen.has(dedupe)) return;
    if (!click) seen.add(dedupe);
    // Route templates avoid identifiers, query strings and user-generated text.
    const params={page_type:kind,page_location:pageLocation,page_referrer:'',page_title:'GPoint',transport_type:'beacon',...campaignAttribution(search)};
    if (direct) tag('event',event,params);
    else layer().push({event,...params});
  }
  function apply() {
    if (!valid || readWebAnalyticsConsent() !== 'granted') return;
    if (!loaded) {
      loaded = true;
      layer().push({ event: 'gpoint_analytics_consent', analytics_consent: 'granted' });
      if (direct) {
        tag('js',new Date());
        tag('config',containerId,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,
          page_location:pageLocation,page_referrer:'',page_title:'GPoint'});
      } else layer().push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      const script = document.createElement('script');
      script.async = true;
      script.src = direct ? 'https://www.googletagmanager.com/gtag/js?id='+containerId :
        'https://www.googletagmanager.com/gtm.js?id=' + containerId;
      document.head.appendChild(script);
    }
    emit('page_view');
    if (kind === 'model') emit('model_view');
    if (kind === 'post') emit('post_view');
    if (kind === 'reel') emit('reel_view');
  }
  function consent(granted: boolean) {
    try { localStorage.setItem(consentKey, granted ? 'granted' : 'denied'); }
    catch { return; }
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
