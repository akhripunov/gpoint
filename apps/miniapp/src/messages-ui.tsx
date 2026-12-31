import { unreadMessages } from "./ui/components";
import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useUserAccess } from './user-referral-client';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, MessageCircle, Search, ShieldAlert } from "lucide-react";
import { AuiIf, AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, type ThreadMessageLike, useAuiState, useExternalStoreRuntime } from "@assistant-ui/react";
import { ApiError, creator, creatorMe, creatorMessages, giftEvents, messages, messagesState, sendCreatorMessage } from "./api/client";
import type { ChatHistoryDTO, ChatMessageDTO, MessageThreadDTO } from "../../../packages/contracts/src/index.js";
import { mergePendingMessages } from "./messages-pending.js";
import { messageChannelAvatarSource } from "./avatar-display.js";
import { AvatarImage, Button, UnreadBadge } from "./ui";
import { filterMessageThreads } from "./messages-search.js";
import { useMessagesUnread } from "./messages-unread";
import { ChatReading, firstUnreadInHistory, type ChatOpening } from "./messages-reading";
import { chatMessagePresentation } from "./messages-unread-policy.js";
import { GiftEventCard, GiftSheet, isGiftEventVisualFixture } from "./gifts-ui";
import { PointsExhaustedPanel, TrialEndedPanel } from "./premium-referral-ui";
import { ChatPointsBalance } from './points-ui';
import { miniAppModelProfilePath } from "./model-routing.js";

function Avatar({ src, name, className = "" }: { src: string | null; name: string; className?: string }) {
  return <span className={`messages-avatar ${className}`}><AvatarImage src={src} name={name} /></span>;
}

function SubscriberComposer({ creatorName, creatorId, allowGift }: { creatorName: string; creatorId: string; allowGift: boolean }) {
  const isEmpty = useAuiState((state) => state.composer.isEmpty);
  const isRunning = useAuiState((state) => state.thread.isRunning);
  return <ComposerPrimitive.Root className="chat-composer" data-empty={isEmpty} data-running={isRunning}>
    {allowGift && <GiftSheet creatorName={creatorName} creatorId={creatorId} source="chat" triggerLabel="" triggerClassName="chat-gift-trigger" />}
    <ComposerPrimitive.Input placeholder={tr("Message…")} aria-label={tr("Message")} rows={1} maxLength={4000} />
    <ComposerPrimitive.Send aria-label={tr("Send message")}><ArrowUp size={19} /></ComposerPrimitive.Send>
  </ComposerPrimitive.Root>;
}

function activityTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const now = Date.now();
  const elapsed = Math.max(0, now - date.getTime());
  if (elapsed < 60_000) return tr("now");
  if (elapsed < 3_600_000) return tr("{count}m", { count: Math.floor(elapsed / 60_000) });
  if (elapsed < 86_400_000) return tr("{count}h", { count: Math.floor(elapsed / 3_600_000) });
  return new Intl.DateTimeFormat(getLanguage(), { month: "short", day: "numeric" }).format(date);
}

function preview(item: MessageThreadDTO) {
  if (!item.lastMessagePreview) return tr("Start a conversation");
  return item.lastMessageRole === "user" ? tr("You: {message}", { message: item.lastMessagePreview }) : item.lastMessagePreview;
}

