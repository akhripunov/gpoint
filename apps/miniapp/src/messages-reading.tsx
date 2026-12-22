import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useThreadViewport } from '@assistant-ui/react';
import type { ChatMessageDTO } from '../../../packages/contracts/src/index.js';
import { ApiError } from './api/client';
import { unreadPollDelay } from './messages-unread-policy.js';
import { useMessagesUnread } from './messages-unread';
import { tr } from './i18n';

// The opening position is frozen for this visit, even when read receipts refresh.
export type ChatOpening = { firstUnreadId: string | null };
export function firstUnreadInHistory(items: ChatMessageDTO[]): string | null {
  return items.find(item => item.role === 'assistant' && item.incomingReadAt === null)?.id ?? null;
}

// Assistant UI provides bottom scrolling. Its viewport element also allows anchoring
// an individual historical message, for which it has no public scroll action.
export function ChatReading({ creatorId, opening, enabled, items, onReadIds, onPositioned }: {
  creatorId: string; opening: ChatOpening | null; enabled: boolean; items: ChatMessageDTO[];
  onReadIds: (ids: string[]) => void;
  onPositioned: () => void;
}) {
  const viewport = useThreadViewport(state => state.element.viewport);
  const isAtBottom = useThreadViewport(state => state.isAtBottom);
  const scrollToBottom = useThreadViewport(state => state.scrollToBottom);
  const { visible, acknowledge, acknowledgeIds } = useMessagesUnread();
  const [positioned, setPositioned] = useState(false);
  const [jumping, setJumping] = useState<string | null>(null);
  const [jumpError, setJumpError] = useState(false);
  const [retry, setRetry] = useState(0);
  const seen = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const readCallback = useRef(onReadIds);
  readCallback.current = onReadIds;
  const idsKey = JSON.stringify(items.filter(item => item.role === 'assistant' && item.incomingReadAt === null).map(item => item.id));

  useLayoutEffect(() => {
    if (!viewport || !opening || positioned || !enabled) return;
    let frame = 0;
    if (opening.firstUnreadId) {
      const marker = viewport.querySelector<HTMLElement>('[data-new-messages]');
      if (!marker) return;
      viewport.scrollTo({ top: viewport.scrollTop + marker.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 8, behavior: 'instant' });
      // Let Assistant UI record that the reader has moved away from the bottom
      // before enabling its normal follow behaviour.
      viewport.dispatchEvent(new Event('scroll'));
    } else scrollToBottom({ behavior: 'instant' });
    frame = requestAnimationFrame(() => { setPositioned(true); onPositioned(); });
    return () => cancelAnimationFrame(frame);
  }, [viewport, opening, positioned, enabled, scrollToBottom, items, onPositioned]);

  useEffect(() => {
    if (!viewport || !positioned || !enabled || !visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0, running = false;
    const flush = async () => {
      if (running || controller.signal.aborted) return;
      const ids = [...pending.current].filter(id => !seen.current.has(id)).slice(0, 100);
      if (!ids.length) return;
      running = true;
      try {
        await acknowledgeIds(creatorId, ids, controller.signal);
        if (controller.signal.aborted) return;
        ids.forEach(id => { seen.current.add(id); pending.current.delete(id); });
        readCallback.current(ids); failures = 0;
      } catch (error) {
        if (controller.signal.aborted || (error instanceof ApiError && [401, 403].includes(error.status))) return;
        failures++;
      } finally { running = false; }
      if (!controller.signal.aborted && pending.current.size) timer = setTimeout(() => { timer = undefined; void flush(); }, failures ? unreadPollDelay(failures) : 100);
    };
    const elements = Array.from(viewport.querySelectorAll<HTMLElement>('[data-incoming-id]'));
    const thresholds = [0, ...elements.map(element => Math.min(.6, viewport.clientHeight * .6 / Math.max(1, element.getBoundingClientRect().height)))];
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.incomingId;
        if (id && entry.isIntersecting && entry.intersectionRect.height >= Math.min(entry.boundingClientRect.height * .6, (entry.rootBounds?.height ?? 100) * .6)) pending.current.add(id);
      }
      if (pending.current.size && !running && timer === undefined) timer = setTimeout(() => { timer = undefined; void flush(); }, 100);
    }, { root: viewport, threshold: [...new Set(thresholds)].sort((a, b) => a - b) });
    elements.forEach(element => observer.observe(element));
    if (pending.current.size) timer = setTimeout(() => { timer = undefined; void flush(); }, 100);
    return () => { controller.abort(); observer.disconnect(); if (timer !== undefined) clearTimeout(timer); };
  }, [viewport, positioned, enabled, visible, creatorId, acknowledgeIds, idsKey]);

  useEffect(() => {
    if (!jumping || !enabled || !visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined, cursor: string | undefined, failures = 0;
    const attempt = async () => {
      try {
        const result = await acknowledge(creatorId, jumping, controller.signal, cursor);
        if (controller.signal.aborted) return;
        if (result.complete) { setJumping(null); setJumpError(false); return; }
        if (!result.nextCursor || result.nextCursor === cursor) throw new Error('invalid read continuation');
        cursor = result.nextCursor; failures = 0; timer = setTimeout(() => void attempt(), 250);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403].includes(error.status)) { setJumpError(true); setJumping(null); return; }
        if (cursor && error instanceof ApiError && [400, 404].includes(error.status)) cursor = undefined;
        setJumpError(true); timer = setTimeout(() => void attempt(), unreadPollDelay(++failures));
      }
    };
    void attempt();
    return () => { controller.abort(); if (timer !== undefined) clearTimeout(timer); };
  }, [jumping, enabled, visible, creatorId, acknowledge, retry]);

  const latest = items.at(-1)?.id;
  const controls = <>
    {positioned && !isAtBottom && <button type="button" className="chat-jump-latest" onClick={() => {
      scrollToBottom({ behavior: 'instant' });
      if (latest) { setJumpError(false); setJumping(latest); }
    }}>{tr('Jump to latest message')}</button>}
    {jumpError && <button type="button" className="chat-jump-latest" onClick={() => { if (jumping) setRetry(n => n + 1); else if (latest) { setJumpError(false); setJumping(latest); } }}>{tr('Retry')}</button>}
  </>;
  return viewport?.parentElement ? createPortal(controls, viewport.parentElement) : null;
}
