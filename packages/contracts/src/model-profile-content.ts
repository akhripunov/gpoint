import { createElement as h, Fragment, type ReactNode } from 'react';
import { ChevronDown, Layers2, Play } from 'lucide-react';

export function ModelProfileContentHeading({ selector, layout }: { selector: ReactNode; layout?: ReactNode }) {
  return h('div', { className: 'model-profile-post-heading' }, h('div', { className:'model-profile-heading-title' }, selector), layout);
}
export function ModelProfileGrid({ layout = 'grid', children }: { layout?: 'grid' | 'list'; children: ReactNode }) {
  return h('div', { className: 'free-grid model-profile-content-' + layout }, children);
}
export function ModelProfileTile({ src, kind, name, caption, href, children, previewMedia, mediaCount = 1, mediaCountLabel, onOpen }: {
  src?: string; kind?: string; name: string; caption?: string | null; href?: string; children?: ReactNode;
  previewMedia?: Array<{ src: string; kind?: string }>;
  mediaCount?: number; mediaCountLabel?: string; onOpen?: () => void;
}) {
  let media: ReactNode = children;
  if (media === undefined) {
    if (!src) media = h('p', null, caption || 'Post');
    else if (kind === 'VIDEO') media = h('span', { className: 'model-profile-tile-media' },
      h('video', { src, muted: true, playsInline: true, preload: 'metadata', onLoadedMetadata:(e:React.SyntheticEvent<HTMLVideoElement>)=>{ const video=e.currentTarget; if(Number.isFinite(video.duration) && video.duration>0.1) video.currentTime=0.1; }, 'aria-label': caption || name + ' reel' }),
      h('span', { className: 'model-profile-video-mark', 'aria-hidden': true }, h(Play, { size: 13, fill: 'currentColor' }), h('span', { className: 'model-profile-video-label' }, 'Reel')));
    else media = h('img', { src, alt: caption || name + ' post', loading: 'lazy' });
  }
  const props = { className: 'model-profile-tile' + (!src ? ' model-profile-text-tile' : '') };
  const previews = previewMedia?.slice(0, 4) ?? [];
  const preview = mediaCount > 1 && previews.length > 1
    ? h('span', { className: 'model-profile-album-preview model-profile-album-preview-' + previews.length, 'aria-hidden': true },
      ...previews.map((item, index) => h('span', { key: index, className: 'model-profile-album-cell' },
        item.kind === 'VIDEO' ? h('video', { src: item.src, muted: true, playsInline: true, preload: 'metadata' })
          : h('img', { src: item.src, alt: '', loading: 'lazy' }))))
    : media;
  const content = mediaCount > 1 ? h(Fragment, null, preview, h('span', {
    className: 'model-profile-album-mark',
    'aria-label': mediaCountLabel ?? `${mediaCount} media items`,
  }, h(Layers2, { size: 15, 'aria-hidden': true }), h('span', { className: 'model-profile-album-count' }, mediaCount))) : media;
  const label = mediaCount > 1 ? `${name} · ${mediaCountLabel ?? `${mediaCount} media items`}` : undefined;
  return href ? h('a', { ...props, href, 'aria-label': label }, content)
    : onOpen ? h('button', { ...props, type: 'button', onClick: onOpen, 'aria-label': label }, content)
      : h('div', props, content);
}

export type ProfileContentTab = 'posts' | 'media' | 'reels';
export function ModelProfileSwitcher({ active, labels, hrefFor, onChange, chooseLabel }: {
  active: ProfileContentTab; labels: Record<ProfileContentTab,string>; chooseLabel?: string;
  hrefFor?: (tab: ProfileContentTab) => string; onChange?: (tab: ProfileContentTab) => void;
}) {
  return h('details', { className:'model-profile-selector' },
    h('summary', { className:'model-profile-type-trigger', 'aria-label':(chooseLabel ?? 'Choose content type, current') + ' ' + labels[active] }, labels[active], h(ChevronDown,{size:16,'aria-hidden':true})),
    h('div', { className:'model-profile-selector-options' }, ...(['posts','media','reels'] as const).map(tab =>
      hrefFor ? h('a',{key:tab,href:hrefFor(tab),'aria-current':tab===active?'page':undefined},labels[tab])
      : h('button',{key:tab,type:'button','aria-pressed':tab===active,onClick:(e:React.MouseEvent)=>{
          e.currentTarget.closest('details')?.removeAttribute('open');onChange?.(tab);
        }},labels[tab]))));
}

export function ModelProfileAbout({ label, bio, children }: { label: string; bio?: string|null; children?: ReactNode }) {
  return h('details',{className:'model-profile-about'},h('summary',null,label),bio && h('p',null,bio),children);
}