export function MessagesInbox({ openChat, explore }: { openChat: (slug: string) => void; explore: () => void }) {
  const [search, setSearch] = useState("");
  const unread = useMessagesUnread();
  const state = useQuery({ queryKey: ["messages-state"], queryFn: messagesState });
  const inbox = useInfiniteQuery({
    queryKey: ["messages-inbox"],
    queryFn: ({ pageParam }) => messages(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: state.data?.enabled === true,
  });
  const unreadCount = (item: MessageThreadDTO) => unread.hasSummary ? unread.counts.get(item.creator.id) ?? 0 : item.unreadCount ?? 0;
  const items = useMemo(() => (inbox.data?.pages.flatMap((page) => page.items) ?? []).sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt)), [inbox.data]);
  const filteredItems = useMemo(() => filterMessageThreads(items, search), [items, search]);

  if (state.isLoading) return <div className="messages-state"><span className="messages-spinner" /><p>{tr("Loading messages…")}</p></div>;
  if (state.isError || !state.data?.enabled) return <div className="messages-state"><MessageCircle size={32} /><h2>{tr("Messages unavailable")}</h2><p>{tr("Conversations are temporarily unavailable. Please try again later.")}</p></div>;
  if (inbox.isError) return <div className="messages-state"><MessageCircle size={32} /><h2>{tr("Couldn't load messages")}</h2><p>{tr("Your conversations are safe. Try again.")}</p><Button variant="secondary" onClick={() => void inbox.refetch()}>{tr("Retry")}</Button></div>;

  return <section className="messages-inbox" aria-label={tr("Messages")}>
    <label className="messages-search"><Search size={19} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("Search messages…")} aria-label={tr("Search messages")} /><span className="sr-only">{tr("Searches loaded conversations by creator and last message.")}</span></label>
    {inbox.isLoading ? <div className="messages-state"><span className="messages-spinner" /><p>{tr("Loading conversations…")}</p></div> : filteredItems.length ? <div className="messages-thread-list">
      {filteredItems.map((item) => <button type="button" className={`messages-thread${unreadCount(item) > 0 ? " unread" : ""}`} aria-label={`${item.creator.displayName}${unreadCount(item) > 0 ? `, ${unreadMessages(unreadCount(item))}` : ""}`} key={item.creator.id} onClick={() => openChat(item.creator.slug)}>
        <Avatar src={item.creator.avatarUrl} name={item.creator.displayName} />
        <span className="messages-thread-copy"><strong>{item.creator.displayName}{item.creator.verified && <span className="messages-verified" aria-label={tr("Verified")}>✓</span>}</strong><span>{preview(item)}</span></span>
        <span className="messages-thread-meta"><time dateTime={item.lastMessageAt}>{activityTime(item.lastMessageAt)}</time><UnreadBadge count={unreadCount(item)} /></span>
      </button>)}
      {inbox.hasNextPage && <button type="button" className="messages-load-more" disabled={inbox.isFetchingNextPage} onClick={() => void inbox.fetchNextPage()}>{tr(inbox.isFetchingNextPage ? "Loading…" : "Load more")}</button>}
    </div> : search.trim() ? <div className="messages-empty messages-no-results"><span className="messages-empty-icon"><Search size={26} /></span><h2>{tr("No conversations found")}</h2><p>{tr("Try another creator name or message.")}</p><button type="button" className="messages-clear-search" onClick={() => setSearch("")}>{tr("Clear search")}</button></div> : <div className="messages-empty"><span className="messages-empty-icon"><MessageCircle size={26} /></span><h2>{tr("No messages yet")}</h2><p>{tr("Start a conversation from a model profile.")}</p><Button onClick={explore}>{tr("Explore models")}</Button></div>}
  </section>;
}

type PendingMessage = { id: string; text: string; postId?: string; status: "sending" | "waiting" | "failed"; createdAt: number };
type DisplayMessage = ChatMessageDTO & { status?: PendingMessage["status"] | "accepted" };

