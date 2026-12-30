export const SUPPORTED_APP_LANGUAGES = ["en", "ru"] as const;
export type AppLanguage = typeof SUPPORTED_APP_LANGUAGES[number];
export type CreatorBotStatus = 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
export { createErosCharacterFromAuthoring, personaGenomeAuthoringFromCard, createErosCharacterFromGuidedPersonalization, guidedPersonalizationFromCard, GUIDED_PERSONALIZATION_INTERESTS, GUIDED_PERSONALITY_TRAITS, EROS_CHARACTER_VERSIONS, CURRENT_EROS_CHARACTER_VERSION, EROS_GENOME_CHOICE_VALUES, EROS_GENOME_SPECIES, EROS_GENOME_PLACE_VALUES, EROS_GENOME_PREMISE_VALUES } from './persona-genome.js';
export type { ErosCharacterCard, ErosCharacterVersion, ErosCharacterV1_1, ErosCharacterV1_4, ErosCharacterV1_6_1, ErosCharacterV1_6_2, ErosCharacterV1_7_3, PersonaGenomeAuthoring, GuidedPersonalization } from './persona-genome.js';
export type AffiliateProgramStatus = 'UNKNOWN' | 'ACTIVE' | 'ENDED' | 'REVOKED';
export type AffiliateClickPlacement = 'EXPLORE_CARD' | 'CREATOR_PROFILE' | 'FREE_POST' | 'REEL' | 'VIP_CTA';

export type ExploreTab = 'trending' | 'popular' | 'new' | 'following' | 'for-you';
export type PostStatus = 'DRAFT' | 'PENDING' | 'PUBLISHED' | 'REJECTED' | 'HIDDEN';
export interface CurrentUserDTO { appLanguage?: AppLanguage | null; languageCode?: string | null; id: string; displayName: string; username: string; initials: string; avatarColor: number; creatorOwnershipState?: 'OWNER' | 'NONE'; }
export type StarsActivityType = 'purchase' | 'refund';
export type StarsActivityStatus = 'paid' | 'refund_pending' | 'refunded';
export interface StarsActivityItemDTO { id: string; type: StarsActivityType; amountStars: number; status: StarsActivityStatus; occurredAt: string; description: string | null; }
export interface StarsActivityPageDTO { paymentsEnabled: boolean; unit: 'XTR'; items: StarsActivityItemDTO[]; nextCursor: string | null; }
export interface CreatorSummaryDTO { id: string; slug: string; displayName: string; bio: string | null; avatarUrl: string | null; coverUrl: string | null; verified: boolean; vipPriceStars: number | null; telegramTitle?: string | null; telegramUsername?: string | null; telegramDescription?: string | null; vipOffer?: VipOfferDTO; }
export interface PostDTO { id: string; isReel?: boolean; type: 'IMAGE' | 'VIDEO' | 'TEXT' | 'MIXED'; caption: string | null; media: { id: string; kind: 'IMAGE' | 'VIDEO'; readUrl: string; posterUrl?: string }[]; publishedAt: string | null; likedByMe?: boolean; likesCount?: number; commentsCount?: number; creator?: CreatorSummaryDTO; following?: boolean; }
export interface MediaDTO { id: string; kind: 'IMAGE' | 'VIDEO'; readUrl: string; }
export interface CreatorProfileDTO extends CreatorSummaryDTO { viewerOwnsCreator?: boolean | null; channelAvatarUrl: string | null; tags: string[]; posts: PostDTO[]; following: boolean; followersCount: number; vipOffer?: VipOfferDTO; }
export interface ReelDTO extends PostDTO { creator: CreatorSummaryDTO; }
export interface VipOfferDTO { id: string; title: string; description: string | null; priceStars: number | null; billingLabel: string | null; }
export interface VipClickResponseDTO { redirectUrl: string; clickRecorded: true; }
export interface PaginatedResponse<T> { items: T[]; nextCursor: string | null; }
export interface ExploreResponseDTO extends PaginatedResponse<CreatorSummaryDTO> { tab: ExploreTab; }

