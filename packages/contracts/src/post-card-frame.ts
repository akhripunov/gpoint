import { createElement as h, type ReactNode } from 'react';

/** Shared visual structure for Mini App and public web posts. */
export function PostCardFrame({ label, header, media, actions, caption, footer }: {
  label: string; header: ReactNode; media: ReactNode; actions: ReactNode; caption: ReactNode; footer?: ReactNode;
}) {
  return h('article', { className: 'post-card post-card-v2', 'aria-label': label },
    h('header', { className: 'post-header' }, header), media,
    h(PostEngagementActions, { children: actions }), caption, footer);
}

/** Shared engagement row and comment prompt for post cards. */
export function PostEngagementActions({ children }: { children: ReactNode }) {
  return h('div', { className: 'post-actions' }, children);
}
export function PostCommentPrompt({ label, onClick }: { label: string; onClick?: () => void }) {
  return h('button', { type: 'button', className: 'post-add-comment', onClick }, label);
}
