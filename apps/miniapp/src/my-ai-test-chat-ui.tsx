import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, type ThreadMessageLike, useAuiState, useExternalStoreRuntime } from '@assistant-ui/react';
import { ArrowLeft, ArrowUp, LoaderCircle, MessageCircle, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { myAiTestChatHistory, myAiTestChatSend, myAiTestChatStart, myAiTestChatReset, type MyAiTestChatItem, type MyAiTestChatPage } from './api/client.js';
import { AlertConfirmation, AvatarImage, Button } from './ui/index.js';

type Pending = { generation: number; id: string; text: string; status: 'sending' | 'failed' | 'terminal'; occurredAt: string };

function displayTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(getLanguage(), { hour: 'numeric', minute: '2-digit' }).format(date);
}

function Composer() {
  const empty = useAuiState((state) => state.composer.isEmpty);
  const running = useAuiState((state) => state.thread.isRunning);
  return <ComposerPrimitive.Root className="chat-composer" data-empty={empty} data-running={running}>
    <ComposerPrimitive.Input placeholder={tr("Write a message…")} aria-label={tr("Write a message")} rows={1} maxLength={4000} />
    <ComposerPrimitive.Send aria-label={tr("Send message")} disabled={empty || running}><ArrowUp size={19} aria-hidden="true" /></ComposerPrimitive.Send>
  </ComposerPrimitive.Root>;
}

