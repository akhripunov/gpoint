import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, MessageCircle, Plus, Search, ShieldAlert } from "lucide-react";
import { acceptCreatorVisibilityConsent, ApiError, creator, creatorMessages, creatorVisibilityConsent, messages, messagesState, sendCreatorMessage } from "./api/client";
import type { ChatMessageDTO, MessageThreadDTO } from "../../../packages/contracts/src/index.js";
import { mergePendingMessages } from "./messages-pending.js";
import { messageChannelAvatarSource } from "./avatar-display.js";
import { AvatarImage, Button, UnreadBadge } from "./ui";
import { filterMessageThreads } from "./messages-search.js";
import { useMessagesUnread, useVisibleMessageReads } from "./messages-unread";
import { chatMessagePresentation } from "./messages-unread-policy.js";

function Avatar({ src, name, className = "" }: { src: string | null; name: string; className?: string }) {
  return <span className={`messages-avatar ${className}`}><AvatarImage src={src} name={name} /></span>;
}

function activityTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const now = Date.now();
  const elapsed = Math.max(0, now - date.getTime());
  if (elapsed < 60_000) return "now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function preview(item: MessageThreadDTO) {
  if (!item.lastMessagePreview) return "Start a conversation";
  return item.lastMessageRole === "user" ? `You: ${item.lastMessagePreview}` : item.lastMessagePreview;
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

  if (state.isLoading) return <div className="messages-state"><span className="messages-spinner" /><p>Loading messages…</p></div>;
  if (state.isError || !state.data?.enabled) return <div className="messages-state"><MessageCircle size={32} /><h2>Messages unavailable</h2><p>Conversations are temporarily unavailable. Please try again later.</p></div>;
  if (inbox.isError) return <div className="messages-state"><MessageCircle size={32} /><h2>Couldn't load messages</h2><p>Your conversations are safe. Try again.</p><Button variant="secondary" onClick={() => void inbox.refetch()}>Retry</Button></div>;

  return <section className="messages-inbox" aria-label="Messages">
    <header className="messages-page-heading"><div><p className="eyebrow">YOUR CONVERSATIONS</p><h1>Messages</h1></div><button type="button" className="messages-compose" aria-label="Explore models to start a conversation" title="Explore models to start a conversation" onClick={explore}><Plus size={20} /></button></header>
    <label className="messages-search"><Search size={19} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search messages…" aria-label="Search messages" /><span className="sr-only">Searches loaded conversations by creator and last message.</span></label>
    {inbox.isLoading ? <div className="messages-state"><span className="messages-spinner" /><p>Loading conversations…</p></div> : filteredItems.length ? <div className="messages-thread-list">
      {filteredItems.map((item) => <button type="button" className={`messages-thread${unreadCount(item) > 0 ? " unread" : ""}`} aria-label={`${item.creator.displayName}${unreadCount(item) > 0 ? `, ${unreadCount(item)} unread messages` : ""}`} key={item.creator.id} onClick={() => openChat(item.creator.slug)}>
        <Avatar src={item.creator.avatarUrl} name={item.creator.displayName} />
        <span className="messages-thread-copy"><strong>{item.creator.displayName}{item.creator.verified && <span className="messages-verified" aria-label="Verified">✓</span>}</strong><span>{preview(item)}</span></span>
        <span className="messages-thread-meta"><time dateTime={item.lastMessageAt}>{activityTime(item.lastMessageAt)}</time><UnreadBadge count={unreadCount(item)} /></span>
      </button>)}
      {inbox.hasNextPage && <button type="button" className="messages-load-more" disabled={inbox.isFetchingNextPage} onClick={() => void inbox.fetchNextPage()}>{inbox.isFetchingNextPage ? "Loading…" : "Load more"}</button>}
    </div> : search.trim() ? <div className="messages-empty messages-no-results"><span className="messages-empty-icon"><Search size={26} /></span><h2>No conversations found</h2><p>Try another creator name or message.</p><button type="button" className="messages-clear-search" onClick={() => setSearch("")}>Clear search</button></div> : <div className="messages-empty"><span className="messages-empty-icon"><MessageCircle size={26} /></span><h2>No messages yet</h2><p>Start a conversation from a model profile.</p><Button onClick={explore}>Explore models</Button></div>}
  </section>;
}

