import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import {
  AssistantRuntimeProvider,
  AuiIf,
  MessagePrimitive,
  ThreadPrimitive,
  type ThreadMessageLike,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import {
  ApiError,
  creatorConversationHistory,
  creatorConversationSessions,
  creatorMessagesInbox,
  type CreatorConversationPage,
  type CreatorInboxMessageDTO,
} from "./api/client";
import { AvatarImage, Button } from "./ui";

function displayTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(getLanguage(), { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(date);
}

function isAccessClosed(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function ConversationList({ onOpen }: { onOpen: (item: CreatorInboxMessageDTO) => void }) {
  const [query, setQuery] = useState("");
  const inbox = useQuery({
    queryKey: ["creator-messages-inbox-first", query],
    queryFn: () => creatorMessagesInbox(undefined, query),
    retry: false,
    gcTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const older = useInfiniteQuery({
    queryKey: ["creator-messages-inbox-older", query, inbox.data?.nextCursor],
    queryFn: ({ pageParam }) => creatorMessagesInbox(pageParam, query),
    initialPageParam: inbox.data?.nextCursor ?? undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
    enabled: false,
  });
  const items = useMemo(() => {
    const unique = new Map<string, CreatorInboxMessageDTO>();
    for (const item of [...(inbox.data?.items ?? []), ...(older.data?.pages.flatMap((page) => page.items) ?? [])]) unique.set(item.id, item);
    return [...unique.values()].sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
  }, [inbox.data, older.data]);
  const canLoadMore = Boolean(inbox.data?.nextCursor || older.hasNextPage);

  return <section className="creator-messages gpoint-chat-layout" aria-label={tr("Creator messages")}>
    <header className="creator-messages-heading"><div><p className="eyebrow">{tr("CREATOR INBOX")}</p><h2>{tr("Messages")}</h2><p>{tr("Read-only conversations with your audience")}</p></div></header>
    <label className="creator-messages-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Search subscribers…")} aria-label={tr("Search subscribers")} /></label>
    {inbox.isLoading ? <div className="creator-messages-state" role="status">{tr("Loading conversations…")}</div>
      : isAccessClosed(inbox.error) ? <div className="creator-messages-state" role="status"><h3>{tr("Creator messages are not available yet")}</h3><p>{tr("Access will open after the service privacy policy is approved.")}</p></div>
      : inbox.isError ? <div className="creator-messages-state" role="alert"><h3>{tr("Messages are unavailable")}</h3><p>{tr("Your conversations remain in EROS. Try again in a moment.")}</p><Button variant="secondary" onClick={() => void inbox.refetch()}>{tr("Retry")}</Button></div>
        : items.length || canLoadMore ? <div className="creator-message-list gpoint-chat-scroll">
          {items.map((item) => <button key={item.id} type="button" className="creator-message-row" onClick={() => onOpen(item)}>
            <span className="creator-message-avatar"><AvatarImage src={null} name={item.subscriberName} /></span>
            <span className="creator-message-copy"><strong>{item.subscriberName}</strong><span>{item.lastMessageRole === "subscriber" ? tr("Subscriber: ") : tr("Character: ")}{item.lastMessagePreview}</span></span>
            <time dateTime={item.lastMessageAt}>{displayTime(item.lastMessageAt)}</time>
          </button>)}
          {canLoadMore && <button className="creator-message-more" type="button" disabled={older.isFetchingNextPage} onClick={() => void older.fetchNextPage()}>{tr(older.isFetchingNextPage ? "Loading…" : "Load more conversations")}</button>}
        </div> : <div className="creator-messages-state"><h3>{tr("No conversations yet")}</h3><p>{tr("Text conversations with your AI character will appear here.")}</p></div>}
  </section>;
}

function Conversation({ item, onBack }: { item: CreatorInboxMessageDTO; onBack: () => void }) {
  const [selectedSessionId, setSelectedSessionId] = useState(item.id);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const sessions = useQuery({
    queryKey: ["creator-conversation-sessions", item.subscriberId],
    queryFn: () => creatorConversationSessions(item.subscriberId),
    retry: false,
    gcTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  useEffect(() => {
    const available = sessions.data?.items ?? [];
    if (available.length && !available.some((session) => session.id === selectedSessionId)) setSelectedSessionId(available[0].id);
  }, [sessions.data, selectedSessionId]);
  const latest = useQuery({
    queryKey: ["creator-conversation-latest", item.subscriberId, selectedSessionId],
    queryFn: () => creatorConversationHistory(item.subscriberId, selectedSessionId),
    enabled: Boolean(selectedSessionId),
    retry: false,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const history = useInfiniteQuery({
    queryKey: ["creator-conversation", item.subscriberId, selectedSessionId],
    queryFn: ({ pageParam }) => creatorConversationHistory(item.subscriberId, selectedSessionId, pageParam),
    initialPageParam: latest.data?.nextCursor ?? undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
    enabled: false,
  });
  const accessClosed = accessRevoked || isAccessClosed(sessions.error) || isAccessClosed(latest.error) || isAccessClosed(history.error);
  useEffect(() => {
    if (!accessClosed) return;
    setAccessRevoked(true);
  }, [accessClosed]);
  useEffect(() => { setAccessRevoked(false); }, [item.subscriberId, selectedSessionId]);
  const messages = useMemo(() => {
    if (accessClosed) return [];
    const unique = new Map<string, CreatorConversationPage["items"][number]>();
    for (const message of [...(history.data?.pages.flatMap((page) => page.items) ?? []), ...(latest.data?.items ?? [])]) unique.set(message.id, message);
    return [...unique.values()]
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    .map((item): ThreadMessageLike => ({ id: item.id, role: item.role, content: item.text, createdAt: new Date(item.occurredAt) }));
  }, [history.data, latest.data, accessClosed]);
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message) => message,
    isDisabled: true,
    hasEarlier: !accessClosed && (history.hasNextPage || Boolean(latest.data?.nextCursor)),
    onLoadEarlier: async () => { if (!history.hasNextPage && latest.data?.nextCursor) await history.fetchNextPage(); else await history.fetchNextPage(); },
    // No composer is mounted. This handler is a defensive no-op if a future view adds one by mistake.
    onNew: async () => undefined,
  });

  return <section className="creator-conversation gpoint-chat-layout" aria-label={`Conversation with ${item.subscriberName}`}>
    <header className="creator-conversation-heading"><button type="button" onClick={onBack} aria-label={tr("Back to messages")}><ArrowLeft size={20} /></button><span className="creator-message-avatar"><AvatarImage src={null} name={item.subscriberName} /></span><div><h2>{item.subscriberName}</h2><p>{tr("Conversation history · Read only")}</p></div>{(sessions.data?.items.length ?? 0) > 1 && <label className="creator-session-select"><span className="sr-only">{tr("Choose text session")}</span><select aria-label={tr("Choose text session")} value={selectedSessionId} onChange={(event) => { setAccessRevoked(false); setSelectedSessionId(event.target.value); }}><option value="" disabled>{tr("Choose session")}</option>{sessions.data!.items.map((session, index) => <option key={session.id} value={session.id}>{tr("Conversation")} {sessions.data!.items.length - index} · {displayTime(session.lastActiveAt)}</option>)}</select></label>}</header>
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="creator-assistant-thread">
        <AuiIf condition={(state) => state.thread.isEmpty && !latest.isLoading && !history.isLoading && !history.isError && !latest.isError && !accessClosed}>
          <div className="creator-messages-state creator-conversation-empty"><h3>{tr("No messages in this conversation yet")}</h3></div>
        </AuiIf>
        <AuiIf condition={(state) => !state.thread.isEmpty || latest.isLoading || history.isLoading || history.isError || latest.isError || accessClosed}>
        <ThreadPrimitive.Viewport className="creator-assistant-viewport gpoint-chat-scroll" turnAnchor="bottom">
          {accessClosed ? <div className="creator-messages-state" role="status"><h3>{tr("Conversation is no longer available")}</h3><p>{tr("Access to this conversation is not permitted.")}</p><Button variant="secondary" onClick={onBack}>{tr("Back to messages")}</Button></div>
            : latest.isLoading ? <div className="creator-messages-state" role="status">{tr("Loading conversation…")}</div>
            : history.isError && latest.isError ? <div className="creator-messages-state" role="alert"><h3>{tr("Couldn't load conversation")}</h3><p>{tr("The history remains in EROS.")}</p><Button variant="secondary" onClick={() => void Promise.all([history.refetch(), latest.refetch()])}>{tr("Retry")}</Button></div>
              : <>
                {(history.hasNextPage || latest.data?.nextCursor) && <ThreadPrimitive.LoadEarlier className="creator-message-more">{tr("Load earlier messages")}</ThreadPrimitive.LoadEarlier>}
                {history.isFetchingNextPage && <p className="creator-history-loading" role="status">{tr("Loading earlier messages…")}</p>}
                <ThreadPrimitive.Messages>{({ message }) => <article className={`creator-chat-message ${message.role === "user" ? "from-subscriber" : "from-character"}`}>
                  <span>{message.role === "user" ? "Subscriber" : "AI character"}</span>
                  <MessagePrimitive.Root className="creator-message-bubble"><MessagePrimitive.Content /></MessagePrimitive.Root>
                  {message.createdAt && <time dateTime={message.createdAt.toISOString()}>{displayTime(message.createdAt.toISOString())}</time>}
                </article>}</ThreadPrimitive.Messages>
              </>}
        </ThreadPrimitive.Viewport>
        </AuiIf>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  </section>;
}

export function CreatorMessagesPanel() {
  const [selected, setSelected] = useState<CreatorInboxMessageDTO | null>(null);
  return selected ? <Conversation item={selected} onBack={() => setSelected(null)} /> : <ConversationList onOpen={setSelected} />;
}