export type CreatorEarningsSourceStatus = 'coming_soon';
export interface CreatorEarningsSummaryDTO {
  creatorReferralEarningsNanoStars?: string;
  creatorReferralsAvailable?: boolean;
  productionTips?: { lifetimeNanoStars: string; recent?: { id: string; operation: string; amountStars: number; occurredAt: string }[] };
  payout?: { requestsAvailable: boolean; minimumNanoStars: string | null; availableNanoStars: string; debtNanoStars: string;
    minimumMicroUsdt?: string | null; processingBusinessDays?: number | null;
    history: { id: string; amountNanoStars: string; contractId: string; status: string; netMicroUsdt?: string | null }[] };
  conversationRevenue?: { estimatedNanoStars: string | null; confirmedNanoStars: string; adjustmentsNanoStars: string; balanceNanoStars: string; history: { periodId: string; kind: string; amountNanoStars: string; occurredAt: string }[] };
  testTips?: { thisMonthStars: number; lifetimeStars: number; recent: { id: string; operation: string; amountStars: number; occurredAt: string }[] };
  creatorId: string;
  screenStatus: 'ready';
  accounting: {
    status: 'unavailable';
    unit: 'XTR';
    thisMonthStars: null;
    lifetimeStars: null;
    withdrawableStars: null;
    historyStatus: 'not_active';
  };
  payments: { status: 'disabled'; unit: 'XTR' };
  sources: { conversations: CreatorEarningsSourceStatus; paidContent: CreatorEarningsSourceStatus; tips: CreatorEarningsSourceStatus; referrals: CreatorEarningsSourceStatus };
}

export type MessageRole = 'user' | 'assistant' | 'system';
export interface ChatReactionDTO { emoji: string; reactedAt: string; }
export interface ChatMessageDTO { id: string; clientMessageId?: string; role: MessageRole; text: string; occurredAt: string; incomingReadAt?: string | null; reaction?: ChatReactionDTO; }
export interface MessageThreadDTO {
  creator: Pick<CreatorSummaryDTO, 'id' | 'slug' | 'displayName' | 'avatarUrl' | 'verified'>;
  lastMessagePreview: string | null;
  lastMessageRole: MessageRole | null;
  lastMessageAt: string;
  unreadCount: number;
}
export interface MessagesUnreadDTO { totalUnread: number; items: Array<{ creatorId: string; unreadCount: number }>; }
export interface MessageThreadListDTO { items: MessageThreadDTO[]; nextCursor: string | null; }
export interface ChatHistoryDTO extends PaginatedResponse<ChatMessageDTO> { creator: CreatorSummaryDTO; unreadCount?: number; }
export interface MessagesStateDTO { enabled: boolean; chatHistory: boolean; longTermMemory: boolean; termsAccepted: boolean; privacyAccepted: boolean; termsVersion: string | null; privacyVersion: string | null; memoryConsentRequired?: boolean; disclosureRequired: boolean; onboardingCompleted: boolean; disclosureVersion: number | null; onboardingCompletedAt: string | null; memoryOptIn: boolean; memoryOptInAt: string | null; ageAssuranceRequired?: boolean; aiAvailable?: boolean; giftTestEnabled?: boolean; }
export interface SendMessageDTO { userMessageId: string; status?: 'pending' | 'completed' | 'ghosted'; response?: ChatMessageDTO; }

export interface CreatorBot {
  id: string; creatorId: string; telegramBotId: string; telegramUsername: string;
  status: CreatorBotStatus; miniAppEnabled: boolean;
  affiliateProgramStatus: AffiliateProgramStatus; commissionPermille: number | null;
  durationMonths: number | null; gpointAffiliateUrl: string | null;
  gpointAffiliatePeerId: string | null; lastVerifiedAt: string | null;
}

export interface AffiliateClick {
  id: string; userId: string; creatorId: string; creatorBotId: string;
  affiliateLinkId: string; placement: AffiliateClickPlacement;
  source?: string; campaign?: string; clickedAt: string;
}

export interface AffiliateEvidence {
  source: 'GPOINT_CLICK' | 'TELEGRAM_AFFILIATE_REVENUE' | 'SELLER_PAYMENT';
  observedAt: string; externalReference?: string; stars?: number;
  commissionPermille?: number; notes?: string;
}

export function affiliateCommission(stars: number, commissionPermille: number): number {
  if (!Number.isInteger(stars) || stars < 0) throw new Error('stars must be a non-negative integer');
  if (!Number.isInteger(commissionPermille) || commissionPermille < 0 || commissionPermille > 1000) {
    throw new Error('commission_permille must be an integer from 0 to 1000');
  }
  return Math.floor(stars * commissionPermille / 1000);
}

export function parseAffiliateUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 't.me') throw new Error('affiliate URL must be an https://t.me link');
  if (!url.searchParams.has('ref') && !url.searchParams.has('startapp') && !url.searchParams.has('start')) {
    throw new Error('affiliate URL has no Telegram referral parameter');
  }
  return url;
}