type ModelChatProps = { slug: string; postId?: string; back: () => void; openProfile: (slug: string) => void; active?: boolean; fromProfile?: boolean; onInviteFriends?: () => void; showTrialEndedPreview?: boolean };
export function ModelChat(props: ModelChatProps) { return <ModelChatContent key={props.slug} {...props} />; }
function ModelChatContent({ slug, postId, back, openProfile, active = true, fromProfile = false, onInviteFriends = () => undefined, showTrialEndedPreview = false }: ModelChatProps) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [discussionPostId, setDiscussionPostId] = useState(postId);
  useEffect(() => { setDiscussionPostId(postId); }, [postId]);
  const [ageRequired, setAgeRequired] = useState(false);
  const [providerUnavailable, setProviderUnavailable] = useState(false);
  const access = useUserAccess(true);
  const accessExpired = access.data?.enforcementEnabled === true && access.data.status === "EXPIRED";
  const points = access.data?.points;
  const pointsExhausted = Boolean(points && points.remaining <= 0);

  const { visible } = useMessagesUnread();
  const model = useQuery({ queryKey: ["creator", slug], queryFn: () => creator(slug), retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2 });
  const viewerCreator = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe, enabled: Boolean(model.data), retry: false, staleTime: 30_000 });
  const state = useQuery({ queryKey: ["messages-state"], queryFn: messagesState });
  const creatorId = model.data?.id;
  const viewerCreatorStatus = (viewerCreator.error as { status?: number } | null)?.status;
  const canSendGift = viewerCreator.data
    ? viewerCreator.data.creator?.id !== creatorId
    : viewerCreator.isError && viewerCreatorStatus === 404;
  const gifts = useInfiniteQuery({
    queryKey: ["gift-events", creatorId], queryFn: ({ pageParam }) => giftEvents(creatorId!, pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: Boolean(active && visible && creatorId && canSendGift && state.data?.giftTestEnabled && state.data.enabled && !state.data.ageAssuranceRequired),
    retry: false,
    refetchInterval: query => query.state.data?.pages.some(page => page.items.some(gift => gift.reactionPending)) ? 3000 : false,
  });
  const history = useInfiniteQuery({
    queryKey: ["creator-messages", creatorId],
    queryFn: ({ pageParam, signal }) => creatorMessages(creatorId!, pageParam, 50, signal),
    retry: false,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    // Opening a chat must load its history even if the WebView reports hidden.
    // Read receipts remain gated by the active state in ChatReading.
    enabled: Boolean(active && creatorId && state.data?.enabled && !state.data.ageAssuranceRequired),
  });
  // Poll the newest page only. Refetch the paginated history if the new page
  // no longer overlaps, so a burst of messages cannot create a gap.
  const hasHistory = Boolean(history.data);
  useEffect(() => {
    if (!active || !visible || !creatorId || !hasHistory || !state.data?.enabled) return;
    const key = ["creator-messages", creatorId];
    const controller = new AbortController();
    let busy = false;
    const poll = async () => {
      if (busy || queryClient.isFetching({ queryKey: key, exact: true })) return;
      busy = true;
      try {
        const latest = await creatorMessages(creatorId, undefined, 50, controller.signal);
        if (controller.signal.aborted || queryClient.isFetching({ queryKey: key, exact: true })) return;
        const current = queryClient.getQueryData<InfiniteData<ChatHistoryDTO, string | undefined>>(key);
        if (!current?.pages.length) return;
        const first = current.pages[0];
        const fresh = new Map(latest.items.map(item => [item.id, item]));
        if (first.items.length && latest.items.length && !first.items.some(item => fresh.has(item.id))) {
          await queryClient.invalidateQueries({ queryKey: key, exact: true });
          return;
        }
        const existing = new Set(first.items.map(item => item.id));
        const items = [...first.items.map(item => {
          const updated = fresh.get(item.id);
          if (!updated) return item;
          return item.incomingReadAt && !updated.incomingReadAt ? { ...updated, incomingReadAt: item.incomingReadAt } : updated;
        }), ...latest.items.filter(item => !existing.has(item.id))];
        queryClient.setQueryData(key, { ...current, pages: [{ ...first, items, unreadCount: latest.unreadCount }, ...current.pages.slice(1)] });
      } catch { /* The next poll retries; keep the loaded history and counters. */ }
      finally { busy = false; }
    };
    const timer = setInterval(() => void poll(), 3000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [active, visible, creatorId, hasHistory, state.data?.enabled, queryClient]);
  const send = useMutation({
    mutationFn: ({ id, text, postId }: { id: string; text: string; postId?: string }) => sendCreatorMessage(creatorId!, { clientMessageId: id, text, postId }),
    onSuccess: (result, variables) => {
      if (variables.postId && result.status === "completed") setDiscussionPostId(undefined);
      void queryClient.invalidateQueries({ queryKey: ['user-access'] });
      const key = ["creator-messages", creatorId];
      if (result.status === "ghosted" && result.userMessageId === variables.id) {
        setPending(all => all.filter(item => item.id !== variables.id));
        void queryClient.invalidateQueries({ queryKey: key });
        void queryClient.invalidateQueries({ queryKey: ["messages-inbox"] });
        return;
      }
      if (result.status === "pending" || !result.response) {
        setPending((all) => all.map((item) => item.id === variables.id ? { ...item, status: "waiting" } : item));
        void queryClient.invalidateQueries({ queryKey: key });
        void queryClient.invalidateQueries({ queryKey: ["messages-inbox"] });
        return;
      }
      const response = result.response;
      if (result.status !== "completed" || !response) return;
      queryClient.setQueryData<any>(key, (current: any) => {
        if (!current?.pages?.length) return current;
        const pages = [...current.pages];
        const first = pages[0];
        const items = [...first.items];
        if (!items.some((item: ChatMessageDTO) => item.clientMessageId === variables.id || item.id === variables.id)) items.push({ id: variables.id, clientMessageId: variables.id, role: "user", text: variables.text, occurredAt: new Date().toISOString() });
        if (!items.some((item: ChatMessageDTO) => item.id === response.id)) items.push(response);
        pages[0] = { ...first, items };
        return { ...current, pages };
      });
      setPending((all) => all.filter((item) => item.id !== variables.id));
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ["messages-inbox"] });
    },
    onError: (error, variables) => {
      if (error instanceof ApiError && error.code === 'POINTS_EXHAUSTED') {
        setPending(all => all.filter(item => item.id !== variables.id));
        void queryClient.invalidateQueries({ queryKey: ['user-access'] });
        return;
      }
      if (error instanceof ApiError && error.code === "FREE_ACCESS_EXPIRED") {
        setPending(all => all.filter(item => item.id !== variables.id));
        void queryClient.invalidateQueries({ queryKey: ["user-access"] });
        return;
      }
      if (error instanceof ApiError && error.code === "AGE_ASSURANCE_REQUIRED") {
        window.dispatchEvent(new Event("gpoint:age-assurance-required"));
        void queryClient.invalidateQueries({ queryKey: ["messages-state"] });
      }
      if (error instanceof ApiError && (error.code === "AI_UNAVAILABLE" || error.code === "EROS_UNAVAILABLE")) {
        setProviderUnavailable(true);
        setPending((all) => all.map((item) => item.id === variables.id ? { ...item, status: "waiting" } : item));
        void queryClient.invalidateQueries({ queryKey: ["creator-messages", creatorId] });
        void queryClient.invalidateQueries({ queryKey: ["messages-inbox"] });
        return;
      }
      setPending((all) => all.map((item) => item.id === variables.id ? { ...item, status: "failed" } : item));
      void queryClient.invalidateQueries({ queryKey: ["creator-messages", creatorId] });
    },
  });
  const [opening, setOpening] = useState<ChatOpening | null>(null);
  const [openingError, setOpeningError] = useState(false);
  const [openingRetry, setOpeningRetry] = useState(0);
  const [following, setFollowing] = useState(false);
  const enableFollowing = useCallback(() => setFollowing(true), []);
  const initialUnread = useRef<number | null | undefined>(undefined);
  const initialLastId = useRef<string | undefined>(undefined);
  const loadingOpening = useRef(false);
  const [locallyRead, setLocallyRead] = useState<Set<string>>(() => new Set());
  const pages = history.data?.pages ?? [];
  // Eros pages are chronological and use (sent_at, id) keysets. Preserve that order for timestamp ties.
  const historyItems = [...pages].reverse().flatMap((page) => page.items);
  // Find the earliest unread across pages before enabling any read acknowledgements.
  useEffect(() => {
    if (!active || opening || history.isError || !history.isFetchedAfterMount || (history.isFetching && initialUnread.current === undefined) || !history.data?.pages.length || openingError || loadingOpening.current) return;
    if (initialUnread.current === undefined) {
      initialUnread.current = history.data.pages[0].unreadCount ?? null;
      initialLastId.current = history.data.pages[0].items.at(-1)?.id;
    }
    const count = initialUnread.current;
    const boundary = historyItems.findIndex(item => item.id === initialLastId.current);
    const unreadLoaded = historyItems.slice(0, boundary < 0 ? undefined : boundary + 1).filter(item => item.role === "assistant" && item.incomingReadAt === null).length;
    if (count === 0 || !history.hasNextPage || (count !== null && unreadLoaded >= count)) {
      setOpening({ firstUnreadId: firstUnreadInHistory(historyItems) });
      return;
    }
    loadingOpening.current = true;
    void history.fetchNextPage({ throwOnError: true }).then(() => {
      loadingOpening.current = false;
      setOpeningRetry(n => n + 1);
    }, () => { loadingOpening.current = false; setOpeningError(true); });
  }, [active, opening, openingError, openingRetry, history.data, history.isError, history.isFetchedAfterMount, history.isFetching, history.hasNextPage, history.fetchNextPage]);
  const displayItems = mergePendingMessages(historyItems, pending) as DisplayMessage[];
  const ageBlocked = ageRequired || state.data?.ageAssuranceRequired === true;
  const aiUnavailable = providerUnavailable || state.data?.aiAvailable === false;
  useEffect(() => {
    if (state.data?.ageAssuranceRequired) window.dispatchEvent(new Event("gpoint:age-assurance-required"));
  }, [state.data?.ageAssuranceRequired]);
  const canSend = Boolean(!accessExpired && !pointsExhausted && creatorId && state.data?.enabled && !ageBlocked && !aiUnavailable && !send.isPending);

  useEffect(() => {
    const persistedClientIds = new Set(historyItems.flatMap((item) => item.clientMessageId ? [item.clientMessageId] : []));
    if (!persistedClientIds.size) return;
    setPending((all) => all.filter((item) => !persistedClientIds.has(item.id)));
  }, [history.data, creatorId]);
  const submitText = (value: string) => {
    const text = value.trim();
    if (!text || text.length > 4000 || !canSend) return;
    const id = crypto.randomUUID();
    setPending((all) => [...all, { id, text, postId: discussionPostId, status: "sending", createdAt: Date.now() }]);
    setProviderUnavailable(false);
    send.mutate({ id, text, postId: discussionPostId });
  };
  const retry = (item: PendingMessage) => {
    if (!ageBlocked && !send.isPending) {
      setPending((all) => all.map((candidate) => candidate.id === item.id ? { ...candidate, status: "sending" } : candidate));
      send.mutate({ id: item.id, text: item.text, postId: item.postId });
    }
  };
  const runtimeMessages = displayItems.map((item): ThreadMessageLike => ({
    id: item.id,
    role: item.role,
    content: item.text,
    createdAt: new Date(item.occurredAt),
  }));
  const giftItems = gifts.data?.pages.flatMap(page => page.items) ?? [];
  const giftById = new Map(giftItems.map(gift => [gift.id, gift]));
  for (const gift of giftItems) runtimeMessages.push({ id: gift.id, role: "user", content: `${gift.giftName} gift`, createdAt: new Date(gift.occurredAt) });
  for (const gift of giftItems) if (gift.reaction) runtimeMessages.push({ id: "gift-reaction:" + gift.id, role: "assistant", content: gift.reaction.text, createdAt: new Date(gift.reaction.occurredAt) });
  if (giftItems.length) runtimeMessages.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  // Development-only event participates in the same assistant-ui timeline as messages.
  const giftFixtureId = "gift-event-visual-fixture";
  const giftFixtureTime = "2026-10-02T10:00:30.000Z";
  if (isGiftEventVisualFixture) {
    runtimeMessages.push({ id: giftFixtureId, role: "user", content: "Rose gift (test fixture)", createdAt: new Date(giftFixtureTime) });
    runtimeMessages.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  }
  const runtime = useExternalStoreRuntime({
    messages: runtimeMessages,
    convertMessage: (message) => message,
    isDisabled: !canSend,
    isRunning: send.isPending,
    hasEarlier: history.hasNextPage,
    onLoadEarlier: async () => { await history.fetchNextPage(); },
    onNew: async (message) => {
      const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("");
      submitText(text);
    },
  });
  const displayById = new Map(displayItems.map((item) => [item.id, item]));

  return <section className="messages-chat gpoint-chat-layout" aria-label={tr("Chat")}>
    <header className="chat-header"><button type="button" onClick={back} aria-label={tr(fromProfile ? "Back to model profile" : "Back to messages")}><ArrowLeft size={22} /></button>{model.data && <a className="chat-header-profile" href={miniAppModelProfilePath(model.data.slug)} aria-label={`${tr("View profile")}: ${model.data.displayName}`} onClick={(event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openProfile(model.data.slug);
    }}><Avatar src={messageChannelAvatarSource(model.data)} name={model.data.displayName} /><span className="chat-header-name"><strong>{model.data.displayName}</strong></span></a>}{points && access.data && access.data.status !== "UNAVAILABLE" && <ChatPointsBalance access={access.data} elapsedMs={access.elapsedMs} />}</header>
    {model.isLoading || state.isLoading ? <div className="messages-state"><span className="messages-spinner" /><p>{tr("Opening conversation…")}</p></div> : model.isError || !model.data ? <div className="messages-state"><h2>{tr("Model unavailable")}</h2><p>{tr("This model profile can't be opened right now.")}</p><Button variant="secondary" onClick={back}>{tr("Back to messages")}</Button></div> : state.isError || !state.data?.enabled ? <div className="messages-state"><h2>{tr("Messages unavailable")}</h2><p>{tr("Conversations are temporarily unavailable.")}</p></div> : ageBlocked ? <div className="messages-gate" role="alert"><ShieldAlert size={25} /><h2>{tr("Messages are unavailable")}</h2><p>{tr("Age assurance is required before you can send messages. Messages cannot collect or change your age status.")}</p></div> : <>
        <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="subscriber-assistant-thread">
        <AuiIf condition={(state) => state.thread.isEmpty && !giftItems.length && !isGiftEventVisualFixture && !history.isLoading && !history.isError && !aiUnavailable}>
          <div className="chat-welcome subscriber-grok-empty-state"><Avatar src={messageChannelAvatarSource(model.data)} name={model.data.displayName} className="large" /><h2>{model.data.displayName}</h2><p>{tr("Start a conversation with this creator’s AI character. The creator may read the conversation.")}</p></div>
        </AuiIf>
        {!opening && history.isError && history.data && !openingError && <div className="chat-load-error" role="alert">{tr("Couldn't load chat history.")} <button type="button" onClick={() => void history.refetch()}>{tr("Retry")}</button></div>}
        {!opening && !openingError && !history.isError && <div className="messages-state" role="status"><span className="messages-spinner" /><p>{tr("Loading conversation…")}</p></div>}
        {openingError && <div className="chat-load-error" role="alert">{tr("Couldn't load chat history.")} <button type="button" onClick={() => { setOpeningError(false); setOpeningRetry(n => n + 1); }}>{tr("Retry")}</button></div>}
        <ThreadPrimitive.Viewport className="chat-history gpoint-chat-scroll" aria-live="polite" turnAnchor="bottom" autoScroll={following} scrollToBottomOnInitialize={false} scrollToBottomOnThreadSwitch={false} scrollToBottomOnRunStart={false} style={{ visibility: opening || (history.isError && !history.data) ? undefined : "hidden", display: !displayItems.length && !giftItems.length && !history.isLoading && !history.isError && !aiUnavailable ? "none" : undefined }}>
        {opening && creatorId && <ChatReading creatorId={creatorId} opening={opening} enabled={Boolean(active && state.data?.enabled && !ageBlocked)} items={historyItems} onPositioned={enableFollowing} onReadIds={ids => setLocallyRead(previous => new Set([...previous, ...ids]))} />}
        <AuiIf condition={(state) => !state.thread.isEmpty || isGiftEventVisualFixture || history.isLoading || history.isError || aiUnavailable}>
        {aiUnavailable && <div className="chat-provider-unavailable" role="status">{tr("Eros Engine is temporarily unavailable. Please try again later.")}</div>}
      {history.isError && !history.data && <div className="chat-load-error" role="alert">{tr("Couldn't load chat history.")} <button type="button" onClick={() => void history.refetch()}>{tr("Retry")}</button></div>}
        {history.hasNextPage && <ThreadPrimitive.LoadEarlier className="chat-older">{tr("Load earlier messages")}</ThreadPrimitive.LoadEarlier>}
        {gifts.hasNextPage && <button type="button" className="chat-older" disabled={gifts.isFetchingNextPage} onClick={() => void gifts.fetchNextPage()}>{tr("Load earlier gifts")}</button>}
        {history.isFetchingNextPage && <p className="chat-load-error" role="status">{tr("Loading earlier messages…")}</p>}
        {history.isLoading && <div className="messages-state"><span className="messages-spinner" /><p>{tr("Loading conversation…")}</p></div>}
        {!history.isLoading && <ThreadPrimitive.Messages>{({ message }) => { if (isGiftEventVisualFixture && message.id === giftFixtureId) return <div className="chat-message-row mine gift-event-row"><GiftEventCard giftId="rose" giftName="Rose" amount={100} occurredAt={giftFixtureTime} status="confirmed" fixture /></div>; const gift = giftById.get(message.id); if (gift) return <div className="chat-message-row mine gift-event-row"><GiftEventCard giftId={gift.giftId as "heart" | "rose" | "teddy" | "diamond"} giftName={gift.giftName} amount={gift.amountStars} occurredAt={gift.occurredAt} status={gift.status} /></div>; const item = displayById.get(message.id) as DisplayMessage | undefined; const presentation = chatMessagePresentation(message.role); return <>{opening?.firstUnreadId === message.id && <div className="chat-new-messages" data-new-messages>{tr("New messages")}</div>}
          <div className={`chat-message-row ${presentation.side}`} data-incoming-id={item?.role === "assistant" && item.incomingReadAt === null && !locallyRead.has(item.id) ? item.id : undefined}>
          <article className={`chat-bubble ${presentation.side}`}><MessagePrimitive.Root><MessagePrimitive.Content /></MessagePrimitive.Root>{item?.reaction && <span className="chat-reaction" role="img" aria-label={`${item.role === "user" ? "Character reaction" : "Your reaction"}: ${item.reaction.emoji}`}>{item.reaction.emoji}</span>}{item?.status && <small className={item.status}>{item.status === "sending" ? tr("Sending…") : item.status === "waiting" ? tr("AI is replying…") : item.status === "accepted" ? tr("Sent") : <>{tr("Couldn't confirm ·")} <button type="button" onClick={() => retry({ id: item.clientMessageId ?? item.id, text: item.text, status: "failed", createdAt: Date.now() })}>{tr("Retry")}</button></>}</small>}{message.createdAt && <time>{activityTime(message.createdAt.toISOString())}</time>}</article></div></>; }}</ThreadPrimitive.Messages>}
        </AuiIf>
        </ThreadPrimitive.Viewport>
        {(showTrialEndedPreview || accessExpired) && <TrialEndedPanel onInviteFriends={onInviteFriends} preview={showTrialEndedPreview} />}
        {pointsExhausted && !accessExpired && <PointsExhaustedPanel plus={points?.tier !== 'free'} onInviteFriends={onInviteFriends} />}
        <div style={{ display: accessExpired ? "none" : "contents" }}><SubscriberComposer creatorName={model.data.displayName} creatorId={model.data.id} allowGift={canSendGift} /></div>
        </ThreadPrimitive.Root>
        </AssistantRuntimeProvider>
      {displayItems.some((item) => item.status === "failed") && <p className="chat-send-error" role="alert">{tr("Delivery couldn't be confirmed. Retrying uses the same message ID.")}</p>}
    </>}
  </section>;
}
