import { GPointMonogram } from './brand-monogram.js';
import { createElement as h, type ReactNode } from 'react';
import { ModelProfileContentHeading, ModelProfileGrid, ModelProfileTile, ModelProfileSwitcher, ModelProfileAbout } from './model-profile-content.js';
import { ModelProfileHeader } from './model-profile-header.js';
import { Heart, MessageCircle, SquarePlay, House, Play, Send, Share2, MoreHorizontal } from 'lucide-react';
import { ReelFrame } from './reel-frame.js';
import { ReelVideo } from './reel-video.js';
import { PostCardFrame, PostCommentPrompt, postMediaClassName } from './post-card-frame.js';

export type ShowcaseModel = { id:string; slug:string; displayName:string; bio:string|null; avatarUrl:string|null; postsCount?:number; reelsCount?:number; followersCount?:number; verified?:boolean; following?:boolean };
export type ShowcasePost = { id:string; isReel:boolean; caption:string|null; publishedAt:string|null; likesCount:number; commentsCount:number; likedByMe:boolean; creator:ShowcaseModel; media:Array<{id:string;kind:string;width:number|null;height:number|null;readUrl:string;posterUrl?:string}> };
export type ShowcaseData = { kind:'feed'|'reels'|'model'|'post'|'reel'; id:string|null; lang:string; profileTab?:'posts'|'media'|'reels'; loginEnabled:boolean; analyticsContainerId:string|null; privacyPolicyUrl?:string|null; model?:ShowcaseModel; items:ShowcasePost[]; nextCursor:string|null };
const el = h;
const path = (kind:string,id:string) => '/' + kind + '/' + encodeURIComponent(id);
const w={feed:'Feed',reels:'Reels',message:'Message',more:'Load more',comments:'Comments',login:'Continue with Telegram',add:'Add a comment',send:'Send',empty:'Nothing published yet',like:'Like',close:'Close',share:'Share',error:'Something went wrong'};
export function ShowcasePage({data, actions}: {data:ShowcaseData;actions?:{
  like:(p:ShowcasePost)=>void; comment:(p:ShowcasePost)=>void; more:()=>void; share?:(p:ShowcasePost)=>void; report?:(p:ShowcasePost)=>void; message?:()=>void; followClick?:()=>void; shareModel?:(model:ShowcaseModel)=>void;
}}) {
  const nav=(href:string,label:string,icon:ReactNode,active:boolean)=>el('a',{href,'aria-current':active?'page':undefined},icon,label);
  const avatar=(c:ShowcaseModel)=>c.avatarUrl?el('img',{className:'avatar tiny',src:c.avatarUrl,alt:''}):el('span',{className:'avatar tiny'},c.displayName.slice(0,2).toUpperCase());
  const reel=(p:ShowcasePost)=>el(ReelFrame,{key:p.id,
    media:p.media.find(m=>m.kind==='VIDEO')
      ? el(ReelVideo,{src:p.media.find(m=>m.kind==='VIDEO')!.readUrl,poster:p.media.find(m=>m.kind==='VIDEO')!.posterUrl})
      : el('span',{className:'reel-player-error',role:'status'},'Video unavailable'),
    overlay:el(ReactFragment,null,el('a',{href:path('model',p.creator.slug)},avatar(p.creator),el('strong',null,p.creator.displayName)),p.caption&&el('p',null,p.caption)),
    actions:el(ReactFragment,null,
      el('button',{type:'button','aria-label':p.likedByMe?'Unlike':w.like,'aria-pressed':p.likedByMe,onClick:()=>actions?.like(p)},el(Heart,{size:25,fill:p.likedByMe?'currentColor':'none'}),el('span',null,p.likesCount)),
      el('button',{type:'button','aria-label':w.comments,onClick:()=>actions?.comment(p)},el(MessageCircle,{size:25}),el('span',null,p.commentsCount)),
      el('button',{type:'button','aria-label':w.share,onClick:()=>actions?.share?.(p)},el(Send,{size:25}))),
    menu:el('details',{className:'showcase-reel-menu'},el('summary',{'aria-label':'Reel actions'},el(MoreHorizontal,{size:24})),
      el('div',{className:'showcase-reel-menu-items'},
        el('button',{type:'button',onClick:(e:React.MouseEvent)=>{e.currentTarget.closest('details')?.removeAttribute('open');actions?.share?.(p);}},w.share),
        el('button',{type:'button',onClick:(e:React.MouseEvent)=>{e.currentTarget.closest('details')?.removeAttribute('open');actions?.report?.(p);}},'Report'))) });
  const card=(p:ShowcasePost)=>el(PostCardFrame,{key:p.id,label:p.creator.displayName,
    header:el(ReactFragment,null,el('a',{className:'post-creator',href:path('model',p.creator.slug)},avatar(p.creator),el('strong',null,p.creator.displayName)),el('a',{className:'showcase-follow',href:'https://t.me/gpointappbot?startapp='+encodeURIComponent('model_'+p.creator.slug),'aria-label':p.creator.following?'View followed model in Telegram':'Follow in Telegram',onClick:()=>actions?.followClick?.()},p.creator.following?'Following':'Follow'),el('details',{className:'showcase-post-menu'},el('summary',{'aria-label':'Post actions'},el(MoreHorizontal,{size:24})),
        el('button',{type:'button',onClick:(e:React.MouseEvent)=>{e.currentTarget.closest('details')?.removeAttribute('open');actions?.share?.(p);}},el(Share2,{size:16}),w.share),
        el('button',{type:'button',onClick:(e:React.MouseEvent)=>{e.currentTarget.closest('details')?.removeAttribute('open');actions?.report?.(p);}},'Report')),),
    media:el('div',{className:postMediaClassName(p.media.length)},...p.media.map(m=>el('div',{key:m.id,className:'post-media'},m.kind==='VIDEO'
      ?el('video',{...(p.isReel?{'data-src':m.readUrl,muted:true}:{src:m.readUrl}),controls:true,playsInline:true,preload:'none',poster:m.posterUrl})
      :el('img',{src:m.readUrl,alt:p.creator.displayName,loading:'lazy',width:m.width??undefined,height:m.height??undefined})))),
    actions:el(ReactFragment,null,
      el('button',{type:'button','aria-label':w.like,'aria-pressed':p.likedByMe,onClick:()=>actions?.like(p)},el(Heart,{size:24,fill:p.likedByMe?'currentColor':'none'}),p.likesCount),
      el('button',{type:'button','aria-label':w.comments,onClick:()=>actions?.comment(p)},el(MessageCircle,{size:24}),p.commentsCount),
      el('button',{type:'button','aria-label':w.share,onClick:()=>actions?.share?.(p)},el(Send,{size:24}))),
    caption:el('p',{className:'post-caption'},el('strong',null,p.creator.displayName),' ',p.caption),
    footer:el(PostCommentPrompt,{label:w.add,onClick:()=>actions?.comment(p)})
  });
  const model=data.model;
  const tabNames = {posts:'Posts',media:'Media',reels:'Reels'};
  const selector = el(ModelProfileSwitcher,{active:data.profileTab??'posts',labels:tabNames,chooseLabel:'Choose content type, current',
    hrefFor:tab=>'?tab='+tab});
  return el('div',{className:'showcase-shell'},
    el('aside',{className:'showcase-nav'},el('a',{className:'showcase-brand',href:'/', 'aria-label':'GPoint home'},el(GPointMonogram)),
      el('nav',null,nav('/',w.feed,el(House,{size:21}),data.kind==='feed'),nav('/reels',w.reels,el(SquarePlay,{size:21}),data.kind==='reels'))),
    el('main',{className:'showcase-main'},
      model ? el('section',{className:'model-profile showcase-model','aria-label':model.displayName},
        el(ModelProfileHeader,{avatar:model.avatarUrl?el('img',{src:model.avatarUrl,alt:model.displayName+' avatar'}):model.displayName.slice(0,2).toUpperCase(),name:model.displayName,
          controls:el(ReactFragment,null,
            el('a',{className:'model-profile-follow',href:'https://t.me/gpointappbot?startapp='+encodeURIComponent('model_'+model.slug),'aria-label':'Follow in Telegram',onClick:()=>actions?.followClick?.()},'Follow'),
            el('a',{className:'model-profile-message',href:'https://t.me/gpointappbot?startapp='+encodeURIComponent('message_'+model.slug),onClick:()=>actions?.message?.()},el(MessageCircle,{size:18}),w.message),
            el('button',{type:'button',className:'model-profile-share','aria-label':'Share model profile',onClick:()=>actions?.shareModel?.(model)},el(Share2,{size:20}))),
          stats:el(ReactFragment,null,el('span',null,el('strong',null,model.postsCount??0),el('small',null,'Posts')),el('span',null,el('strong',null,model.followersCount??0),el('small',null,'Followers')))}),
        el('div',{className:'model-profile-main'},
          el(ModelProfileContentHeading,{selector}),
          el(ModelProfileGrid,{children:data.items.flatMap(p=>{
            const media=data.profileTab==='media'?p.media:p.media.slice(0,1);
            const href=path(p.isReel?'reel':'post',p.id);
            return media.length?media.map(m=>el(ModelProfileTile,{key:m.id,src:m.readUrl,kind:m.kind,name:model.displayName,caption:p.caption,href,
              previewMedia:data.profileTab==='media'?undefined:p.media.slice(0,4).map(item=>({src:item.readUrl,kind:item.kind})),
              mediaCount:data.profileTab==='media'?1:p.media.length})):
              [el(ModelProfileTile,{key:p.id,name:model.displayName,caption:p.caption,href})];
          })}),
          model.bio&&el(ModelProfileAbout,{label:'About '+model.displayName,bio:model.bio})))
      : el(ReactFragment,null,
        data.kind==='feed'||data.kind==='reels' ? el('h1',{className:'showcase-visually-hidden'},data.kind==='reels'?w.reels:w.feed) : null,
        el('section',{className:data.kind==='reels'||data.kind==='reel'?'showcase-reels':'showcase-feed'},...data.items.map(p=>data.kind==='reels'||data.kind==='reel'?reel(p):card(p)),
          (data.kind==='reels'||data.kind==='reel')&&!data.items.length&&el('p',{className:'reel-empty',role:'status'},w.empty),
          (data.kind==='reels'||data.kind==='reel')&&data.nextCursor&&el('button',{type:'button',className:'reel-load-more',onClick:()=>actions?.more()},w.more))),
      !data.items.length&&data.kind!=='reels'&&data.kind!=='reel'&&el('p',null,w.empty),
      data.kind!=='reels'&&data.kind!=='reel'&&data.nextCursor&&el('button',{type:'button',className:data.kind==='feed'?'feed-load-more':undefined,onClick:()=>actions?.more()},w.more)));
}
import { Fragment as ReactFragment } from 'react';
