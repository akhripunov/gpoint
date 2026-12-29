import { ChannelSelectionOwner, clearChannelSelectionHint, readChannelSelectionHint } from "./channel-selection-resume";
import { ModelProfileContentHeading, ModelProfileGrid, ModelProfileTile, ModelProfileSwitcher, ModelProfileAbout } from "../../../packages/contracts/src/model-profile-content.js";
import { ReelCard } from "./reel-card";
import { ProfileGPointMenu, ProfileSettingsRow } from "./profile-settings-row";
import { SelectField } from "./ui/components";
import { ModelProfileHeader } from "../../../packages/contracts/src/model-profile-header.js";
import { PostCard } from "./post-card";
import { shouldRetryFeed, feedRetryDelay } from "./feed-retry.js";
import { ChannelConnection } from "./channel-connection";
import { NativeChannelRecovery, SavedChannelRecovery } from "./saved-channel-recovery";
import { translateFor, tr, resolveLanguage, getTelegramLanguageCode, setLanguage, getLanguage, type AppLanguage, type LanguagePreference, supportedLanguages } from "./i18n";
import { updateAppLanguage } from "./api/client";
import "./boot-diagnostics";
import { installTelegramViewport } from "./telegram-viewport.js";
import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  auth,
  getFeedPost,
  ageAssuranceState,
  acceptCreatorPolicy,
  type AgeAssuranceDTO,
  type CreatorPolicyNoticeDTO,
  creator,
  creatorMe,
  creatorOnboarding,
  creatorSubmit,
  engagement,
  explore,
  feedFollowing,
  feedForYou,
  follow,
  following,
  likePost,
  mediaUrl,
  posts,
  reels,
  unlikePost,
  vipClick,
  preferences,
  removePreference,
  resetPreferences,
  setPreference,
  selfAttest18Plus,
  telegramChannel,
  updateUserProfile,
  myStarsTransactions,
} from "./api/client";
import {
  BadgeCheck,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Compass,
  Grid3X3,
  House,
  List,
  MessageCircle,
  Pencil,
  Search,
  Share2,
  Settings,
  Settings2,
  Sparkles,
  Star,
  SquarePlay,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { PostDTO, StarsActivityItemDTO } from "../../../packages/contracts/src/index.js";
import { AvatarImage, BackButton, BottomNav, GPointMenu, GPointToastProvider, ProfileModeSwitch, SubpageHeader, useGPointToast } from "./ui";
import { creatorChannelAvatarSource } from "./avatar-display.js";
import { GiftSheet } from "./gifts-ui";
import { MessagesUnreadProvider, useMessagesUnread } from "./messages-unread";
import { GPointAppHeader, GPointLogo } from "./ui/brand";
import { userProfileCounts } from "./user-profile-data.js";
import { hasCreatorModeAccess } from "./profile-mode.js";
import { messagesPath, messagesRouteFromLocation } from "./messages-routing";
import { miniAppPostPath, miniAppPostIdFromLocation, miniAppViewPath, miniAppViewFromLocation, miniAppLaunchFromLocation, miniAppTelegramReopenUrl } from "./miniapp-location";
import { readPremiumReferralPreview } from "./premium-referral-fixtures.js";
import { PremiumCard, UserReferralScreen } from "./premium-referral-ui";
import {
  canonicalModelProfileUrl,
  modelHandleFromStartParam,
  miniAppModelProfilePath,
  miniAppModelRouteFromLocation,
  modelRouteFromLocation,
  shouldRetryModelProfileQuery,
  telegramModelStartParam,
} from "./model-routing";
import "./style.css";
import "./ui/tokens.css";
import "./ui/telegram-viewport.css";
import { BootErrorBoundary, markBootStage } from "./boot-diagnostics";
const AdminPanel = lazy(() => import("./platform-ui").then(m => ({ default: m.AdminPanel })));
const CreatorWorkspaceDashboard = lazy(() => import("./platform-ui").then(m => ({ default: m.CreatorWorkspaceDashboard })));
const MessagesInbox = lazy(() => import("./messages-ui").then(m => ({ default: m.MessagesInbox })));
const ModelChat = lazy(() => import("./messages-ui").then(m => ({ default: m.ModelChat })));

const disposeTelegramViewport = installTelegramViewport();
if (import.meta.hot) import.meta.hot.dispose(disposeTelegramViewport);
markBootStage("TELEGRAM_GLOBAL_READY", { telegramGlobalPresent: Boolean((window as any).Telegram?.WebApp) });
console.info("[GPoint] build", {
  APP_BUILD_SHA: __GPOINT_BUILD_SHA__,
  APP_BUILD_TIME: __GPOINT_BUILD_TIME__,
});
type Screen =
  | "for-you"
  | "explore"
  | "reels"
  | "vip"
  | "profile"
  | "account"
  | "admin"
  | "following"
  | "messages"
  | "chat"
  | "stars"
  | "settings"
  | "invite-friends";
const isReferenceVisualFixture = import.meta.env.DEV && new URLSearchParams(window.location.search).get("referenceFixture") === "1";
const V = ({ on }: { on?: boolean }) =>
  on ? <span className="verified">✓</span> : null;
function VipButton({
  offerId,
  placement,
}: {
  offerId: string;
  placement: string;
}) {
  const m = useMutation({ mutationFn: () => vipClick(offerId, placement) });
  return (
    <>
      <button
        disabled={m.isPending}
        onClick={() =>
          m.mutate(undefined, {
            onSuccess: (r) =>
              window.open(r.redirectUrl, "_blank", "noopener,noreferrer"),
          })
        }
      >
        {m.isPending ? "OPENING…" : "GET VIP ↗"}
      </button>
      {m.isError && (
        <small role="alert">{tr("VIP link unavailable. Try again.")}</small>
      )}
    </>
  );
}
function Card({
  c,
  open,
  surface,
  compact = false,
}: {
  c: any;
  open: (c: any) => void;
  surface?: string;
  compact?: boolean;
}) {
  const isExploreCard = compact;
  const ref = useRef<HTMLElement>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((x) => x.isIntersecting))
          engagement("CREATOR_IMPRESSION", "CREATOR", c.id, surface).catch(
            () => undefined,
          );
      },
      { threshold: 0.6 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [c.id, surface]);
  return (
    <article
      ref={ref}
      className={`creator-card${isExploreCard ? " explore-creator-card" : ""}`}
      role="button"
      tabIndex={0}
      onClick={() => {
        engagement("CREATOR_PROFILE_VIEW", "CREATOR", c.id, surface).catch(
          () => undefined,
        );
        open(c);
      }}
      onKeyDown={(e) => {
        // Let nested controls, including the recommendation menu's native
        // <summary>, handle their own keyboard activation.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open(c);
        }
      }}
    >
      <div
        className="cover"
        data-has-cover={Boolean(c.coverUrl || c.avatarUrl)}
        style={{ background: "linear-gradient(145deg, #322b35, #121821)" }}
      >
        {(c.coverUrl || c.avatarUrl) && !coverFailed ? <img src={mediaUrl(c.coverUrl || c.avatarUrl)} alt={`${c.displayName} creator profile`} loading="lazy" onError={() => setCoverFailed(true)} /> : <span className="cover-fallback" aria-hidden="true">{c.displayName.slice(0, 2).toUpperCase()}</span>}
      </div>
      <div className="card-copy">
        <AvatarImage src={c.avatarUrl} name={c.displayName} imageClassName="creator-avatar" fallbackClassName="creator-avatar creator-avatar-fallback" fallbackLength={2} />
        <div className="name-line">
          <strong>{c.displayName}</strong>
          <V on={c.verified} />
        </div>
        {!isExploreCard && <>
          <span className="handle">@{c.slug}</span>
          {c.telegramUsername && <span className="handle telegram-channel-handle">{tr("Telegram · @")}{c.telegramUsername}</span>}
          {c.telegramTitle && c.telegramTitle !== c.displayName && <span className="handle telegram-channel-title">{tr("Telegram channel ·")} {c.telegramTitle}</span>}
          {c.bio && <p>{c.bio}</p>}
          {c.telegramDescription && c.telegramDescription !== c.bio && <p className="telegram-channel-description">{c.telegramDescription}</p>}
        </>}
      </div>
      <PreferenceMenu entityType="CREATOR" entityId={c.id} creatorId={c.id} />
    </article>
  );
}
function Following() {
  const q = useQuery({ queryKey: ["following"], queryFn: following });
  if (q.isLoading)
    return (
      <div className="empty">
        <h3>{tr("Loading followed creators")}</h3>
      </div>
    );
  if (q.isError)
    return (
      <div className="empty">
        <h3>{tr("Following is unavailable")}</h3>
      </div>
    );
  if (!q.data?.items?.length)
    return (
      <div className="empty">
        <h3>{tr("Your following feed is quiet")}</h3>
        <p>{tr("Follow a creator in Explore to see new posts and Reels here.")}</p>
      </div>
    );
  return (
    <div className="free-grid">
      {q.data.items.map((p: any) => (
        <article key={p.id} className="free-tile tile-1">
          <strong>{p.creator.displayName}</strong>
          <span>
            {p.isReel ? "REEL" : "POST"} · {p.caption ?? "New content"}
          </span>
        </article>
      ))}
    </div>
  );
}
function Explore({
  tab,
  setTab,
  open,
}: {
  tab: string;
  setTab: (x: string) => void;
  open: (c: any) => void;
}) {
  const [search, setSearch] = useState("");
  const [searchExpanded, setSearchExpanded] = useState(false);
  const isFollowing = tab === "Following";
  const q = useInfiniteQuery({
    queryKey: ["explore", tab],
    queryFn: ({ pageParam }) => explore(tab, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    enabled: !isFollowing,
  });
  const items = q.data?.pages.flatMap((x) => x.items) ?? [];
  const filteredItems = search.trim()
    ? items.filter((creator) => `${creator.displayName} ${creator.slug} ${creator.telegramTitle ?? ""} ${creator.telegramUsername ?? ""} ${creator.telegramDescription ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    : items;
  return (
    <>
      <section className="explore-heading">
        <h1>{tr("Explore")}</h1>
      </section>
      <div className="explore-controls">
        {!isFollowing && <label className={`explore-search${searchExpanded ? " expanded" : ""}`}>
          <button type="button" aria-label={tr("Search creators")} aria-expanded={searchExpanded} onClick={() => setSearchExpanded((value) => !value)}><Search size={20} aria-hidden="true" /></button>
          <input tabIndex={searchExpanded ? 0 : -1} value={search} onChange={(event) => setSearch(event.target.value)} aria-label={tr("Search loaded creators")} placeholder={tr("Search creators")} />
        </label>}
        <div className="segmented explore-filters" role="group" aria-label={tr("Explore filters")} tabIndex={0}>
          {["Trending", "Popular", "New", "For You", "Following"].map((x) => (
            <button
              type="button"
              className={tab === x ? "selected" : ""}
              onClick={(event) => {
                setTab(x);
                if (x === "For You" || x === "Following") {
                  event.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
                }
              }}
              key={x}
            >
              {x}
            </button>
          ))}
        </div>
      </div>
      {isFollowing ? (
        <Following />
      ) : (
        <>
          {q.isLoading && (
            <div className="empty">
              <span>◌</span>
              <h3>{tr("Finding your next world")}</h3>
              <p>{tr("Loading from GPoint.")}</p>
            </div>
          )}
          {q.isError && (
            <div className="empty">
              <span>!</span>
              <h3>{tr("Explore is unavailable")}</h3>
              <p>{tr("Try again in a moment.")}</p>
              <button className="primary" onClick={() => q.refetch()}>{tr("Retry")}
              </button>
            </div>
          )}
          {q.data && (
            <>
              <div className="creator-grid" aria-live="polite">
                {filteredItems.map((c) => (
                  <Card
                    c={c}
                    open={open}
                    surface={tab === "For You" ? "FOR_YOU" : undefined}
                    compact
                    key={c.id}
                  />
                ))}
              </div>
              {search && !filteredItems.length && <div className="empty explore-no-results"><h3>{tr("No creators found")}</h3><p>{tr("Try a different name or handle.")}</p></div>}
              {q.hasNextPage && (
                <button
                  className="primary"
                  onClick={() => q.fetchNextPage()}
                  disabled={q.isFetchingNextPage}
                >{tr("Load more")}
                </button>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
function Profile({ slug, back, message, openPost }: { slug: string; back: () => void; message: (slug: string) => void; openPost: (id: string) => void }) {
  const qc = useQueryClient();
  const [shareStatus, setShareStatus] = useState("");
  const q = useQuery({
    queryKey: ["creator", slug],
    queryFn: () => creator(slug),
    retry: shouldRetryModelProfileQuery,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });
  const [tab, setTab] = useState("Posts");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const f = useMutation({
    mutationFn: (v: boolean) => follow(q.data!.id, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["creator", slug] }),
  });
  const p = useQuery({
    queryKey: ["posts", q.data?.id],
    queryFn: () => posts(q.data!.id),
    enabled: !!q.data,
  });
  if (q.isLoading)
    return (
      <div className="empty">
        <h3>{tr("Loading model")}</h3>
      </div>
    );
  if (!q.data)
    return (
      <div className="empty">
        <h3>{tr("Model unavailable")}</h3>
        <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()}>{tr("Retry")}</button>
        <button className="back" onClick={back}>{tr("← Back")}
        </button>
      </div>
    );
  const c = q.data;
  // Ownership is evaluated for the opened creator by the profile endpoint.
  // An unknown result never enables gifting, including during an API failure.
  const canSendGift = !q.isError && c.viewerOwnsCreator === false;
  const giftOwnershipUnknown = q.isError || c.viewerOwnsCreator == null;
  const profilePosts = p.data?.items ?? c.posts;
  const fixturePostCount = (c as typeof c & { postsCount?: number }).postsCount;
  const postCount = isReferenceVisualFixture
    ? fixturePostCount ?? profilePosts.length
    : profilePosts.length;
  const mediaPosts = profilePosts.flatMap((post) => post.media.map((media) => ({ post, media })));
  const reelPosts = mediaPosts.filter(({ media }) => media.kind === "VIDEO");
  const shareProfile = async () => {
    const url = canonicalModelProfileUrl(c.slug);
    const telegram = (window as Window & {
      Telegram?: { WebApp?: { openTelegramLink?: (target: string) => void } };
    }).Telegram?.WebApp;
    if (telegram?.openTelegramLink) {
      telegram.openTelegramLink(
        `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(c.displayName)}`,
      );
      return;
    }
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: c.displayName, url });
        return;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareStatus("Profile link copied");
      return;
    } catch {
      window.prompt("Copy this model profile link", url);
      setShareStatus("Copy the canonical model profile link");
    }
  };
  return (
    <section className="profile-view model-profile" aria-label={`${c.displayName} model profile`}>
      <ModelProfileHeader
        avatar={<AvatarImage src={creatorChannelAvatarSource(c)} name={c.displayName} fallbackLength={2} alt={`${c.displayName} avatar`} />}
        name={c.displayName} verified={c.verified}
        verification={<BadgeCheck size={19} className="model-profile-verified" aria-label={tr("Verified")} />}
        controls={<>
          <button type="button" className={`model-profile-follow${c.following ? " following" : ""}`} disabled={f.isPending} onClick={() => f.mutate(!c.following)}>{c.following ? "Following" : "Follow"}</button>
          <button type="button" className="model-profile-message" onClick={() => message(c.slug)} aria-label={`Message ${c.displayName}`}><MessageCircle size={18} strokeWidth={1.8} aria-hidden="true" />{tr("Message")}</button>
          <button type="button" className="model-profile-share" onClick={shareProfile} aria-label={`Share ${c.displayName}'s model profile`}><Share2 size={20} strokeWidth={1.7} aria-hidden="true" /></button>
        </>}
        afterControls={<>
          {canSendGift && <GiftSheet creatorName={c.displayName} creatorId={c.id} source="profile" triggerClassName="model-profile-gift" />}
          {giftOwnershipUnknown && <div className="model-profile-gift" role="status">
            <span>{tr("Gift availability could not be checked")}</span>{" "}
            <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()}>{tr("Retry gift availability")}</button>
          </div>}
          {shareStatus && <small className="model-profile-share-status" role="status">{shareStatus}</small>}
        </>}
        stats={<><span><strong>{postCount}</strong><small>{tr("Posts")}</small></span><span><strong>{Intl.NumberFormat(getLanguage(), { notation: "compact" }).format(c.followersCount)}</strong><small>{tr("Followers")}</small></span></>}
      />
      <div className="model-profile-main">
      {c.vipOffer && (
        <div className="vip-card">
          <div>
            <p className="eyebrow">{tr("VIP ACCESS")}</p>
            <h3>{c.vipOffer.title}</h3>
            <p>{c.vipOffer.description}</p>
          </div>
          <button
            onClick={async () => {
              const r = await vipClick(c.vipOffer!.id, "CREATOR_PROFILE");
              window.open(r.redirectUrl, "_blank", "noopener,noreferrer");
            }}
          >{tr("GET VIP ↗")}
          </button>
          <small>{tr("Payment happens in the creator's Telegram seller flow.")}</small>
        </div>
      )}
      <ModelProfileContentHeading
        selector={<ModelProfileSwitcher active={tab.toLowerCase() as 'posts'|'media'|'reels'}
          labels={{posts:tr("Posts"),media:tr("Media"),reels:tr("Reels")}}
          onChange={next=>setTab(({posts:"Posts",media:"Media",reels:"Reels"})[next])} />}
        layout={<div className="model-profile-view-toggle" role="group" aria-label={tr("Post layout")}>
          <button type="button" className={layout === "grid" ? "selected" : ""} aria-label={tr("Grid view")} aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid3X3 size={19} aria-hidden="true" /></button>
          <button type="button" className={layout === "list" ? "selected" : ""} aria-label={tr("List view")} aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={20} aria-hidden="true" /></button>
        </div>}
      />
      {tab === "Posts" && layout === "list" && <div className="model-profile-post-list">{profilePosts.map(post => <PostCard key={post.id} post={{...post, creator:c}} />)}</div>}
      {tab === "Posts" && layout === "grid" && (
        <ModelProfileGrid layout={layout}>
          {profilePosts.map((post) => <ProfilePostTile key={post.id} post={post} open={() => openPost(post.id)} />)}
        </ModelProfileGrid>
      )}
      {tab === "Media" && (
        <ModelProfileGrid layout={layout}>
          {mediaPosts.map(({ media, post }) => <ProfileMediaTile key={media.id} media={media} name={c.displayName} caption={post.caption} open={() => openPost(post.id)} />)}
        </ModelProfileGrid>
      )}
      {tab === "Reels" && (
        <ModelProfileGrid layout={layout}>
          {reelPosts.map(({ media, post }) => <ProfileMediaTile key={media.id} media={media} name={c.displayName} caption={post.caption} open={() => openPost(post.id)} />)}
        </ModelProfileGrid>
      )}
      {(tab === "Posts" && !profilePosts.length || tab === "Media" && !mediaPosts.length || tab === "Reels" && !reelPosts.length) &&
        <p className="model-profile-empty">{tr(tab === "Posts" ? "No posts yet." : tab === "Media" ? "No media yet." : "No reels yet.")}</p>}
      {(c.bio || c.tags.length > 0 || c.telegramUsername || c.telegramTitle || c.telegramDescription) && <ModelProfileAbout label={`${tr("About")} ${c.displayName}`} bio={c.bio}>
        {c.telegramUsername && <p>{tr("Telegram · @")}{c.telegramUsername}</p>}
        {c.telegramTitle && c.telegramTitle !== c.displayName && <p>{tr("Telegram channel ·")} {c.telegramTitle}</p>}
        {c.telegramDescription && c.telegramDescription !== c.bio && <p>{c.telegramDescription}</p>}
        {c.tags.length > 0 && <div className="model-profile-tags">{c.tags.map((tag) => <span key={tag}>#{tag}</span>)}</div>}
      </ModelProfileAbout>}
      </div>
    </section>
  );
}
function ProfileMediaTile({ media, name, caption, open }: { media: PostDTO["media"][number]; name: string; caption: string | null; open: () => void }) {
  return <ModelProfileTile src={mediaUrl(media.readUrl)} kind={media.kind} name={name} caption={caption} onOpen={open} />;
}
function ProfilePostTile({ post, open }: { post: PostDTO; open: () => void }) {
  const media = post.media[0];
  return <ModelProfileTile src={media ? mediaUrl(media.readUrl) : undefined} kind={media?.kind}
    name={post.creator?.displayName || "Model"} caption={post.caption} onOpen={open}
    previewMedia={post.media.slice(0, 4).map(item => ({ src: mediaUrl(item.readUrl), kind: item.kind }))}
    mediaCount={post.media.length} mediaCountLabel={`${tr("Media")}: ${post.media.length}`} />;
}
function RealReels({ open }: { open: (slug: string) => void }) {
  const q = useInfiniteQuery({
    queryKey: ["reels"],
    queryFn: ({ pageParam }) => reels(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((x) => x.items) ?? [];
  const viewerRef = useRef<HTMLElement>(null);
  const loadRef = useRef<HTMLButtonElement>(null);
  const attemptedCursor = useRef<string | null>(null);
  const nextCursor = q.data?.pages.at(-1)?.nextCursor;
  useEffect(() => {
    const root = viewerRef.current, target = loadRef.current;
    if (!root || !target || !nextCursor || q.isFetchingNextPage || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && attemptedCursor.current !== nextCursor) {
        attemptedCursor.current = nextCursor;
        void q.fetchNextPage();
      }
    }, { root, rootMargin: '100% 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [nextCursor, q.isFetchingNextPage, q.fetchNextPage]);
  return (
    <section className="reels" ref={viewerRef}>
      <h2 className="visually-hidden">{tr("Reels")}</h2>
      {q.isLoading && (
        <div className="empty">
          <h3>{tr("Loading reels")}</h3>
        </div>
      )}
      {q.isError && (
        <div className="empty">
          <h3>{tr("Reels unavailable")}</h3>
          <button className="primary" onClick={() => q.refetch()}>{tr("Retry")}
          </button>
        </div>
      )}
      {q.isSuccess && items.length === 0 && <div className="empty"><p>{tr("No reels yet")}</p></div>}
      {items.map((r: any) => (
        <ReelCard key={r.id} reel={r} open={open} vip={r.creator?.vipOffer ? <VipButton offerId={r.creator.vipOffer.id} placement="REEL" /> : undefined} />
      ))}
      {q.hasNextPage && (
        <button
          ref={loadRef}
          className="primary reel-load-more"
          disabled={q.isFetchingNextPage}
          onClick={() => q.fetchNextPage()}
        >
          {tr(q.isFetchingNextPage ? "Loading…" : "Load more reels")}
        </button>
      )}
    </section>
  );
}
function CreatorArea() {
  const q = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe });
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [bio, setBio] = useState("");
  const m = useMutation({
    mutationFn: () =>
      creatorOnboarding({ displayName: name, slug, bio, tags: [] }),
    onSuccess: () => q.refetch(),
  });
  const s = useMutation({
    mutationFn: creatorSubmit,
    onSuccess: () => q.refetch(),
  });
  if (q.isLoading)
    return (
      <div className="empty">
        <h3>{tr("Loading creator workspace")}</h3>
      </div>
    );
  const c = q.data?.creator;
  if (!c)
    return (
      <section className="account">
        <p className="eyebrow">{tr("CREATOR PLATFORM")}</p>
        <h1>{tr("Become a Creator")}</h1>
        <p className="profile-bio">{tr("Build a public profile, publish free content and configure your Telegram VIP destination.")}
        </p>
        <input
          aria-label={tr("Display name")}
          placeholder={tr("Display name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label={tr("Slug")}
          placeholder={tr("slug")}
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <textarea
          aria-label={tr("Bio")}
          placeholder={tr("Bio")}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />
        <button
          className="primary"
          disabled={m.isPending || !name || !slug}
          onClick={() => m.mutate()}
        >{tr("Create draft")}
        </button>
        {m.isError && <p role="alert">{tr("Could not create draft.")}</p>}
      </section>
    );
  return (
    <section className="account">
      <p className="eyebrow">{tr("CREATOR PLATFORM")}</p>
      <h1>{tr("Creator Dashboard")}</h1>
      <div className="tag-row">
        <span className="tag">{c.status}</span>
        <span className="muted">@{c.slug}</span>
      </div>
      <h3>{c.displayName}</h3>
      <p className="profile-bio">{c.bio || "Add a bio in profile settings."}</p>
      {c.moderationReason && (
        <p role="alert">{tr("Moderation note:")} {c.moderationReason}</p>
      )}
      <div className="empty">
        <p>{tr("Content, media, VIP and analytics are available through the creator API.")}
        </p>
        <button
          className="primary"
          disabled={
            s.isPending || c.status === "PENDING" || c.status === "APPROVED"
          }
          onClick={() => s.mutate()}
        >
          {c.status === "PENDING" ? "Under review" : "Submit for moderation"}
        </button>
      </div>
    </section>
  );
}
function CreatorConnectionConfirmation({
  channel,
  onContinue,
}: {
  channel?: any;
  onContinue: () => void;
}) {
  return (
    <section className="account">
      <p className="eyebrow">{tr("CREATOR ONBOARDING")}</p>
      <h1>{tr("✓ Channel connected")}</h1>
      <h2>{channel?.title || "Telegram channel"}</h2>
      <p className="profile-bio">{tr("GPoint is connected and ready to import new posts automatically.")}
      </p>
      <button className="primary" onClick={onContinue}>{tr("Continue to Creator tools")}
      </button>
    </section>
  );
}
function CreatorChannelOnboarding() {
  const client = useQueryClient();
  return <ChannelConnection onConnected={() => { void client.invalidateQueries({ queryKey: ["creator-me"] }); }} />;
}

function CreatorDashboard({ openProfile }: { openProfile: (slug: string) => void }) {
  const q = useQuery({
    queryKey: ["creator-me"],
    queryFn: creatorMe,
    refetchInterval: (query) => (query.state.data?.creator ? false : 2000),
  });
  const [confirmation, setConfirmation] = useState<any>(null);
  const [tools, setTools] = useState(false);
  useEffect(() => {
    const connected = (event: Event) =>
      setConfirmation((event as CustomEvent).detail || {});
    const requested = () => setTools(true);
    window.addEventListener("gpoint:creator-connected", connected);
    window.addEventListener("gpoint:creator-tools-requested", requested);
    return () => {
      window.removeEventListener("gpoint:creator-connected", connected);
      window.removeEventListener("gpoint:creator-tools-requested", requested);
    };
  }, []);
  if (q.isLoading)
    return (
      <section className="account">
        <div className="empty">{tr("Preparing creator workspace…")}</div>
      </section>
    );
  if (confirmation && !tools)
    return (
      <CreatorConnectionConfirmation
        channel={confirmation}
        onContinue={() => setTools(true)}
      />
    );
  if (!q.data?.creatorRegistered) return <CreatorChannelOnboarding />;
  return <Suspense fallback={<div className="empty" role="status">{tr("Preparing creator workspace…")}</div>}><CreatorWorkspaceDashboard openProfile={openProfile} /></Suspense>;
}
function ProfileStatCard({ label, value, icon: Icon }: { label: string; value: number | null; icon: LucideIcon }) {
  return (
    <div className="profile-stat-card" aria-label={`${label}: ${value === null ? "unavailable" : value}`}>
      <span className="profile-stat-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>
      <strong>{value === null ? "—" : value}</strong>
      <span>{tr(label)}</span>
      {value === null && <small className="profile-stat-unavailable">{tr("Unavailable")}</small>}
    </div>
  );
}
const languageName = (language: LanguagePreference) => language === null ? tr("Automatic (Telegram)") : language === "ru" ? "Русский" : language === "en" ? "English" : new Intl.DisplayNames([language], { type: "language" }).of(language) ?? language;
function MyProfile({
  user,
  onBecomeCreator,
  creatorModeAvailable,
  onUserUpdate,
  onOpenStars,
  onOpenReferrals,
  premiumPreview,
  onOpenSettings,
}: {
  user: any;
  onBecomeCreator: () => void;
  creatorModeAvailable: boolean;
  onUserUpdate: (user: any) => void;
  onOpenStars: () => void;
  onOpenReferrals: () => void;
  premiumPreview: ReturnType<typeof readPremiumReferralPreview>;
  onOpenSettings: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const editFormRef = useRef<HTMLFormElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const editPanelRef = useRef<HTMLDivElement>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    setDisplayName(user?.displayName ?? "");
    setUsername(user?.username ?? "");
  }, [user?.displayName, user?.username]);
  useLayoutEffect(() => {
    if (editPanelRef.current) editPanelRef.current.inert = !editing;
    if (editing) editFormRef.current?.focus({ preventScroll: true });
  }, [editing]);
  const cancelEditing = () => {
    setDisplayName(user?.displayName ?? "");
    setUsername(user?.username ?? "");
    setSaveError("");
    setEditing(false);
    editButtonRef.current?.focus({ preventScroll: true });
  };
  const saveIdentity = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setSaveError("");
    try {
      const update: { displayName?: string; username?: string } = {};
      if (displayName.trim() !== user?.displayName) update.displayName = displayName;
      if (username.trim().replace(/^@/, "").toLowerCase() !== user?.username) update.username = username;
      const next = Object.keys(update).length ? await updateUserProfile(update) : user;
      onUserUpdate({ ...user, ...next });
      setEditing(false);
      editButtonRef.current?.focus({ preventScroll: true });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to save profile");
    } finally {
      setSaving(false);
    }
  };
  const counts = userProfileCounts(user);
  return (
    <section className="my-profile">
      <div className="profile-identity-header">
        <span className="profile-avatar" data-tone={user?.avatarColor ?? 0}>{user?.initials || "G"}</span>
        <div className="profile-name-block">
          <p className="eyebrow">{tr("MY PROFILE")}</p>
          <h1>{user?.displayName || tr("GPoint member")}</h1>
          <span className="handle">@{user?.username || "gpoint-member"}</span>
        </div>
        <button ref={editButtonRef} className="profile-edit-button" type="button" aria-label={tr("Edit Profile")} title={tr("Edit Profile")}
          aria-expanded={editing} aria-controls="profile-edit-panel" disabled={saving}
          onClick={() => { if (editing) cancelEditing(); else { setSaveError(""); setEditing(true); } }}>
          <Pencil size={17} strokeWidth={1.8} />
        </button>
      </div>
      <div id="profile-edit-panel" ref={editPanelRef} className={`profile-edit-panel${editing ? " is-open" : ""}`} aria-hidden={!editing}>
        <div className="profile-edit-panel-content">
          <form ref={editFormRef} tabIndex={-1} aria-label={tr("Edit Profile")} className="profile-edit-form" onSubmit={saveIdentity}>
            <label>{tr("Display name")}<input autoComplete="nickname" maxLength={40} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
            <label>{tr("Username")}<input autoComplete="username" maxLength={33} required value={username} onChange={(event) => setUsername(event.target.value.replace(/^@/, ""))} /></label>
            <p className="profile-edit-hint">{tr("Changing your display name does not change your username.")}</p>
            {saveError && <p className="profile-edit-error" role="alert">{saveError}</p>}
            <div className="profile-edit-actions">
              <button type="button" className="gpoint-button gpoint-button-secondary" disabled={saving} onClick={cancelEditing}>{tr("Cancel")}</button>
              <button type="submit" className="gpoint-button gpoint-button-primary" disabled={saving}>{tr(saving ? "Saving…" : "Save profile")}</button>
            </div>
          </form>
        </div>
      </div>
      <PremiumCard previewState={premiumPreview.premiumState} onInviteFriends={onOpenReferrals} longTimerPreview={premiumPreview.longTimerPreview} />
      <div className="profile-stats" aria-label={tr("Profile information")}>
        <ProfileStatCard label="Saved" value={counts.saved} icon={Bookmark} />
        <ProfileStatCard label="Following" value={counts.following} icon={Users} />
      </div>
      <div className="profile-space-block">
        <p className="eyebrow">{tr("YOUR SPACE")}</p>
        <div className="profile-settings">
          <ProfileSettingsRow
            icon={Star}
            title={tr("Payment history")}
            subtitle="Transaction history"
            onClick={onOpenStars}
          />
          <ProfileSettingsRow
            icon={Users}
            title={tr("Invite friends")}
            subtitle="Earn extra free chat time"
            onClick={onOpenReferrals}
          />
          <ProfileSettingsRow
            icon={Settings2}
            title={tr("Settings")}
            subtitle="Account, privacy and more"
            onClick={onOpenSettings}
          />
        </div>
      </div>
      <ProfileGPointMenu />
      {!creatorModeAvailable && <div className="profile-recommendations">
        <p className="eyebrow">{tr("RECOMMENDATIONS")}</p>
        <button className="profile-action-card creator-action" onClick={onBecomeCreator} type="button">
          <span className="action-glyph" aria-hidden="true"><Sparkles size={22} strokeWidth={1.7} /></span>
          <span>
            <strong>{tr("Become a creator")}</strong>
            <small>{tr("Create content and start earning")}</small>
          </span>
          <ChevronRight size={21} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>}
    </section>
  );
}

function ProfileSettings({ back, languagePreference, onLanguageChange }: {
  back: () => void;
  languagePreference: LanguagePreference;
  onLanguageChange: (language: LanguagePreference) => Promise<void>;
}) {
  const [languageOpen, setLanguageOpen] = useState(false);
  const [languageError, setLanguageError] = useState(false);
  const [languageSaving, setLanguageSaving] = useState(false);
  return (
    <section className="account profile-settings-page">
      <SubpageHeader title="Settings" onBack={back} />
      <div className="profile-settings">
        <ProfileSettingsRow icon={Settings2} title={tr("App language")} subtitle={languageName(languagePreference)}
          onClick={() => { setLanguageError(false); setLanguageOpen(!languageOpen); }} />
        {languageOpen && <div className="profile-language-options" role="group" aria-label={tr("App language")}>
          {([null, ...supportedLanguages] as const).map(lang => <button key={lang ?? "automatic"} type="button"
            className="gpoint-button gpoint-button-secondary" aria-pressed={languagePreference === lang} disabled={languageSaving}
            onClick={async () => {
              setLanguageSaving(true); setLanguageError(false);
              try { await onLanguageChange(lang); setLanguageOpen(false); }
              catch { setLanguageError(true); }
              finally { setLanguageSaving(false); }
            }}>{languageName(lang)}</button>)}
          {languageError && <p role="alert">{tr("Couldn't save changes. Try again.")}</p>}
        </div>}
      </div>
    </section>
  );
}

function StarsActivityRow({ item }: { item: StarsActivityItemDTO }) {
  const typeLabel = item.type === "refund" ? "Telegram Stars refund" : "Telegram Stars purchase";
  const statusLabel = item.status === "refund_pending" ? "Refund pending" : item.status === "refunded" ? "Refunded" : "Confirmed";
  const amount = `${item.amountStars < 0 ? "−" : "+"}${Math.abs(item.amountStars)} Stars`;
  const occurredAt = new Intl.DateTimeFormat(getLanguage(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.occurredAt));
  return (
    <article className="stars-activity-row">
      <span className="stars-activity-icon" aria-hidden="true"><Star size={18} strokeWidth={1.8} /></span>
      <span className="stars-activity-details">
        <strong>{item.description || tr(typeLabel)}</strong>
        <small>{occurredAt}</small>
        <span className={`stars-activity-status stars-activity-status-${item.status}`}>{tr(statusLabel)}</span>
      </span>
      <strong className={`stars-activity-amount${item.amountStars > 0 ? " is-positive" : ""}`} aria-label={amount}>{amount}</strong>
    </article>
  );
}

function TelegramStarsActivity({ back }: { back: () => void }) {
  const activity = useInfiniteQuery({
    queryKey: ["me", "stars", "transactions"],
    queryFn: ({ pageParam }) => myStarsTransactions(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
  const items = activity.data?.pages.flatMap((page) => page.items) ?? [];
  const paymentsEnabled = activity.data?.pages[0]?.paymentsEnabled;
  return (
    <section className="stars-activity" aria-label={tr("Payment history")}>
      <SubpageHeader title="Payment history" subtitle="Your Stars activity in GPoint." onBack={back} backLabel="Back to profile" />
      {paymentsEnabled === false && <p className="stars-payments-notice" role="status">{tr("Telegram Stars payments are currently unavailable.")}</p>}
      {activity.isPending && <div className="stars-activity-state" role="status" aria-busy="true">{tr("Loading activity…")}</div>}
      {activity.isError && <div className="stars-activity-state" role="alert"><p>{tr("We couldn’t load your Stars activity.")}</p><button className="gpoint-button" type="button" onClick={() => { void activity.refetch(); }}>{tr("Retry")}</button></div>}
      {activity.isSuccess && items.length === 0 && <div className="stars-activity-empty">
        <Star size={30} strokeWidth={1.6} aria-hidden="true" />
        <h2>{tr("No transactions yet")}</h2>
        <p>{tr("Your Stars activity in GPoint will appear here.")}</p>
      </div>}
      {items.length > 0 && <div className="stars-activity-list" aria-label={tr("Transactions")}>
        {items.map((item) => <StarsActivityRow key={item.id} item={item} />)}
      </div>}
      {activity.hasNextPage && <button className="stars-activity-more gpoint-button" type="button" disabled={activity.isFetchingNextPage} onClick={() => { void activity.fetchNextPage(); }}>
        {tr(activity.isFetchingNextPage ? "Loading…" : "Load more")}
      </button>}
    </section>
  );
}
function LinkedPost({ id, open, discuss }: { id: string; open: (c: any) => void; discuss:(c:any,id:string)=>void }) {
  const post = useQuery({ queryKey:["linked-post",id], queryFn:() => getFeedPost(id), retry:false });
  if (post.isLoading) return <p role="status">{tr("Loading…")}</p>;
  if (post.isError || !post.data) return <p role="alert">{tr("Post unavailable")}</p>;
  return <PostCard post={post.data} open={open} discuss={discuss} prioritizeMedia />;
}

function FeedTabs({
  mode,
  go,
}: {
  mode: "for-you" | "following";
  go: (screen: Screen) => void;
}) {
  return (
    <div className="feed-tabs" role="tablist">
      <button
        role="tab"
        aria-selected={mode === "for-you"}
        className={mode === "for-you" ? "selected" : ""}
        onClick={() => go("for-you")}
      >{tr("For You")}
      </button>
      <button
        role="tab"
        aria-selected={mode === "following"}
        className={mode === "following" ? "selected" : ""}
        onClick={() => go("following")}
      >{tr("Following")}
      </button>
    </div>
  );
}
function FeedSkeleton() {
  return (
    <div aria-label={tr("Loading feed")}>
      <div className="skeleton-card">
        <div className="skeleton skeleton-head" />
        <div className="skeleton skeleton-media" />
        <div className="skeleton skeleton-actions" />
      </div>
      <div className="skeleton-card">
        <div className="skeleton skeleton-head" />
        <div className="skeleton skeleton-media" />
      </div>
    </div>
  );
}
function Feed({
  mode,
  open,
  discuss,
  go,
}: {
  mode: "for-you" | "following";
  discuss: (c:any,id:string) => void;
  open: (c: any) => void;
  go: (screen: Screen) => void;
}) {
  const q = useInfiniteQuery({
    queryKey: ["feed", mode],
    queryFn: ({ pageParam }) =>
      mode === "for-you" ? feedForYou(pageParam) : feedFollowing(pageParam),
    initialPageParam: undefined as string | undefined,
    retry: shouldRetryFeed,
    retryDelay: feedRetryDelay,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });
  const items = Array.from(new Map<string, any>((q.data?.pages.flatMap((x) => x.items) ?? []).map((p: any) => [p.id, p] as const)).values());
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  const attemptedCursor = useRef<string | null>(null);
  const nextCursor = q.data?.pages.at(-1)?.nextCursor;
  useEffect(() => { attemptedCursor.current = null; }, [mode]);
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !nextCursor || q.isFetching || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && attemptedCursor.current !== nextCursor) {
        attemptedCursor.current = nextCursor;
        void q.fetchNextPage();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [mode, nextCursor, q.isFetching, q.fetchNextPage]);
  const [showWait, setShowWait] = useState(false);
  useEffect(() => {
    if (!q.isLoading) { setShowWait(false); return; }
    const timer = window.setTimeout(() => setShowWait(true), 3000);
    return () => window.clearTimeout(timer);
  }, [q.isLoading]);
  if (q.isLoading)
    return (
      <section className="feed">
        <FeedTabs mode={mode} go={go} />
        {showWait && <p className="muted" role="status">{tr("Loading…")}</p>}
        <FeedSkeleton />
      </section>
    );
  if (q.isError && !q.data)
    return (
      <section className="feed">
        <FeedTabs mode={mode} go={go} />
        <div className="empty">
          <h3>{tr("Something went wrong")}</h3>
          <p>{tr("We couldn't load your feed.")}</p>
          <button className="primary" onClick={() => q.refetch()}>{tr("Try again")}
          </button>
        </div>
      </section>
    );
  if (!items.length)
    return mode === "for-you" ? (
      <section className="feed">
        <FeedTabs mode={mode} go={go} />
        <div className="empty">
          <h3>{tr("Your For You feed is quiet")}</h3>
          <p>{tr("New creator posts will appear here when available.")}</p>
          <button className="primary" onClick={() => go("explore")}>{tr("Explore creators")}
          </button>
        </div>
      </section>
    ) : (
      <section className="feed">
        <FeedTabs mode={mode} go={go} />
        <div className="empty">
          <h3>{tr("Your following feed is quiet")}</h3>
          <p>{tr("Follow a creator in Explore to see new posts here.")}</p>
          <button className="primary" onClick={() => go("explore")}>{tr("Explore creators")}
          </button>
        </div>
      </section>
    );
  return (
    <section className="feed">
      <FeedTabs mode={mode} go={go} />
      {items.map((p: any, index: number) => (
        <PostCard key={p.id} post={p} open={open} discuss={discuss} prioritizeMedia={index < 2} mode={mode} />
      ))}
      {q.hasNextPage && <button ref={loadMoreRef} className="primary feed-load-more"
        disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
        {tr(q.isFetchingNextPage ? "Loading…" : q.isFetchNextPageError ? "Try again" : "Load more")}
      </button>}
      {mode === "for-you" && (
        <div className="feed-discovery">
          <Explore tab="For You" setTab={() => undefined} open={open} />
        </div>
      )}
    </section>
  );
}
function App({ initialUser, onUserUpdate }: { initialUser: any; onUserUpdate: (user: any) => void }) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [launchStartParam] = useState(() => miniAppLaunchFromLocation(location.search, telegramModelStartParam()));
  const [linkedPostId, setLinkedPostId] = useState(() =>
    miniAppPostIdFromLocation(window.location.pathname, window.location.search)
      ?? launchStartParam?.match(/^post_([a-zA-Z0-9_-]{1,128})$/)?.[1] ?? null
  );
  const [premiumPreview] = useState(() => readPremiumReferralPreview(window.location.search, import.meta.env.DEV));
  const [initialMessagesRoute] = useState(() => {
    const message = launchStartParam?.match(/^message_([a-z0-9][a-z0-9_-]{1,48}[a-z0-9])$/)?.[1];
    return message ? { screen: "chat" as const, slug: message } : messagesRouteFromLocation(window.location.pathname);
  });
  const [initialRoute] = useState(() =>
    modelRouteFromLocation(window.location.pathname, launchStartParam),
  );
  const creatorRoute = initialRoute.screen === "creator";
  const [resumeChannelSelection] = useState(() => !!readChannelSelectionHint(initialUser?.id ?? "") && ["/", "/creator", "/creator/dashboard"].includes(window.location.pathname));
  const [screen, setScreen] = useState<Screen>(
    initialRoute.screen === "profile"
      ? "profile"
      : initialRoute.screen === "admin"
        ? "admin"
        : creatorRoute || resumeChannelSelection
          ? "account"
          : initialMessagesRoute?.screen ?? miniAppViewFromLocation(window.location.pathname, window.location.search) ?? "for-you",
  );
  const [tab, setTab] = useState("Trending");
  const [slug, setSlug] = useState(initialRoute.screen === "profile" ? initialRoute.handle : "");
  const [chatSlug, setChatSlug] = useState(initialMessagesRoute?.screen === "chat" ? initialMessagesRoute.slug : window.history.state?.profileOrigin === "chat" && initialRoute.screen === "profile" ? initialRoute.handle : "");
  const user = initialUser;
  const [language, setUiLanguage] = useState<AppLanguage>(() => {
    const lang = resolveLanguage(initialUser?.appLanguage, getTelegramLanguageCode());
    setLanguage(lang); return lang;
  });
  const [languagePreference, setLanguagePreference] = useState<LanguagePreference>(initialUser?.appLanguage ?? null);
  const telegramLanguage = getTelegramLanguageCode();
  const changeLanguage = async (lang: LanguagePreference) => {
    const previous = getLanguage();
    const previousPreference = languagePreference;
    const resolved = resolveLanguage(lang, telegramLanguage);
    setLanguagePreference(lang);
    setLanguage(resolved); setUiLanguage(resolved);
    void qc.invalidateQueries({ predicate: q => ["feed", "posts", "creator", "reels", "creator-imported-content", "linked-post"].includes(String(q.queryKey[0])) });
    try { const result = await updateAppLanguage(lang); onUserUpdate({ ...user, ...result }); }
    catch (error) { setLanguagePreference(previousPreference); setLanguage(previous); setUiLanguage(previous); void qc.invalidateQueries({ predicate: q => ["feed", "posts", "creator", "reels", "creator-imported-content", "linked-post"].includes(String(q.queryKey[0])) }); throw error; }
  };
  const unread = useMessagesUnread();
  const creatorAccessQuery = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe, retry: false });
  const creatorModeAvailable = hasCreatorModeAccess(creatorAccessQuery.data);
  useEffect(() => {
    if (resumeChannelSelection && window.location.pathname === "/") {
      window.history.replaceState(window.history.state, "", "/creator");
    }
    if (creatorAccessQuery.data?.creatorRegistered && resumeChannelSelection) clearChannelSelectionHint();
  }, [resumeChannelSelection, creatorAccessQuery.data?.creatorRegistered]);
  const [accountView, setAccountView] = useState<"profile" | "creator">(
    creatorRoute || resumeChannelSelection ? "creator" : "profile",
  );
  const [referralReturn, setReferralReturn] = useState<{ screen: Screen; accountView: "profile" | "creator" }>({ screen: "account", accountView: "profile" });
  const pageRef = useRef<HTMLElement>(null);
  const logoNavigationPending = useRef(false);
  const scrollFeedToTop = () => {
    const page = pageRef.current;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    if (page && ["auto", "scroll"].includes(getComputedStyle(page).overflowY)) {
      page.scrollTo({ top: 0, behavior });
    } else {
      window.scrollTo({ top: 0, behavior });
    }
  };
  useLayoutEffect(() => {
    if (screen === "account" || document.documentElement.matches(":is([data-telegram-fullscreen], [data-telegram-webview])")) {
      pageRef.current?.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [screen, slug, accountView, linkedPostId]);
  useLayoutEffect(() => {
    if (logoNavigationPending.current && screen === "for-you" && !linkedPostId) {
      logoNavigationPending.current = false;
      scrollFeedToTop();
    }
  }, [screen, linkedPostId]);
  const initialStartHandle = modelHandleFromStartParam(launchStartParam);
  useEffect(() => {
    const post = launchStartParam?.match(/^post_([a-zA-Z0-9_-]{1,128})$/)?.[1];
    if (post) {
      window.history.replaceState(window.history.state, "", miniAppPostPath(post));
      return;
    }
    const message = launchStartParam?.match(/^message_([a-z0-9][a-z0-9_-]{1,48}[a-z0-9])$/)?.[1];
    if (message) {
      window.history.replaceState(window.history.state, "", messagesPath(message));
      return;
    }
    if (initialRoute.screen !== "profile") return;
    const path = miniAppModelProfilePath(initialStartHandle ?? initialRoute.handle);
    if (window.location.pathname + window.location.search + window.location.hash !== path) {
      window.history.replaceState(window.history.state, "", path);
    }
  }, []);
  useEffect(() => {
    const onPopState = () => {
      const postId = miniAppPostIdFromLocation(window.location.pathname, window.location.search);
      setLinkedPostId(postId);
      if (postId) { setScreen("for-you"); return; }
      const messageRoute = messagesRouteFromLocation(window.location.pathname);
      const route = miniAppModelRouteFromLocation(window.location.pathname, window.location.search);
      if (messageRoute) {
        setScreen(messageRoute.screen as Screen);
        if (messageRoute.screen === "chat") setChatSlug(messageRoute.slug);
      } else if (route.screen === "profile") {
        setSlug(route.handle);
        if (window.history.state?.profileOrigin === "chat") setChatSlug(route.handle);
        setScreen("profile");
      } else if (route.screen === "admin") {
        setScreen("admin");
      } else if (route.screen === "creator") {
        setAccountView("creator");
        setScreen("account");
      } else {
        const view = miniAppViewFromLocation(window.location.pathname, window.location.search) ?? "for-you";
        if (view === "account") setAccountView("profile");
        setScreen(view);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const navigate = (next: Screen) => {
    setLinkedPostId(null);
    const path = next === "admin" ? "/admin" : next === "messages" ? "/messages" : miniAppViewPath(next);
    if (next === "account") setAccountView("profile");
    if (window.location.pathname + window.location.search !== path) window.history.pushState({ gpoint: true }, "", path);
    setScreen(next);
  };
  const changeAccountMode = (mode: "profile" | "creator") => {
    const path = mode === "creator" ? "/creator" : miniAppViewPath("account");
    if (window.location.pathname + window.location.search !== path) window.history.pushState({ gpoint: true }, "", path);
    setAccountView(mode);
    setScreen("account");
  };
  const finishSavedChannelRecovery = () => {
    void qc.invalidateQueries({ queryKey: ["creator-me"] });
    void qc.invalidateQueries({ queryKey: ["telegram-channel"] });
    void qc.invalidateQueries({ queryKey: ["creator-channel-pending"] });
    if (!linkedPostId && (screen === "for-you" || screen === "account")) {
      changeAccountMode("creator");
    }
  };
  const showSavedChannelRecovery = () => {
    toast.error(tr("Couldn't verify the connection yet."));
    if (!linkedPostId && (screen === "for-you" || screen === "account")) {
      changeAccountMode("creator");
    }
  };
  const openProfilePost = (id: string) => {
    window.history.pushState({ gpoint: true, fromModelProfile: true }, "", miniAppPostPath(id));
    setLinkedPostId(id);
    setScreen("for-you");
  };
  const openReferralScreen = (returnScreen: Screen = screen) => {
    setReferralReturn({ screen: returnScreen, accountView: returnScreen === "account" ? "profile" : accountView });
    setScreen("invite-friends");
  };
  const closeReferralScreen = () => {
    setAccountView(referralReturn.accountView);
    setScreen(referralReturn.screen);
  };
  const openChat = (handle: string, origin: "profile" | "messages" = "messages") => {
    setChatSlug(handle);
    if (origin === "profile" && window.history.state?.profileOrigin === "chat" && window.history.state?.modelHandle === handle) {
      window.history.back();
      return;
    }
    const path = messagesPath(handle);
    if (window.location.pathname !== path) window.history.pushState({ gpoint: true, modelHandle: handle, chatOrigin: origin }, "", path);
    setScreen("chat");
  };
  const discussPost = (creator: any, postId: string) => {
    openChat(creator.slug);
    window.history.replaceState({ ...window.history.state, discussionPostId: postId }, "", window.location.href);
  };
  const backFromChat = () => {
    if (window.history.state?.gpoint && window.history.state?.chatOrigin) {
      window.history.back();
      return;
    }
    window.history.replaceState({ gpoint: true }, "", "/messages");
    setScreen("messages");
  };
  const backToFeed = () => {
    if (window.location.pathname === "/miniapp" || window.location.pathname === "/miniapp/") {
      window.history.replaceState(window.history.state, "", miniAppViewPath("for-you"));
    } else if (window.location.pathname.startsWith("/model/")) {
      window.history.replaceState(window.history.state, "", miniAppViewPath("for-you"));
    }
    setLinkedPostId(null);
    setScreen("for-you");
  };
  const openHomeFromLogo = () => {
    if (screen === "for-you" && !linkedPostId) {
      scrollFeedToTop();
      return;
    }
    logoNavigationPending.current = true;
    navigate("for-you");
  };
  const openChatProfile = (handle: string) => {
    setSlug(handle);
    window.history.pushState({ gpoint: true, modelHandle: handle, profileOrigin: "chat" }, "", miniAppModelProfilePath(handle));
    setScreen("profile");
  };
  const backFromProfile = () => {
    if (window.history.state?.gpoint && window.history.state?.profileOrigin === "chat") {
      window.history.back();
      return;
    }
    backToFeed();
  };
  const open = (c: any) => {
    if (c.slug) {
      setSlug(c.slug);
      window.history.pushState({ gpoint: true, modelHandle: c.slug }, "", miniAppModelProfilePath(c.slug));
      setScreen("profile");
    } else navigate("explore");
  };
  const clickReel = (s: string) => {
    setSlug(s);
    window.history.pushState({ gpoint: true, modelHandle: s }, "", miniAppModelProfilePath(s));
    setScreen("profile");
  };
  const handleBottomNavigation = (id: string) => {
    if (id === "account") {
      if (screen === "account") {
        if (creatorModeAvailable) changeAccountMode(accountView === "creator" ? "profile" : "creator");
      } else {
        setAccountView("profile");
        navigate("account");
      }
      return;
    }
    navigate(id as Screen);
  };
  const creatorWorkspace = screen === "account" && accountView === "creator";
  const messagesView = screen === "messages" || screen === "chat";
  const activeNavigation = screen === "profile" || screen === "stars" || screen === "settings" || screen === "invite-friends" ? "account" : screen === "following" ? "for-you" : screen;
  return (
    <div className={`app-shell${screen === "reels" ? " reels-screen" : ""}${screen === "account" && accountView === "profile" ? " profile-screen" : ""}${screen === "profile" ? " model-profile-screen" : ""}${screen === "messages" ? " messages-screen" : ""}${screen === "chat" ? " chat-screen" : ""}${screen === "for-you" || screen === "following" ? " feed-screen" : ""}${screen === "explore" ? " explore-screen" : ""}${screen === "stars" ? " stars-activity-screen" : ""}${screen === "invite-friends" ? " invite-friends-screen" : ""}`}>
      {creatorAccessQuery.isSuccess && !linkedPostId && (screen === "for-you" || (screen === "account" && accountView === "creator")) && <NativeChannelRecovery onConnected={finishSavedChannelRecovery} />}
      {creatorAccessQuery.isSuccess && !creatorAccessQuery.data?.creatorRegistered && <SavedChannelRecovery onConnected={finishSavedChannelRecovery} onAttention={showSavedChannelRecovery} />}
      {screen !== "chat" && screen !== "stars" && screen !== "invite-friends" && <GPointAppHeader
        className={`topbar${creatorWorkspace ? " creator-topbar" : ""}${messagesView ? " messages-root-header" : ""}`}
        onHome={openHomeFromLogo}
        logo={<GPointLogo variant="monogram" />}
        centered
      />}
      {creatorWorkspace && creatorModeAvailable && <ProfileModeSwitch active={accountView} onChange={changeAccountMode} />}
      <main ref={pageRef} className={`page${messagesView ? " messages-page" : ""}`}>
        {screen === "account" && accountView === "profile" && creatorModeAvailable && <ProfileModeSwitch active={accountView} onChange={changeAccountMode} />}
        {linkedPostId && screen === "for-you" ? <>
          {window.history.state?.fromModelProfile && <BackButton onClick={() => window.history.back()} />}
          <LinkedPost id={linkedPostId} open={open} discuss={discussPost} />
        </> : null}
        {!linkedPostId && screen === "for-you" && (
          <Feed mode="for-you" open={open} discuss={discussPost} go={navigate} />
        )}{" "}
        {screen === "following" && (
          <Feed mode="following" open={open} discuss={discussPost} go={navigate} />
        )}{" "}
        {screen === "explore" && (
          <Explore tab={tab} setTab={setTab} open={open} />
        )}{" "}
        {screen === "profile" && (
          <>
            <Profile slug={slug} back={backFromProfile} message={(handle) => openChat(handle, "profile")} openPost={openProfilePost} />
          </>
        )}{" "}
        {screen === "messages" && <Suspense fallback={<div className="empty" role="status">{tr("Loading messages…")}</div>}><MessagesInbox openChat={openChat} explore={() => navigate("explore")} /></Suspense>}{" "}
        {(screen === "chat" || (screen === "profile" && window.history.state?.profileOrigin === "chat") || (screen === "invite-friends" && referralReturn.screen === "chat")) && <div className="retained-model-chat" hidden={screen !== "chat"}><Suspense fallback={<div className="empty" role="status">{tr("Loading messages…")}</div>}><ModelChat slug={chatSlug} postId={window.history.state?.discussionPostId} back={backFromChat} openProfile={openChatProfile} active={screen === "chat"} fromProfile={window.history.state?.chatOrigin === "profile"} onInviteFriends={() => openReferralScreen("chat")} showTrialEndedPreview={premiumPreview.trialEndedChat} /></Suspense></div>}{" "}
        {screen === "reels" && <RealReels open={clickReel} />}{" "}
        {screen === "account" &&
          (accountView === "creator" ? (
            <CreatorDashboard openProfile={(slug) => open({ slug })} />
          ) : (
            <MyProfile
              user={user}
              creatorModeAvailable={creatorModeAvailable}
              onUserUpdate={onUserUpdate}
              onBecomeCreator={() => changeAccountMode("creator")}
              onOpenStars={() => navigate("stars")}
              onOpenReferrals={() => openReferralScreen("account")}
              premiumPreview={premiumPreview}
              onOpenSettings={() => navigate("settings")}
            />
          ))}{" "}
        {screen === "settings" && <ProfileSettings back={() => navigate("account")} languagePreference={languagePreference} onLanguageChange={changeLanguage} />}
        {screen === "stars" && <TelegramStarsActivity back={() => navigate("account")} />} {" "}
        {screen === "invite-friends" && <UserReferralScreen onBack={closeReferralScreen} historyPreview={premiumPreview.referralHistory} />} {" "}
        {screen === "admin" && <Suspense fallback={<div className="empty" role="status">{tr("Loading…")}</div>}><AdminPanel /></Suspense>}{" "}
        {screen === "vip" && (
          <div className="empty">
            <h3>{tr("Your VIP space is quiet")}</h3>
            <p>{tr("VIP access appears here after a verified connection.")}</p>
          </div>
        )}
      </main>
      {screen !== "chat" && <BottomNav active={activeNavigation} onChange={handleBottomNavigation} items={[
              { id: "for-you", label: tr("For You"), icon: <House size={23} strokeWidth={1.8} /> },
              { id: "reels", label: tr("Reels"), icon: <SquarePlay size={23} strokeWidth={1.8} /> },
              { id: "messages", label: tr("Messages"), badgeCount: unread.total, icon: <MessageCircle size={23} strokeWidth={1.8} /> },
              { id: "explore", label: tr("Explore"), icon: <Compass size={23} strokeWidth={1.8} /> },
              { id: "account", label: tr("Profile"), icon: <UserRound size={23} strokeWidth={1.8} /> },
      ]} />}
    </div>
  );
}
function PreferenceMenu({
  entityType,
  entityId,
  creatorId,
}: {
  entityType: string;
  entityId: string;
  creatorId: string;
}) {
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const [preferenceType, setPreferenceType] = useState("NOT_INTERESTED");
  const targetType = entityType === "CREATOR" ? "CREATOR" : entityType;
  const targetId = entityType === "CREATOR" ? creatorId : entityId;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["explore"] });
    qc.invalidateQueries({ queryKey: ["reels"] });
    qc.invalidateQueries({ queryKey: ["preferences"] });
  };
  const set = useMutation({
    mutationFn: (type: string) => setPreference(type, targetType, targetId),
    onSuccess: (_, type) => {
      setPreferenceType(type);
      setMessage(
        type === "NOT_INTERESTED"
          ? "We'll show less like this"
          : "We won't recommend this creator",
      );
      qc.invalidateQueries({ queryKey: ["preferences"] });
    },
  });
  const undo = useMutation({
    mutationFn: () => removePreference(preferenceType, targetType, targetId),
    onSuccess: () => {
      setMessage("Restored");
      refresh();
    },
  });
  return (
    <div className="preference-menu" onClick={(e) => e.stopPropagation()}>
      <details>
        <summary aria-label={tr("Recommendation actions")}>⋯</summary>
        <button onClick={(event) => { set.mutate("NOT_INTERESTED"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{tr("Not interested")}
        </button>
        <button onClick={(event) => { set.mutate("DO_NOT_RECOMMEND_CREATOR"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{tr("Don't recommend this creator")}
        </button>
      </details>
      {message && (
        <small role="status">
          {message} <button onClick={() => undo.mutate()}>{tr("Undo")}</button>
        </small>
      )}
    </div>
  );
}
function RecommendationSettings() {
  const q = useQuery({ queryKey: ["preferences"], queryFn: preferences });
  const reset = useMutation({
    mutationFn: resetPreferences,
    onSuccess: () => q.refetch(),
  });
  return (
    <section className="account">
      <p className="eyebrow">{tr("RECOMMENDATIONS")}</p>
      <h2>{tr("Recommendation controls")}</h2>
      <p className="profile-bio">{tr("Manage creators you do not want recommended. Following relationships stay unchanged.")}
      </p>
      <button
        className="primary"
        disabled={reset.isPending}
        onClick={() => {
          if (
            window.confirm(
              "Reset recommendation learning and preferences? Follows and analytics remain.",
            )
          )
            reset.mutate();
        }}
      >{tr("Reset recommendations")}
      </button>
      <div className="free-grid">
        {q.data?.items
          ?.filter((x: any) => x.preferenceType === "DO_NOT_RECOMMEND_CREATOR")
          .map((x: any) => (
            <button
              className="free-tile tile-2"
              key={x.entityId}
              onClick={() =>
                removePreference(
                  x.preferenceType,
                  x.entityType,
                  x.entityId,
                ).then(() => q.refetch())
              }
            >{tr("Restore creator")}
            </button>
          ))}
      </div>
    </section>
  );
}
function AuthenticatedApp() {
  const [gateLanguage, setGateLanguage] = useState<AppLanguage>("en");
  const gateTr = (key: string) => translateFor(gateLanguage, key);
  const [user, setUser] = useState<any>(null);
  const [gateLanguageSaving, setGateLanguageSaving] = useState(false);
  const [gateLanguageError, setGateLanguageError] = useState(false);
  const changeGateLanguage = async (language: AppLanguage) => {
    if (language === gateLanguage || gateLanguageSaving) return;
    const previous = gateLanguage;
    setGateLanguage(language);
    setLanguage(language);
    setGateLanguageSaving(true);
    setGateLanguageError(false);
    try {
      const result = await updateAppLanguage(language);
      setUser((current: any) => ({ ...current, ...result }));
    } catch {
      setGateLanguage(previous);
      setLanguage(previous);
      setGateLanguageError(true);
    } finally {
      setGateLanguageSaving(false);
    }
  };
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [ageState, setAgeState] = useState<"loading" | "required" | "ready" | "failed">("loading");
  const [ageSubmitting, setAgeSubmitting] = useState(false);
  const [ageAllowed, setAgeAllowed] = useState(true);
  const [policyNotice, setPolicyNotice] = useState<CreatorPolicyNoticeDTO | null>(null);
  const [policyError, setPolicyError] = useState(false);
  const applyAgeState = (age: AgeAssuranceDTO) => {
    setAgeAllowed(age.selfAttestationAllowed);
    setPolicyNotice(age.creatorPolicyNotice ?? null);
    setAgeState(age.required ? "required" : "ready");
  };
  useEffect(() => {
    const requireAgeAssurance = () => {
      // Chat may require a stronger policy than application entry. Do not
      // repeatedly ask for an already recorded entry attestation.
      ageAssuranceState().then(applyAgeState).catch(() => setAgeState("failed"));
    };
    window.addEventListener("gpoint:age-assurance-required", requireAgeAssurance);
    return () => window.removeEventListener("gpoint:age-assurance-required", requireAgeAssurance);
  }, []);
  useEffect(() => {
    markBootStage("AUTH_REQUEST_STARTED");
    auth()
      .then((authenticatedUser) => {
        markBootStage("AUTH_SUCCESS", { creatorProfileStatus: "unknown", channelStatus: "unknown" });
        const resolvedLanguage = resolveLanguage(authenticatedUser?.appLanguage, getTelegramLanguageCode());
        setLanguage(resolvedLanguage);
        setGateLanguage(resolvedLanguage);
        setUser(authenticatedUser);
        setState("ready");
        ageAssuranceState()
          .then(applyAgeState)
          .catch(() => setAgeState("failed"));
      })
      .catch(() => {
        localStorage.removeItem("gpoint.session");
        setState("failed");
      });
  }, []);
  if (state === "loading" || (state === "ready" && ageState === "loading"))
    return (
      <main className="gpoint-boot-splash" role="status" aria-live="polite">
        <span className="gpoint-boot-indicator" aria-hidden="true" />
        <span>{gateTr("Opening GPoint…")}</span>
      </main>
    );
  if (state === "ready" && (ageState === "required" || (ageState === "ready" && policyNotice && !policyNotice.accepted))) {
    const requiresAge = ageState === "required";
    const notice = policyNotice && !policyNotice.accepted ? policyNotice : null;
    return <main className="age-assurance-gate" role="main">
      {requiresAge && <div className="age-gate-language">
        <SelectField label={gateTr("App language")} value={gateLanguage} disabled={gateLanguageSaving}
          labelClassName="age-gate-language-label"
          options={supportedLanguages.map(language => ({ value: language, label: languageName(language) }))}
          onChange={value => {
            const language = supportedLanguages.find(item => item === value);
            if (language) void changeGateLanguage(language);
          }} />
      </div>}
      {gateLanguageError && <p role="alert">{gateTr("Could not save language. Please try again.")}</p>}
      <p className="eyebrow">{notice ? gateTr("GPOINT · TERMS & PRIVACY") : gateTr("AGE ASSURANCE")}</p><h1>{gateTr("Continue to GPoint")}</h1>
      {requiresAge && <p>{gateTr("Confirm that you are at least 18. This is self-attestation, not document verification.")}</p>}
      {notice && <><p>{gateTr("You are chatting with an AI character acting on behalf of its creator. The creator may read their character conversations. History is stored in EROS. See the privacy policy for details.")}</p>
        <p><a href={notice.termsUrl} target="_blank" rel="noopener noreferrer">{gateTr("Terms of Use")}</a> · <a href={notice.privacyUrl} target="_blank" rel="noopener noreferrer">{gateTr("Privacy Policy")}</a></p>
        {!notice.termsAccepted && <p>{gateTr("By continuing, you accept the current Terms of Use.")}</p>}
        {!notice.privacyAccepted && <p>{gateTr("By continuing, you acknowledge the current Privacy Policy.")}</p>}
        {notice.termsAccepted && notice.privacyAccepted && !notice.disclosureAccepted && <p>{gateTr("By continuing, you acknowledge the notice about AI and creator access to conversations.")}</p>}</>}
      {policyError && <p role="alert">{gateTr("Could not save acceptance. Please try again.")}</p>}
      <button type="button" disabled={ageSubmitting || (requiresAge && !ageAllowed)} onClick={async () => {
        setAgeSubmitting(true); setPolicyError(false);
        try {
          if (requiresAge) {
            const age = await selfAttest18Plus(); applyAgeState(age);
            if (age.required) return;
            if (notice && (age.creatorPolicyNotice?.termsVersion !== notice.termsVersion || age.creatorPolicyNotice?.privacyVersion !== notice.privacyVersion || age.creatorPolicyNotice?.disclosureVersion !== notice.disclosureVersion)) return;
          }
          if (notice) {
            const accepted = await acceptCreatorPolicy(notice);
            if (!accepted?.accepted) throw new Error("Policy not accepted");
            setPolicyNotice(accepted);
          }
        } catch { setPolicyError(true); }
        finally { setAgeSubmitting(false); }
      }}>{gateTr(ageSubmitting ? "Checking…" : notice ? ((!notice.termsAccepted || !notice.privacyAccepted) ? (requiresAge ? "I am 18+, accept the terms" : "Accept terms") : (requiresAge ? "I am 18+, continue" : "Continue")) : "I am 18+")}</button>
    </main>;
  }
  if (state === "ready" && ageState === "failed") {
    return <main className="age-assurance-gate" role="main"><p className="eyebrow">{gateTr("AGE ASSURANCE")}</p><h1>{gateTr("Could not verify age")}</h1><p>{gateTr("Access is unavailable until the server confirms your status. Try again.")}</p><button type="button" onClick={() => { setAgeState("loading"); ageAssuranceState().then(applyAgeState).catch(() => setAgeState("failed")); }}>{gateTr("Retry")}</button></main>;
  }
  if (state === "failed")
    return (
      <div className="app-shell">
        <main className="page">
          <div className="empty">
            <h3>{gateTr("Telegram authorization unavailable")}</h3>
            <p>{gateTr("Close and reopen GPoint from Telegram.")}</p>
            {(() => {
              const url = miniAppTelegramReopenUrl(window.location.search, window.location.pathname);
              return url ? <a href={url}>{gateTr("Open in Telegram")}</a> : null;
            })()}
          </div>
        </main>
      </div>
    );
  if (ageState !== "ready") return null;
  markBootStage("MAIN_VIEW_RENDER_STARTED");
  const view = <MessagesUnreadProvider key={user?.id ?? ""} userId={user?.id ?? ""}><ChannelSelectionOwner.Provider value={user?.id ?? ""}><App initialUser={user} onUserUpdate={setUser} /></ChannelSelectionOwner.Provider></MessagesUnreadProvider>;
  markBootStage("MAIN_VIEW_RENDER_FINISHED");
  return view;
}
const root = createRoot(document.getElementById("root")!);
markBootStage("REACT_ROOT_CREATED");
root.render(<BootErrorBoundary><QueryClientProvider client={new QueryClient()}><GPointToastProvider><AuthenticatedApp /></GPointToastProvider></QueryClientProvider></BootErrorBoundary>);
markBootStage("REACT_RENDER_CALLED");
