import { createElement as h } from 'react';

/** The approved GPoint monogram shared by the Mini App and public website. */
export function GPointMonogram() {
  return h('span', { className: 'gpoint-logo gpoint-logo-monogram', role: 'img', 'aria-label': 'GPoint' },
    h('img', { src: '/brand/gpoint-logo-approved.png', alt: '', 'aria-hidden': true }));
}
