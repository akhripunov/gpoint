import { createElement as h, type ReactNode } from 'react';

/** Shared profile structure. Callers supply actions appropriate to their surface. */
export function ModelProfileHeader({ avatar, name, verified, controls, stats, verification, afterControls }: {
  avatar: ReactNode; name: string; verified?: boolean; verification?: ReactNode; controls: ReactNode; stats: ReactNode; afterControls?: ReactNode;
}) {
  return h('div', { className: 'model-profile-main' },
    h('div', { className: 'model-profile-overview' },
      h('span', { className: 'model-profile-avatar' }, avatar),
      h('div', { className: 'model-profile-details' }, h('h1', null, name, verified && verification))),
    h('div', { className: 'model-profile-controls' }, controls),
    afterControls,
    h('div', { className: 'model-profile-stats' }, stats));
}
