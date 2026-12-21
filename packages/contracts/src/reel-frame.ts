import { createElement as h, type ReactNode } from 'react';

/** Shared reel presentation. Playback and actions are provided by each surface. */
export function ReelFrame({ media, overlay, actions, menu }: {
  media: ReactNode; overlay: ReactNode; actions?: ReactNode; menu?: ReactNode;
}) {
  return h('article', { className: 'reel-card' },
    h('div', { className: 'reel-visual' }, media),
    h('div', { className: 'reel-overlay' }, overlay),
    actions && h('div', { className: 'reel-actions' }, actions),
    menu && h('div', { className: 'reel-menu' }, menu));
}
