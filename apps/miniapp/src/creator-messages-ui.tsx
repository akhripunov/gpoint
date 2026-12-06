import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  type ThreadMessageLike,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import {
  ApiError,
  creatorConversationHistory,
  creatorMessagesInbox,
  type CreatorConversationPage,
  type CreatorInboxMessageDTO,
} from "./api/client";
import { AvatarImage, Button } from "./ui";

function displayTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(date);
}

function isAccessClosed(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function ConversationList({ onOpen }: { onOpen: (item: CreatorInboxMessageDTO) => void }) {
  const [query, setQuery] = useState("");
  const inbox = useInfiniteQuery({
    queryKey: ["creator-messages-inbox", query],
    queryFn: ({ pageParam }) => creatorMessagesInbox(pageParam, query),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const items = useMemo(() => inbox.data?.pages.flatMap((page) => page.items).sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt)) ?? [], [inbox.data]);

  return <section className="creator-messages gpoint-chat-layout" aria-label="Creator messages">
    <header className="creator-messages-heading"><div><p className="eyebrow">CREATOR INBOX</p><h2>Messages</h2><p>Read-only conversations with your audience</p></div></header>
    <label className="creator-messages-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search subscribers…" aria-label="Search subscribers" /></label>
    {inbox.isLoading ? <div className="creator-messages-state" role="status">Loading conversations…</div>
      : isAccessClosed(inbox.error) ? <div className="creator-messages-state" role="status"><h3>Creator messages are not available yet</h3><p>Access to conversations requires an approved privacy policy and subscriber permission.</p></div>
      : inbox.isError ? <div className="creator-messages-state" role="alert"><h3>Messages are unavailable</h3><p>Your conversations remain in EROS. Try again in a moment.</p><Button variant="secondary" onClick={() => void inbox.refetch()}>Retry</Button></div>
        : items.length || inbox.hasNextPage ? <div className="creator-message-list gpoint-chat-scroll">
          {items.map((item) => <button key={item.id} type="button" className="creator-message-row" onClick={() => onOpen(item)}>
            <span className="creator-message-avatar"><AvatarImage src={null} name={item.subscriberName} /></span>
            <span className="creator-message-copy"><strong>{item.subscriberName}</strong><span>{item.lastMessageRole === "subscriber" ? "Subscriber: " : "Character: "}{item.lastMessagePreview}</span></span>
            <time dateTime={item.lastMessageAt}>{displayTime(item.lastMessageAt)}</time>
          </button>)}
          {inbox.hasNextPage && <button className="creator-message-more" type="button" disabled={inbox.isFetchingNextPage} onClick={() => void inbox.fetchNextPage()}>{inbox.isFetchingNextPage ? "Loading…" : "Load more conversations"}</button>}
        </div> : <div className="creator-messages-state"><h3>No conversations yet</h3><p>Chats become available here after a subscriber agrees that you may view the conversation.</p></div>}
  </section>;
}

function Conversation({ item, onBack }: { item: CreatorInboxMessageDTO; onBack: () => void }) {
  const latest = useQuery({
    queryKey: ["creator-conversation-latest", item.subscriberId, item.id],
    queryFn: () => creatorConversationHistory(item.subscriberId, item.id),
    retry: false,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const history = useInfiniteQuery({
    queryKey: ["creator-conversation", item.subscriberId, item.id],
    queryFn: ({ pageParam }) => creatorConversationHistory(item.subscriberId, item.id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
  });
  const accessClosed = isAccessClosed(latest.error) || isAccessClosed(history.error);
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
    hasEarlier: !accessClosed && history.hasNextPage,
    onLoadEarlier: async () => { await history.fetchNextPage(); },
    // No composer is mounted. This handler is a defensive no-op if a future view adds one by mistake.
    onNew: async () => undefined,
  });

  return <section className="creator-conversation gpoint-chat-layout" aria-label={`Conversation with ${item.subscriberName}`}>
    <header className="creator-conversation-heading"><button type="button" onClick={onBack} aria-label="Back to messages"><ArrowLeft size={20} /></button><span className="creator-message-avatar"><AvatarImage src={null} name={item.subscriberName} /></span><div><h2>{item.subscriberName}</h2><p>Conversation history · Read only</p></div></header>
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="creator-assistant-thread">
        <ThreadPrimitive.Viewport className="creator-assistant-viewport gpoint-chat-scroll" turnAnchor="bottom">
          {accessClosed ? <div className="creator-messages-state" role="status"><h3>Conversation is no longer available</h3><p>Access to this conversation is not permitted.</p><Button variant="secondary" onClick={onBack}>Back to messages</Button></div>
            : history.isLoading && latest.isLoading ? <div className="creator-messages-state" role="status">Loading conversation…</div>
            : history.isError && latest.isError ? <div className="creator-messages-state" role="alert"><h3>Couldn't load conversation</h3><p>The history remains in EROS.</p><Button variant="secondary" onClick={() => void Promise.all([history.refetch(), latest.refetch()])}>Retry</Button></div>
              : <>
                {history.hasNextPage && <ThreadPrimitive.LoadEarlier className="creator-message-more">Load earlier messages</ThreadPrimitive.LoadEarlier>}
                {history.isFetchingNextPage && <p className="creator-history-loading" role="status">Loading earlier messages…</p>}
                <ThreadPrimitive.Messages>{({ message }) => <article className={`creator-chat-message ${message.role === "user" ? "from-subscriber" : "from-character"}`}>
                  <span>{message.role === "user" ? "Subscriber" : "AI character"}</span>
                  <MessagePrimitive.Root className="creator-message-bubble"><MessagePrimitive.Content /></MessagePrimitive.Root>
                  {message.createdAt && <time dateTime={message.createdAt.toISOString()}>{displayTime(message.createdAt.toISOString())}</time>}
                </article>}</ThreadPrimitive.Messages>
              </>}
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  </section>;
}

export function CreatorMessagesPanel() {
  const [selected, setSelected] = useState<CreatorInboxMessageDTO | null>(null);
  return selected ? <Conversation item={selected} onBack={() => setSelected(null)} /> : <ConversationList onOpen={setSelected} />;
}
