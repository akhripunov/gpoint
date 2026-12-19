import { createElement as h, type ReactNode } from 'react';

/** Shared reel presentation. Playback and actions are provided by each surface. */
export function ReelFrame({ media, overlay, actions }: { media: ReactNode; overlay: ReactNode; actions?: ReactNode }) {
  return h('article', { className: 'reel-card' },
    h('div', { className: 'reel-visual' }, media),
    h('div', { className: 'reel-overlay' }, overlay), actions);
}
