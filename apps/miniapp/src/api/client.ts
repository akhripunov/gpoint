import { waitForTelegramInitData } from "../telegram-bootstrap.js";
import { getLanguage } from "../i18n";
import { requestTelegramChat } from "../telegram-chat-request";
import type { AppLanguage } from '../../../../packages/contracts/src/index.js';
import type { ErosCharacterCard, MessagesUnreadDTO, ChatHistoryDTO, CreatorProfileDTO, ExploreResponseDTO, CurrentUserDTO, MessageThreadListDTO, MessagesStateDTO, CreatorEarningsSummaryDTO, PaginatedResponse, PostDTO, ReelDTO, SendMessageDTO, StarsActivityPageDTO, VipClickResponseDTO, VipOfferDTO } from '../../../../packages/contracts/src/index.js';
import { markBootStage } from '../boot-diagnostics';
// Production serves the Mini App and API from one origin; Caddy reserves /api
// for the API while all other client routes resolve to the SPA. Keep the empty
// base during local Vite development so its existing API proxy remains used.
export const apiBase=import.meta.env.VITE_API_URL??(import.meta.env.DEV?'':'/api');
// Media delivery is mounted at the origin root (/media), while API requests
// use the /api prefix. Resolving a root-relative media path against `/api`
// makes `new URL()` throw in the browser because `/api` is not an absolute
// URL base. Keep media same-origin in production and local development.
export const mediaUrl=(path:string)=>new URL(path,window.location.origin).toString();
export class ApiError extends Error{constructor(public status:number,message:string,public code?:string){super(message)}}
let token=localStorage.getItem('gpoint.session'); export const getToken=()=>token;
async function request<T>(path:string,init:RequestInit={},timeoutMs=15000){const headers=new Headers(init.headers);headers.set("accept-language",getLanguage());if(init.body!==undefined&&!(init.body instanceof FormData)&&!headers.has('content-type'))headers.set('content-type','application/json');if(token)headers.set('authorization',`Bearer ${token}`);const controller=new AbortController();const externalSignal=init.signal;if(externalSignal){if(externalSignal.aborted)controller.abort();else externalSignal.addEventListener('abort',()=>controller.abort(),{once:true})}const started=Date.now();const timeout=setTimeout(()=>controller.abort(),timeoutMs);const stage=path==='/me'?'ME':path.startsWith('/feed/for-you')?'FEED':null;if(stage==='ME')markBootStage('ME_REQUEST_STARTED');if(stage==='FEED')markBootStage('FEED_REQUEST_STARTED');try{const r=await fetch(`${apiBase}${path}`,{...init,headers,cache:'no-store',credentials:'same-origin',signal:controller.signal});let data:unknown;try{data=await r.json()}catch{data=null}console.info('[GPoint] API response',{path,status:r.status,latencyMs:Date.now()-started});if(!r.ok){const payload=data as {message?:string;code?:string;detail?:{message?:string;code?:string}}|null;throw new ApiError(r.status,payload?.message??payload?.detail?.message??'Request failed',payload?.code??payload?.detail?.code)}if(stage==='ME')markBootStage('ME_SUCCESS');if(stage==='FEED')markBootStage('FEED_SUCCESS',{itemCount:Array.isArray((data as any)?.items)?(data as any).items.length:undefined});return data as T}catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw new ApiError(408,'Request timed out');throw error}finally{clearTimeout(timeout)}}
type TelegramWebApp={initData?:string;initDataUnsafe?:{user?:unknown};ready?:()=>void;version?:string;platform?:string;requestChat?:(requestId:string,callback?:(success:boolean)=>void)=>void;openTelegramLink?:(url:string)=>void;openInvoice?:(url:string,callback:(status:'paid'|'pending'|'cancelled'|'failed')=>void)=>void};
function telegramWebApp(){return (window as Window&{Telegram?:{WebApp?:TelegramWebApp}}).Telegram?.WebApp}
let telegramReadyNotified=false;
function notifyTelegramReady(webApp:TelegramWebApp|undefined){if(telegramReadyNotified||typeof webApp?.ready!=='function')return;try{webApp.ready();telegramReadyNotified=true}catch{ /* A transient Telegram SDK bridge failure must not abort authentication. */ }}
function browserDevAuthEnabled(){return import.meta.env.VITE_DEV_BROWSER_AUTH==='true'&&['localhost','127.0.0.1','::1'].includes(window.location.hostname.toLowerCase())}
function telegramInitDataFromLaunchUrl(){for(const raw of [window.location.hash.replace(/^#/,'').replace(/^\?/,'') ,window.location.search.replace(/^\?/,'')]){if(!raw)continue;const value=new URLSearchParams(raw).get('tgWebAppData')?.trim();if(value)return value}return null}
function telegramBootstrapState(){const webApp=telegramWebApp();return `web_app=${Boolean(webApp)};sdk_init_data=${Boolean(webApp?.initData?.trim())};launch_init_data=${Boolean(telegramInitDataFromLaunchUrl())}`}
function reportTelegramBootstrapFailure(){void fetch(`${apiBase}/auth/telegram`,{method:'POST',headers:{'content-type':'application/json','x-gpoint-telegram-bootstrap':telegramBootstrapState()},body:'{}',cache:'no-store',credentials:'same-origin'}).catch(()=>undefined)}
function hasTelegramLaunch(){
  const bridge=window as Window&{TelegramWebviewProxy?:unknown;external?:External;webkit?:{messageHandlers?:{performAction?:unknown}}};
  const platform=telegramWebApp()?.platform;
  const hasLaunchParams=[window.location.hash.replace(/^#/,'').replace(/^\?/,'') ,window.location.search.replace(/^\?/,'')].some(raw=>{
    const params=new URLSearchParams(raw);
    return params.has('tgWebAppPlatform')||params.has('tgWebAppVersion');
  });
  return hasLaunchParams||Boolean(platform&&platform!=='unknown')||Boolean(bridge.TelegramWebviewProxy)||typeof (bridge.external as External&{notify?:unknown})?.notify==='function'||Boolean(bridge.webkit?.messageHandlers?.performAction);
}
async function telegramInitData(){
  const dev=import.meta.env.VITE_DEV_AUTH_MODE==='true';
  const initData=await waitForTelegramInitData(()=>{
    const webApp=telegramWebApp();
    notifyTelegramReady(webApp);
    return webApp?.initData?.trim()||telegramInitDataFromLaunchUrl()||(dev?'dev':null);
  },hasTelegramLaunch);
  if(initData){
    const webApp=telegramWebApp();
    console.info('[GPoint] telegram bootstrap',{telegram_init_data_present:true,telegram_init_data_length:initData.length,telegram_user_present:!!webApp?.initDataUnsafe?.user});
    return initData;
  }
  console.info('[GPoint] telegram bootstrap',{telegram_init_data_present:false,telegram_init_data_length:0,telegram_user_present:false,telegram_webapp_present:!!telegramWebApp()});
  return null;
}
export async function auth(){if(browserDevAuthEnabled()){token=null;localStorage.removeItem('gpoint.session');console.info('[GPoint] local browser dev auth');const e2eUserId=new URLSearchParams(window.location.search).get('e2eUserId')??undefined;const data=await request<{accessToken:string}>('/auth/browser',{method:'POST',body:JSON.stringify(e2eUserId?{testKey:e2eUserId}:undefined)});token=data.accessToken;localStorage.setItem('gpoint.session',token);return me()}const initData=await telegramInitData();const dev=import.meta.env.VITE_DEV_AUTH_MODE==='true';const devTelegramUserId=new URLSearchParams(window.location.search).get('e2eUserId')??undefined;if(!initData&&!dev){reportTelegramBootstrapFailure();throw new ApiError(401,'Telegram authorization unavailable')}if(!initData)return null;token=null;localStorage.removeItem('gpoint.session');console.info('[GPoint] auth request',{endpoint:'/auth/telegram',telegram_init_data_present:initData!=='dev'});const data=await request<{accessToken:string}>('/auth/telegram',{method:'POST',headers:{'x-gpoint-telegram-bootstrap':telegramBootstrapState()},body:JSON.stringify({initData,devTelegramUserId})});token=data.accessToken;localStorage.setItem('gpoint.session',token);console.info('[GPoint] auth response',{status:200,token_issued:true});return me()}
export const me=()=>request<CurrentUserDTO>('/me');
export const updateUserProfile=(body:{displayName?:string;username?:string})=>request<CurrentUserDTO>('/me/profile',{method:'PATCH',body:JSON.stringify(body)});
export const myStarsTransactions=(cursor?:string,limit=20)=>request<StarsActivityPageDTO>(`/me/stars/transactions?limit=${limit}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);
export const explore=(tab:string,cursor?:string)=>request<ExploreResponseDTO>(`/explore?mode=${tab.toLowerCase().replaceAll(' ','-')}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);
export const following=()=>request<any>('/following');
export const engagement=(eventType:string,entityType?:string,entityId?:string,surface?:string)=>request<any>('/events',{method:'POST',body:JSON.stringify({eventType,entityType,entityId,surface})});
export const preferences=()=>request<any>('/preferences');
export const setPreference=(preferenceType:string,entityType:string,entityId:string)=>request<any>('/preferences',{method:'POST',body:JSON.stringify({preferenceType,entityType,entityId})});
export const removePreference=(preferenceType:string,entityType:string,entityId:string)=>request<any>(`/preferences/${preferenceType}/${entityType}/${entityId}`,{method:'DELETE'});
export const resetPreferences=()=>request<any>('/preferences/reset',{method:'POST'});
export const feedForYou=(cursor?:string)=>request<any>(`/feed/for-you${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const feedFollowing=(cursor?:string)=>request<any>(`/feed/following${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const likePost=(id:string)=>request<any>(`/feed/${id}/like`,{method:'POST'});
export const unlikePost=(id:string)=>request<any>(`/feed/${id}/like`,{method:'DELETE'});
export const telegramChannel=()=>request<any>('/creator/me/telegram-channel');
export const telegramWebAppInfo=()=>{const webApp=telegramWebApp();return {version:webApp?.version??'unknown',platform:webApp?.platform??'unknown',requestChatPresent:typeof webApp?.requestChat==='function'};};
const MIN_TELEGRAM_WEBAPP_VERSION='9.6';
function supportsNativeChannelSelection(){const version=telegramWebApp()?.version??'';const parts=version.split('.').map(Number);return parts.length>=2&&Number.isFinite(parts[0])&&Number.isFinite(parts[1])&&(parts[0]>9||(parts[0]===9&&parts[1]>=6));}
type PreparedChannelSelection={requestId:string;challengeId:string;expiresAt:string;supported:boolean};
export const prepareCreatorChannelSelection=(agreementVersion?:string)=>request<PreparedChannelSelection>('/creator/channel/selection/prepare',{method:'POST',body:JSON.stringify({importConsentVersion:'channel-rights-v4',...(agreementVersion?{agreementVersion,accepted:true}:{})})},15000);
export const acknowledgeCreatorChannelSelection=(challengeId:string)=>request<{status:string}>('/creator/channel/selection/acknowledge',{method:'POST',body:JSON.stringify({challengeId})});
export const cancelCreatorChannelSelection=(challengeId:string)=>request<{status:'CANCELLED'|'SELECTED'}>('/creator/channel/selection/cancel',{method:'POST',body:JSON.stringify({challengeId})});
export const pendingCreatorChannelSelection=()=>request<{challengeId:string|null}>('/creator/channel/selection/pending');
export const creatorChannelSelectionStatus=(challengeId:string)=>request<any>(`/creator/channel/selection/${encodeURIComponent(challengeId)}`);
export const completeCreatorChannelSelection=(challengeId:string)=>request<any>('/creator/channel/selection/complete',{method:'POST',body:JSON.stringify({challengeId})});
export const creatorAgreement=()=>request<{agreement:{version:string;url:string}|null}>('/creator/channel/agreement');
export const startTelegramChannelConnection=(agreementVersion?:string,recoverPrevious=false,resumeAttemptId?:string)=>request<any>('/creator/channel/start',{method:'POST',body:JSON.stringify({importConsentVersion:'channel-rights-v4',...(agreementVersion ? {agreementVersion,accepted:true} : {}),...(recoverPrevious ? {recoverPrevious:true} : {}),...(resumeAttemptId ? {resumeAttemptId} : {})})});
export const pendingTelegramChannelConnection=()=>request<{status:'NONE'|'WAITING_FOR_CHANNEL'|'VERIFYING'|'RECOVERABLE';challengeId?:string;canAutoResume?:boolean}>('/creator/channel/pending');
export const resumeSavedTelegramChannelConnection=(challengeId:string)=>request<{status:string;challengeId?:string}>('/creator/channel/start',{method:'POST',body:JSON.stringify({resumeAttemptId:challengeId,autoResume:true})});
export const telegramChannelConnectionStatus=(challengeId:string)=>request<any>(`/creator/channel/start/${encodeURIComponent(challengeId)}`);
export function requestCreatorTelegramChannel(requestId: string, signal?: AbortSignal) {
  if (!supportsNativeChannelSelection() || typeof telegramWebApp()?.requestChat !== "function") return Promise.resolve("unavailable" as const);
  return requestTelegramChat(telegramWebApp(), requestId, signal);
}
export const connectTelegramChannel=(body:any)=>request<any>('/creator/me/telegram-channel',{method:'POST',body:JSON.stringify(body)});
export const updateTelegramChannel=(body:{publicationMode?:'MINI_APP_AND_WEB'|'MINI_APP_ONLY';importPaused?:boolean})=>request<any>('/creator/me/telegram-channel',{method:'PATCH',body:JSON.stringify(body)});
export const disconnectTelegramChannel=()=>request<any>('/creator/me/telegram-channel',{method:'DELETE'});
export const creator=(slug:string)=>request<CreatorProfileDTO>(`/creators/${encodeURIComponent(slug)}`);
export const messagesState=()=>request<MessagesStateDTO>('/messages/state');
export type CreatorPolicyNoticeDTO={accepted:boolean;termsAccepted:boolean;privacyAccepted:boolean;disclosureAccepted:boolean;termsVersion:string;privacyVersion:string;disclosureVersion:number;termsUrl:string;privacyUrl:string};
export type AgeAssuranceDTO={required:boolean;eligible:boolean;status:'pending'|'verified'|'self_attested'|'expired'|'rejected';method:string;assertedAt:string|null;expiresAt:string|null;selfAttestationAllowed:boolean;creatorPolicyNotice?:CreatorPolicyNoticeDTO|null};
export const ageAssuranceState=()=>request<AgeAssuranceDTO>('/app-age/state');
export const acceptCreatorPolicy=(notice:CreatorPolicyNoticeDTO)=>request<CreatorPolicyNoticeDTO|null>('/age-assurance/policy-acceptance',{method:'POST',body:JSON.stringify({termsAccepted:true,privacyAccepted:true,termsVersion:notice.termsVersion,privacyVersion:notice.privacyVersion,disclosureVersion:notice.disclosureVersion})});
export const selfAttest18Plus=()=>request<AgeAssuranceDTO>('/app-age/self-attest',{method:'POST',body:JSON.stringify({confirmed18Plus:true})});
export const revokeMessagesConsent=(purpose:'chat_history'|'long_term_memory')=>request<MessagesStateDTO>('/messages/consent/revoke',{method:'POST',body:JSON.stringify({purpose})});
export const messages=(cursor?:string)=>request<MessageThreadListDTO>(`/messages${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const creatorMessages=(creatorId:string,cursor?:string,limit=50,signal?:AbortSignal)=>request<ChatHistoryDTO>(`/messages/creator/${encodeURIComponent(creatorId)}?limit=${limit}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{signal});
export const sendCreatorMessage=(creatorId:string,body:{clientMessageId:string;text:string;postId?:string})=>request<SendMessageDTO>(`/messages/creator/${encodeURIComponent(creatorId)}`,{method:'POST',body:JSON.stringify(body)});
export const posts=(id:string,cursor?:string)=>request<PaginatedResponse<PostDTO>>(`/creators/${id}/posts${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const reels=(cursor?:string)=>request<PaginatedResponse<ReelDTO>>(`/reels${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export const follow=(id:string,following:boolean)=>request<{following:boolean}>(`/creators/${id}/follow`,{method:following?'POST':'DELETE'});
export const vipOffer=(id:string)=>request<VipOfferDTO>(`/vip/creator/${id}`);
export const vipClick=(id:string,placement:string)=>request<VipClickResponseDTO>(`/vip/${id}/click`,{method:'POST',body:JSON.stringify({placement})});
export const creatorMe=()=>request<{creator:any;creatorRegistered?:boolean;vip:any}>('/creator/me');
export const creatorOnboarding=(body:any)=>request<{creator:any}>('/creator/onboarding',{method:'POST',body:JSON.stringify(body)});
export const creatorSubmit=()=>request<{status:string}>('/creator/me/submit',{method:'POST'});
export const creatorAnalytics=()=>request<any>('/creator/me/analytics');
export const creatorEarnings=()=>request<CreatorEarningsSummaryDTO>('/creator/me/earnings');
export type GiftCatalogItem={id:string;iconId:string;name:string;amountStars:number|null;available:boolean;sortOrder:number;priceVersion:string};
export type GiftOrderDTO={id:string;paymentId:string;giftId:string;giftName:string;amountStars:number;status:string;deliveryStatus:string;invoiceUrl:string|null;createdAt:string;environment:'TEST'|'PRODUCTION'};
export type GiftEventDTO={id:string;giftId:string;giftName:string;amountStars:number;occurredAt:string;status:'confirmed'|'refunded';reactionPending?:boolean;reaction?:{text:string;occurredAt:string}};
export type GiftTipsDTO={environment:'TEST'|'PRODUCTION';thisMonthStars:number;lifetimeStars:number;withdrawableStars:null;giftsReceived:number;uniqueSupporters:number;averageGiftValue:number|null;received:{id:string;giftId:string;giftName:string;amountStars:number;creatorStars:number;occurredAt:string;status:string}[];items:{id:string;operation:string;amountStars:number;occurredAt:string}[];nextCursor:string|null};
export const giftCatalog=()=>request<{environment:'TEST'|'PRODUCTION';supportUrl?:string|null;termsUrl?:string|null;maxStars:number;stepStars:number;items:GiftCatalogItem[]}>('/gifts/catalog');
export const createGiftOrder=(body:{requestId:string;recipientCreatorId:string;giftId:string;customAmount?:number;source:'chat'|'profile'})=>request<GiftOrderDTO>('/gifts/orders',{method:'POST',body:JSON.stringify(body)});
export const giftOrder=(id:string)=>request<GiftOrderDTO>(`/gifts/orders/${encodeURIComponent(id)}`);
export const cancelGiftPayment=(paymentId:string)=>request<{status:string}>('/telegram-stars/test-cancel',{method:'POST',body:JSON.stringify({paymentId})});
export const giftEvents=(creatorId:string,cursor?:string)=>request<{items:GiftEventDTO[];nextCursor:string|null}>(`/gifts/events?creatorId=${encodeURIComponent(creatorId)}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);
export const giftTips=(cursor?:string)=>request<GiftTipsDTO>(`/gifts/creator-tips${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`);
export function openGiftInvoice(url:string,callback:(status:'paid'|'pending'|'cancelled'|'failed')=>void) {
  const parsed=new URL(url);
  if(parsed.protocol!=='https:'||!['t.me','telegram.me'].includes(parsed.hostname)||!telegramWebApp()?.openInvoice)return false;
  telegramWebApp()!.openInvoice!(url,callback);
  return true;
}
export const creatorDashboard=()=>request<{creator:any;channel:any;stats:{importedPostCount:number;publishedCount:number;pendingCount:number;failedCount:number;followersCount:number}|null;importedPosts:any[]}>('/creator/me/dashboard');
export type CreatorImportedContentFilter='ALL'|'POSTS'|'REELS'|'PUBLISHED'|'PROCESSING'|'ATTENTION'|'HIDDEN';
export type CreatorImportedContentPage={stats:{totalImported:number;posts:number;reels:number;attention:number;processing:number};items:Array<{id:string;postId:string|null;dismissJobId?:string|null;type:'POST'|'REEL';channelStatus:'CONNECTED'|'DISCONNECTED'|'PREVIOUS';caption:string|null;status:string;reason:string|null;nextAttemptAt:string|null;publishedAt:string;telegramUrl:string|null;media:Array<{id:string;kind:'IMAGE'|'VIDEO';readUrl:string}>}>;nextCursor:string|null};
export const creatorImportedContent=(filter:CreatorImportedContentFilter,cursor?:string)=>request<CreatorImportedContentPage>(`/creator/me/imported-content?filter=${filter}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{headers:{'accept-language':getLanguage()}});
export const creatorImportedContentArchive=(id:string)=>request<{status:'ARCHIVED'}>(`/creator/me/imported-content/jobs/${encodeURIComponent(id)}/archive`,{method:'PATCH'});
export const creatorImportedContentHide=(id:string)=>request<any>(`/creator/me/imported-content/${encodeURIComponent(id)}/hide`,{method:'PATCH'});
export const creatorPosts=()=>request<any>('/creator/me/posts');
export const creatorPostCreate=(body:any)=>request<any>('/creator/me/posts',{method:'POST',body:JSON.stringify(body)});
export const creatorPostUpdate=(id:string,body:any)=>request<any>(`/creator/me/posts/${id}`,{method:'PATCH',body:JSON.stringify(body)});
export const creatorReelUpdate=(id:string,body:any)=>request<any>(`/creator/me/posts/${id}`,{method:'PATCH',body:JSON.stringify(body)});
export const creatorReels=()=>request<any>('/creator/me/reels');
export const creatorReelCreate=(body:any)=>request<any>('/creator/me/reels',{method:'POST',body:JSON.stringify(body)});
export const creatorVip=()=>request<any>('/creator/me/vip');
export const creatorVipUpdate=(body:any)=>request<any>('/creator/me/vip',{method:'PATCH',body:JSON.stringify(body)});
export const adminCreators=()=>request<any[]>('/admin/creators');
export const adminModerateCreator=(id:string,action:string,reason?:string)=>request<any>(`/admin/creators/${id}/${action}`,{method:'POST',body:JSON.stringify({reason})});
export const adminModeratePost=(id:string,action:string,reason?:string,evidence?:Record<string,boolean>,cleanedText?:string,reviewRevision?:string)=>request<any>(`/admin/posts/${id}/${action}`,{method:'POST',body:JSON.stringify({reason,evidence,cleanedText,reviewRevision})});
export const adminPosts=()=>request<any[]>('/admin/posts');
export const importIssues=()=>request<any[]>('/internal/smart-import/issues');
export const retryImportIssue=(id:string)=>request('/internal/smart-import/issues/'+encodeURIComponent(id)+'/retry',{method:'POST'});
export const importPreflight=()=>request<any[]>('/internal/smart-import/preflight');
export const reviewImportPreflight=(id:string,action:string,reason:string,evidence:Record<string,boolean>)=>request(`/internal/smart-import/preflight/${encodeURIComponent(id)}/${action}`,{method:'POST',body:JSON.stringify({reason,evidence})});
export async function importPreflightMedia(id:string){const r=await fetch(`${apiBase}/internal/smart-import/preflight/${encodeURIComponent(id)}/media`,{headers:token?{authorization:`Bearer ${token}`}:{},cache:'no-store'});if(!r.ok)throw new ApiError(r.status,'Media unavailable');return r.blob();}
export const adminVip=()=>request<any[]>('/admin/vip');
export const adminModerateVip=(id:string,action:string,reason?:string)=>request<any>(`/admin/vip/${id}/${action}`,{method:'POST',body:JSON.stringify({reason})});
export const creatorMedia=()=>request<{items:any[]}>('/creator/me/media');
export const creatorMediaIntent=(body:any)=>request<any>('/creator/me/media/intent',{method:'POST',body:JSON.stringify(body)});
export const creatorMediaFinalize=(id:string)=>request<any>(`/creator/me/media/${id}/finalize`,{method:'POST'});
export const creatorMediaDelete=(id:string)=>request<any>(`/creator/me/media/${id}`,{method:'DELETE'});
export const creatorProfileUpdate=(body:any)=>request<any>('/creator/me/profile',{method:'PATCH',body:JSON.stringify(body)});
export const creatorPersonas=()=>request<{items:Array<{id:string;displayName:string;slug:string;status:string;isTestPersona:boolean;telegramConnected:boolean;provisioned:boolean}>}>('/creator/me/personas');
export const creatorPersonaGenome=(creatorId:string)=>request<{creatorId:string;card:ErosCharacterCard|null;provisioned:boolean;provisioning:boolean;provisioningAvailable:boolean}>(`/creator/me/persona-genome?creatorId=${encodeURIComponent(creatorId)}`);
export const creatorPersonaGenomeUpdate=(creatorId:string,card:ErosCharacterCard)=>request<any>('/creator/me/persona-genome',{method:'PATCH',body:JSON.stringify({creatorId,card})});

export type MyAiTestChatItem={id:string;role:'user'|'assistant';text:string;occurredAt:string;clientMessageId?:string};
export type MyAiTestChatPage={generation:number;items:MyAiTestChatItem[];nextCursor:string|null;remaining:number};
export type MyAiTestChatStatus={enabled:boolean;started:boolean;generation?:number;remaining:number;resetsAt:string|null};
const myAiTestChatPath=(creatorId:string)=>`/creator/me/personas/${encodeURIComponent(creatorId)}/test-chat`;
export const myAiTestChatStatus=(creatorId:string)=>request<MyAiTestChatStatus>(myAiTestChatPath(creatorId));
export const myAiTestChatStart=(creatorId:string)=>request<MyAiTestChatPage>(`${myAiTestChatPath(creatorId)}/start`,{method:'POST',body:'{}'});
export const myAiTestChatHistory=(creatorId:string,before?:string)=>request<MyAiTestChatPage>(`${myAiTestChatPath(creatorId)}/history${before?`?before=${encodeURIComponent(before)}`:''}`);
export const myAiTestChatSend=(creatorId:string,body:{clientMessageId:string;text:string;generation:number})=>request<{generation:number;item:MyAiTestChatItem;remaining:number}>(`${myAiTestChatPath(creatorId)}/messages`,{method:'POST',body:JSON.stringify(body)});
export const myAiTestChatReset=(creatorId:string,resetRequestId:string,generation:number)=>request<MyAiTestChatPage>(`${myAiTestChatPath(creatorId)}/reset`,{method:'POST',body:JSON.stringify({resetRequestId,generation})});

export const messagesUnread=(signal?:AbortSignal)=>request<MessagesUnreadDTO>('/messages/unread',{signal});
export const markCreatorMessagesReadThrough=(creatorId:string,throughMessageId:string,signal?:AbortSignal,cursor?:string)=>request<{throughMessageId:string;complete:boolean;nextCursor:string|null}>(`/messages/creator/${encodeURIComponent(creatorId)}/read`,{method:'POST',body:JSON.stringify({throughMessageId,cursor}),signal},60000);
export type CreatorInboxMessageDTO={id:string;subscriberId:string;subscriberName:string;lastMessagePreview:string;lastMessageRole:'subscriber'|'character';lastMessageAt:string;sessionCount:number};
export type CreatorInboxDTO={creator:{id:string;displayName:string};items:CreatorInboxMessageDTO[];nextCursor:string|null};
export const creatorMessagesInbox=(cursor?:string,query?:string)=>request<CreatorInboxDTO>(`/creator/me/messages?limit=20${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}${query?`&q=${encodeURIComponent(query)}`:''}`);
export type CreatorConversationPage={items:Array<{id:string;role:'user'|'assistant';text:string;occurredAt:string}>;nextCursor:string|null};
export const creatorConversationHistory=(subscriberId:string,sessionId:string,before?:string)=>request<CreatorConversationPage>(`/creator/me/messages/${encodeURIComponent(subscriberId)}/${encodeURIComponent(sessionId)}${before?`?before=${encodeURIComponent(before)}`:''}`);
export type CreatorSessionDTO={id:string;lastActiveAt:string};
export const creatorConversationSessions=(subscriberId:string)=>request<{items:CreatorSessionDTO[]}>(`/creator/me/messages/${encodeURIComponent(subscriberId)}/sessions`);

export type PointsDTO = { tier: 'free' | 'plus' | 'premium'; dailyLimit: number; dailyRemaining: number; extraRemaining: number; remaining: number; resetsAt: string };
export type UserAccessDTO = { status: string; enforcementEnabled: boolean; serverNow: string; remainingFreeSeconds?: number; referralSeconds?: number; expiresAt?: string | null; intervalSeconds?: number | null; subscriptionStatus?: string; points?: PointsDTO };
export type UserReferralSummaryDTO = { available: boolean; contractVersion: string; link: string | null; invited?: number; active?: number; earnedSeconds?: number; pending?: number; lastRewardId?: string | null; freeSeconds?: number | null };
export type UserReferralHistoryDTO = { available: boolean; items: Array<{ key: string; label: string; joinedAt: string; status: string; rewardedAt: string | null; rewardSeconds: number | null }>; nextCursor: string | null };
export const userAccess = () => request<UserAccessDTO>('/me/access');
export const userReferralSummary = () => request<UserReferralSummaryDTO>('/me/referrals');
export const userReferralHistory = (cursor?: string) => request<UserReferralHistoryDTO>('/me/referrals/history' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));


export type PremiumState = {
  supportUrl?: string | null; termsUrl?: string | null; plans?: { id: string; name: string; priceStars: number | null; dailyPoints: number; purchaseAvailable: boolean }[]; freeDailyPoints?: number; renewalNeedsCancellation?: boolean; planVersion: string; priceStars: number | null; subscriptionPriceStars?: number | null; purchaseAvailable: boolean;
  status: 'NONE' | 'PENDING' | 'ACTIVE' | 'EXPIRED'; expiresAt: string | null;
  renewalStatus: 'UNKNOWN' | 'ON' | 'OFF';
};
export const premiumState = () => request<PremiumState>('/premium/state');
export const createPremiumInvoice = (planVersion?: string) => request<{ invoiceUrl: string; subscriptionId: string }>('/premium/invoice', { method: 'POST', body: JSON.stringify({ planVersion }) });
export const setPremiumRenewal = (canceled: boolean) => request<{ renewalStatus: 'ON' | 'OFF' }>('/premium/renewal', { method: 'POST', body: JSON.stringify({ canceled }) });

export const updateAppLanguage = (language: AppLanguage | null) => request<{ appLanguage: AppLanguage | null }>('/me/language', { method: 'PATCH', body: JSON.stringify({ language }) });

export type PostCommentDTO = { id: string; name: string; avatarUrl?: string | null; text: string; createdAt: string; canDelete: boolean };
export const postComments = (id: string, cursor?: string) => request<{items:PostCommentDTO[];nextCursor:string|null}>(`/feed/${encodeURIComponent(id)}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
export const addPostComment = (id: string, text: string) => request<PostCommentDTO>(`/feed/${encodeURIComponent(id)}/comments`, {method:'POST',body:JSON.stringify({text})});
export const deletePostComment = (id: string, commentId: string) => request(`/feed/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, {method:'DELETE'});
export const reportContent = (id: string, reason: string, commentId?: string) => request(`/feed/${encodeURIComponent(id)}${commentId ? `/comments/${encodeURIComponent(commentId)}` : ''}/report`, {method:'POST',body:JSON.stringify({reason})});
export const getFeedPost = (id: string) => request<any>(`/feed/${encodeURIComponent(id)}`);

export const markCreatorMessagesRead = (creatorId: string, messageIds: string[], signal?: AbortSignal) => request<{ acknowledgedMessageIds: string[] }>(`/messages/creator/${encodeURIComponent(creatorId)}/read`, { method: 'POST', body: JSON.stringify({ messageIds }), signal });

export const requestCreatorPayout = (requestKey: string, amountNanoStars: string, destination: string, confirmedTonMainnet: boolean) =>
  request<{ id: string; status: string }>('/creator/me/payouts', { method: 'POST', body: JSON.stringify({ requestKey, amountNanoStars, destination, confirmedTonMainnet }) });

export type CreatorReferralHistoryPage = { items: { id: string; amountNanoStars: string; createdAt: string }[]; nextCursor: string | null };
export type CreatorReferralSummary = { available: boolean; link: string | null; invited: number; active: number; earnedNanoStars: string;
  history: CreatorReferralHistoryPage['items']; historyNextCursor?: string | null; creators: { id: string; displayName: string }[] };
export const creatorReferralSummary = () => request<CreatorReferralSummary>('/creator/me/referrals');
export const creatorReferralHistory = (cursor?: string) => request<CreatorReferralHistoryPage>('/creator/me/referrals/history' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));

export const ownerPostRemovalAccess = () => request<{allowed:boolean}>('/owner/post-removal/access');
export const ownerRemovePost = (id:string) => request<{removed:boolean}>(`/owner/post-removal/${encodeURIComponent(id)}`, {method:'POST'});
