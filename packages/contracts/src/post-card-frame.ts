import { createElement as h, forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

/** Use the same album layout on the web and in the Mini App. */
export function postMediaClassName(count: number, isReel = false) {
  return 'post-card-media' + (isReel && count === 1 ? ' post-card-reel' : '') + (count > 1 ? ' post-card-album' : '')
    + (count === 2 ? ' post-card-album-two' : '') + (count === 3 ? ' post-card-album-three' : '');
}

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
export const PostCommentPrompt = forwardRef<HTMLButtonElement, { label: string } & ButtonHTMLAttributes<HTMLButtonElement>>(
  function PostCommentPrompt({ label, ...buttonProps }, ref) {
    return h('button', { type: 'button', className: 'post-add-comment', ...buttonProps, ref }, label);
  },
);
