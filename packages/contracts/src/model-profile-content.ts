import { createElement as h, type ReactNode } from 'react';
import { ChevronDown, Play } from 'lucide-react';

export function ModelProfileContentHeading({ selector, layout }: { selector: ReactNode; layout?: ReactNode }) {
  return h('div', { className: 'model-profile-post-heading' }, h('div', { className:'model-profile-heading-title' }, selector), layout);
}
export function ModelProfileGrid({ layout = 'grid', children }: { layout?: 'grid' | 'list'; children: ReactNode }) {
  return h('div', { className: 'free-grid model-profile-content-' + layout }, children);
}
export function ModelProfileTile({ src, kind, name, caption, href, children }: {
  src?: string; kind?: string; name: string; caption?: string | null; href?: string; children?: ReactNode;
}) {
  let media: ReactNode = children;
  if (media === undefined) {
    if (!src) media = h('p', null, caption || 'Post');
    else if (kind === 'VIDEO') media = h('span', { className: 'model-profile-tile-media' },
      h('video', { src, muted: true, playsInline: true, preload: 'metadata', onLoadedMetadata:(e:React.SyntheticEvent<HTMLVideoElement>)=>{ const video=e.currentTarget; if(Number.isFinite(video.duration) && video.duration>0.1) video.currentTime=0.1; }, 'aria-label': caption || name + ' reel' }),
      h('span', { className: 'model-profile-video-mark', 'aria-hidden': true }, h(Play, { size: 13, fill: 'currentColor' }), 'Reel'));
    else media = h('img', { src, alt: caption || name + ' post', loading: 'lazy' });
  }
  const props = { className: 'model-profile-tile' + (!src ? ' model-profile-text-tile' : '') };
  return href ? h('a', { ...props, href }, media) : h('div', props, media);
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