type PendingMessage = { id: string; text: string; status: "sending" | "waiting" | "failed"; createdAt: number };
type DisplayMessage = ChatMessageDTO & { status?: PendingMessage["status"] | "accepted" };

export function ModelChat({ slug, back }: { slug: string; back: () => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [ageRequired, setAgeRequired] = useState(false);
  const [providerUnavailable, setProviderUnavailable] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const historyRoot = useRef<HTMLDivElement>(null);
  const { visible } = useMessagesUnread();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const model = useQuery({ queryKey: ["creator", slug], queryFn: () => creator(slug), retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2 });
  const state = useQuery({ queryKey: ["messages-state"], queryFn: messagesState });
  const visibility = useQuery({ queryKey: ["creator-visibility-consent"], queryFn: creatorVisibilityConsent, retry: false });
  const acceptVisibility = useMutation({ mutationFn: () => acceptCreatorVisibilityConsent(visibility.data!.version), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creator-visibility-consent"] }) });
  const creatorId = model.data?.id;
  const history = useInfiniteQuery({
    queryKey: ["creator-messages", creatorId],
    queryFn: ({ pageParam }) => creatorMessages(creatorId!, pageParam),
    refetchInterval: 3000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(visible && creatorId && state.data?.enabled && !state.data.ageAssuranceRequired),
  });
  const send = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => sendCreatorMessage(creatorId!, { clientMessageId: id, text }),
    onSuccess: (result, variables) => {
      const key = ["creator-messages", creatorId];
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
  const pages = history.data?.pages ?? [];
  const historyItems = pages.flatMap((page) => page.items).sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const displayItems = mergePendingMessages(historyItems, pending) as DisplayMessage[];
  const ageBlocked = ageRequired || state.data?.ageAssuranceRequired === true;
  const aiUnavailable = providerUnavailable || state.data?.aiAvailable === false;
  const visibilityRequired = visibility.data?.enabled === true && visibility.data.accepted !== true;
  const visibilityPolicyUnavailable = visibility.isError && visibility.error instanceof ApiError && visibility.error.status !== 404;
  useEffect(() => {
    if (state.data?.ageAssuranceRequired) window.dispatchEvent(new Event("gpoint:age-assurance-required"));
  }, [state.data?.ageAssuranceRequired]);
  useVisibleMessageReads(creatorId, historyRoot, displayItems, Boolean(state.data?.enabled && !ageBlocked && !history.isLoading && !history.isError));
  const canSend = Boolean(creatorId && state.data?.enabled && !ageBlocked && !aiUnavailable && !visibilityRequired && !visibilityPolicyUnavailable && !visibility.isLoading && !send.isPending);

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [displayItems.length]);
  useEffect(() => {
    const persistedClientIds = new Set(historyItems.flatMap((item) => item.clientMessageId ? [item.clientMessageId] : []));
    if (!persistedClientIds.size) return;
    setPending((all) => all.filter((item) => !persistedClientIds.has(item.id)));
  }, [history.data, creatorId]);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || text.length > 4000 || !canSend) return;
    const id = crypto.randomUUID();
    setPending((all) => [...all, { id, text, status: "sending", createdAt: Date.now() }]);
    setProviderUnavailable(false);
    setDraft("");
    send.mutate({ id, text });
  };
  const retry = (item: PendingMessage) => {
    if (!ageBlocked && !send.isPending) {
      setPending((all) => all.map((candidate) => candidate.id === item.id ? { ...candidate, status: "sending" } : candidate));
      send.mutate({ id: item.id, text: item.text });
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return <section className="messages-chat gpoint-chat-layout" aria-label="Chat">
    <header className="chat-header"><button type="button" onClick={back} aria-label="Back to messages"><ArrowLeft size={22} /></button>{model.data && <><Avatar src={messageChannelAvatarSource(model.data)} name={model.data.displayName} /><div className="chat-header-name"><strong>{model.data.displayName}</strong><span>@{model.data.slug}</span><small>{visibility.data?.enabled ? "AI character · your creator may review this chat with your permission" : "AI character"}</small></div></>}</header>
    {model.isLoading || state.isLoading ? <div className="messages-state"><span className="messages-spinner" /><p>Opening conversation…</p></div> : model.isError || !model.data ? <div className="messages-state"><h2>Model unavailable</h2><p>This model profile can't be opened right now.</p><Button variant="secondary" onClick={back}>Back to messages</Button></div> : state.isError || !state.data?.enabled ? <div className="messages-state"><h2>Messages unavailable</h2><p>Conversations are temporarily unavailable.</p></div> : ageBlocked ? <div className="messages-gate" role="alert"><ShieldAlert size={25} /><h2>Messages are unavailable</h2><p>Age assurance is required before you can send messages. Messages cannot collect or change your age status.</p></div> : <>
        <div className="chat-history gpoint-chat-scroll" ref={historyRoot} aria-live="polite">
        {aiUnavailable && <div className="chat-provider-unavailable" role="status">Eros Engine is temporarily unavailable. Please try again later.</div>}
      {history.isError && <div className="chat-load-error" role="alert">Couldn't load chat history. <button type="button" onClick={() => void history.refetch()}>Retry</button></div>}
        {history.hasNextPage && <button className="chat-older" disabled={history.isFetchingNextPage} type="button" onClick={() => void history.fetchNextPage()}>{history.isFetchingNextPage ? "Loading…" : "Load earlier messages"}</button>}
        {history.isLoading && <div className="messages-state"><span className="messages-spinner" /><p>Loading conversation…</p></div>}
        {!history.isLoading && displayItems.map((item) => { const presentation = chatMessagePresentation(item.role); return <div className={`chat-message-row ${presentation.side}`} data-incoming-message-id={presentation.incoming ? item.id : undefined} key={item.id}><article className={`chat-bubble ${presentation.side}`}><p>{item.text}</p>{item.status && <small className={item.status}>{item.status === "sending" ? "Sending…" : item.status === "waiting" ? "Агата отвечает…" : item.status === "accepted" ? "Sent" : <>Couldn't confirm · <button type="button" onClick={() => retry({ id: item.clientMessageId ?? item.id, text: item.text, status: "failed", createdAt: Date.now() })}>Retry</button></>}</small>}<time>{activityTime(item.occurredAt)}</time></article></div>; })}
        {!history.isLoading && !displayItems.length && <div className="chat-welcome"><Avatar src={messageChannelAvatarSource(model.data)} name={model.data.displayName} className="large" /><h2>{model.data.displayName}</h2><p>Start a conversation. You’re chatting with an AI character for this creator.</p></div>}
        <div ref={bottomRef} />
      </div>
      {displayItems.some((item) => item.status === "failed") && <p className="chat-send-error" role="alert">Delivery couldn't be confirmed. Retrying uses the same message ID.</p>}
      {visibilityPolicyUnavailable && <aside className="creator-visibility-disclosure" role="alert"><strong>Messaging is temporarily unavailable.</strong><span>We couldn't confirm the privacy notice required before sending a message.</span></aside>}
      {visibilityRequired && <aside className="creator-visibility-disclosure" aria-label="Creator conversation visibility notice"><strong>You’re chatting with an AI character.</strong><span>The creator may review this conversation, including its existing history. EROS stores the conversation history.</span><button type="button" disabled={acceptVisibility.isPending} onClick={() => acceptVisibility.mutate()}>{acceptVisibility.isPending ? "Saving…" : "Continue and allow creator viewing"}</button>{acceptVisibility.isError && <small role="alert">Couldn't save your permission. Please try again.</small>}</aside>}
      <form className="chat-composer" onSubmit={submit}><textarea ref={fieldRef} value={draft} onChange={(event) => setDraft(event.target.value.slice(0, 4000))} onKeyDown={onKeyDown} placeholder="Message…" aria-label="Message" rows={1} maxLength={4000} disabled={!canSend} /><span className="chat-composer-meta">{draft.length > 3600 ? `${draft.length}/4000` : ""}</span><button type="submit" disabled={!draft.trim() || !canSend} aria-label="Send message"><ArrowUp size={19} /></button></form>
    </>}
  </section>;
}