export function MyAiTestChatUI({ creatorId, creatorName, avatarUrl, onBack, onEdit }: {
  creatorId: string; creatorName: string; avatarUrl?: string | null; onBack: () => void; onEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [olderPages, setOlderPages] = useState<MyAiTestChatPage[]>([]);
  const [resetPending, setResetPending] = useState(false);
  const resetRequest = useRef<{ id: string; generation: number } | null>(null);
  const start = useQuery({
    queryKey: ['my-ai-test-chat-start', creatorId],
    queryFn: () => myAiTestChatStart(creatorId),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const latest = useQuery({
    queryKey: ['my-ai-test-chat-history-latest', creatorId, start.data?.generation],
    queryFn: () => myAiTestChatHistory(creatorId),
    enabled: Boolean(start.data),
    retry: false,
    refetchInterval: 4000,
    refetchIntervalInBackground: false,
    gcTime: 0,
  });
  const send = useMutation({
    mutationFn: ({ id, text, generation }: { id: string; text: string; generation: number }) => myAiTestChatSend(creatorId, { clientMessageId: id, text, generation }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['my-ai-test-chat-history-latest', creatorId] });
    },
    onError: async (error, variables) => { const terminal = ['MY_AI_TEST_CHAT_TURN_TERMINAL', 'MY_AI_TEST_CHAT_STALE_RETRY'].includes((error as { code?: string })?.code ?? ''); setPending((items) => items.map((item) => item.id === variables.id && item.generation === variables.generation ? { ...item, status: terminal ? 'terminal' : 'failed' } : item)); await queryClient.invalidateQueries({ queryKey: ['my-ai-test-chat-history-latest', creatorId] }); },
  });
  const reset = useMutation({
    mutationFn: ({ id, generation }: { id: string; generation: number }) => myAiTestChatReset(creatorId, id, generation),
    onMutate: () => { setResetPending(true); },
    onSuccess: async (page) => {
      resetRequest.current = null;
      setOlderPages([]);
      setPending([]);
      queryClient.setQueryData(['my-ai-test-chat-start', creatorId], page);
      await queryClient.invalidateQueries({ queryKey: ['my-ai-test-chat-history-latest', creatorId] });
      await queryClient.invalidateQueries({ queryKey: ['my-ai-test-chat-status', creatorId] });
    },
    onError: async () => { await queryClient.invalidateQueries({ queryKey: ['my-ai-test-chat-history-latest', creatorId] }); },
    onSettled: () => setResetPending(false),
  });

  const latestPage = latest.data && (!start.data || latest.data.generation >= start.data.generation) ? latest.data : start.data;
  const generation = latestPage?.generation;
  const currentOlderPages = olderPages.filter((page) => page.generation === generation);
  const currentPending = pending.filter((item) => item.generation === generation);
  useEffect(() => {
    if (generation === undefined) return;
    setOlderPages((pages) => pages.filter((page) => page.generation === generation));
    setPending((items) => items.filter((item) => item.generation === generation));
  }, [generation]);
  const confirmReset = () => {
    if (generation === undefined || resetPending) return;
    if (!resetRequest.current || resetRequest.current.generation !== generation) resetRequest.current = { id: crypto.randomUUID(), generation };
    reset.mutate(resetRequest.current);
  };
  const historyItems = useMemo(() => {
    const unique = new Map<string, MyAiTestChatItem>();
    for (const item of [...olderPages.filter((page) => page.generation === latestPage?.generation).flatMap((page) => page.items), ...(latestPage?.items ?? [])]) unique.set(item.id, item);
    return [...unique.values()].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  }, [olderPages, latestPage]);
  const confirmedClientIds = new Set(historyItems.flatMap((item) => item.clientMessageId ? [item.clientMessageId] : []));
  useEffect(() => { if (confirmedClientIds.size) setPending((items) => items.filter((item) => !confirmedClientIds.has(item.id))); }, [historyItems]);

  const submitText = (value: string, retryId?: string) => {
    const text = value.trim();
    if (!text || generation === undefined || send.isPending || resetPending || (!retryId && !latestPage?.remaining)) return;
    const id = retryId ?? crypto.randomUUID();
    setPending((items) => retryId ? items.map((item) => item.id === id ? { ...item, status: 'sending' } : item) : [...items, { generation, id, text, status: 'sending', occurredAt: new Date().toISOString() }]);
    send.mutate({ id, text, generation });
  };

  const loadEarlier = async () => {
    const cursor = (currentOlderPages.length ? currentOlderPages.at(-1)?.nextCursor : latestPage?.nextCursor);
    if (!cursor || latest.isFetching || start.isLoading) return;
    const page = await myAiTestChatHistory(creatorId, cursor);
    if (page.generation !== (latestPage?.generation ?? page.generation)) return;
    setOlderPages((pages) => [...pages, page]);
  };

  const runtimeItems: ThreadMessageLike[] = [
    ...historyItems.map((item) => ({ id: item.id, role: item.role, content: item.text, createdAt: new Date(item.occurredAt) } as ThreadMessageLike)),
    ...currentPending.map((item) => ({ id: item.id, role: 'user', content: item.text, createdAt: new Date(item.occurredAt) } as ThreadMessageLike)),
  ].sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  const displayById = new Map(currentPending.map((item) => [item.id, item]));
  const runtime = useExternalStoreRuntime({
    messages: runtimeItems,
    convertMessage: (message) => message,
    isRunning: send.isPending || resetPending,
    isDisabled: !latestPage || latestPage.remaining <= 0 || start.isError || resetPending,
    hasEarlier: Boolean((currentOlderPages.length ? currentOlderPages.at(-1)?.nextCursor : latestPage?.nextCursor)),
    onLoadEarlier: loadEarlier,
    onNew: async (message) => submitText(message.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('')),
  });

  return <section className="my-ai-test-chat gpoint-chat-layout" aria-label={tr("Test your AI conversation")}>
    <header className="my-ai-test-chat-header">
      <button type="button" className="my-ai-test-chat-back" onClick={onBack} aria-label={tr("Back to My AI")}><ArrowLeft size={21} /></button>
      <AvatarImage src={avatarUrl ?? null} name={creatorName} imageClassName="my-ai-test-chat-avatar-image" fallbackClassName="my-ai-test-chat-avatar-fallback" alt="" />
      <div className="my-ai-test-chat-title"><strong>{creatorName}</strong><span>{tr("AI preview")}</span></div>
      <AlertConfirmation
        trigger={<button type="button" className="my-ai-test-chat-reset" aria-label={tr("Reset test conversation")} disabled={!latestPage || resetPending}><RotateCcw size={19} /></button>}
        title={tr("Start a fresh conversation?")}
        description="Your AI will start a new test conversation without previous conversation memories. Your personalization settings will remain unchanged. The previous test conversation is archived in Eros; archived messages are not permanently deleted."
        confirmLabel="Reset conversation"
        pending={reset.isPending}
        onConfirm={confirmReset}
      />
    </header>
    <div className="my-ai-test-chat-notice"><strong>{tr("Test conversation")}</strong><span>{tr("Only you can see this conversation. Your subscribers are not affected.")}</span></div>
    {start.isLoading ? <div className="my-ai-test-chat-state" role="status"><LoaderCircle className="my-ai-test-chat-spinner" size={18} />{tr("Opening your test chat…")}</div>
      : start.isError ? <div className="my-ai-test-chat-state" role="alert"><strong>{(start.error as { code?: string })?.code === 'MY_AI_TEST_CHAT_PERSONA_UPDATING' ? tr('Updating your AI…') : tr('Test chat is unavailable')}</strong><span>{tr("Check your saved personalization and try again.")}</span><Button variant="secondary" onClick={() => void start.refetch()}>{tr("Try again")}</Button></div>
      : latest.isError ? <div className="my-ai-test-chat-state" role="alert"><strong>{tr("Couldn't load your conversation")}</strong><span>{tr("Your history remains in Eros.")}</span><Button variant="secondary" onClick={() => void latest.refetch()}>{tr("Try again")}</Button></div>
      : <>
        <AssistantRuntimeProvider runtime={runtime}>
          <ThreadPrimitive.Root className="my-ai-test-assistant-thread">
            <ThreadPrimitive.Viewport className="my-ai-test-assistant-viewport gpoint-chat-scroll" ref={scrollRef} turnAnchor="bottom">
              {latestPage?.nextCursor && <ThreadPrimitive.LoadEarlier className="my-ai-test-chat-earlier">{tr("Load earlier messages")}</ThreadPrimitive.LoadEarlier>}
              {latest.isFetching && <span className="sr-only" role="status">{tr("Updating conversation…")}</span>}
              {historyItems.length === 0 && !send.isPending && <div className="my-ai-test-chat-empty"><MessageCircle size={25} aria-hidden="true" /><strong>{tr("Start a conversation with your AI")}</strong><span>{tr("Try a question about its personality, story or communication style.")}</span></div>}
              <ThreadPrimitive.Messages>{({ message }) => {
                const pendingMessage = displayById.get(message.id);
                return <article className={`my-ai-test-message ${message.role === 'user' ? 'from-owner' : 'from-ai'}`}>
                  <span>{message.role === 'user' ? tr('You') : creatorName}</span>
                  <MessagePrimitive.Root className="my-ai-test-message-bubble"><MessagePrimitive.Content /></MessagePrimitive.Root>
                  {pendingMessage?.status === 'sending' && <small role="status">{tr("Sending…")}</small>}
                  {pendingMessage?.status === 'terminal' && <small className="my-ai-test-message-error" role="alert">{tr("This attempt cannot be retried. Write a new message if needed.")}</small>}
                  {pendingMessage?.status === 'failed' && <small className="my-ai-test-message-error" role="alert">{tr("Couldn't confirm ·")} <button type="button" onClick={() => submitText(pendingMessage.text, pendingMessage.id)}>{tr("Retry")}</button></small>}
                  {message.createdAt && <time dateTime={message.createdAt.toISOString()}>{displayTime(message.createdAt.toISOString())}</time>}
                </article>;
              }}</ThreadPrimitive.Messages>
            </ThreadPrimitive.Viewport>
            <Composer />
          </ThreadPrimitive.Root>
        </AssistantRuntimeProvider>
        {reset.isError && <p className="my-ai-test-chat-error" role="alert">{tr("Couldn't confirm the reset. Refresh the conversation or try again.")}</p>}
        {send.isError && <p className="my-ai-test-chat-error" role="alert">{(send.error as { code?: string })?.code === 'MY_AI_TEST_CHAT_LIMIT' ? tr('Your test limit has been reached.') : tr('The reply could not be confirmed. Check the conversation before sending again.')}</p>}
        {latestPage && <div className="my-ai-test-chat-footer"><span>{latestPage.remaining > 0 ? tr('{count} test messages left today', { count: latestPage.remaining }) : tr("You've reached today's test limit. Your free test messages will be available again tomorrow.")}</span><button type="button" onClick={onEdit}>{tr("Edit personalization")}</button></div>}
      </>}
  </section>;
}
