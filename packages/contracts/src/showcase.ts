import { createElement as h, useState, useEffect, type ReactNode } from 'react';
import { Heart, MessageCircle, SquarePlay, House, Play, Send } from 'lucide-react';
import { PostCardFrame } from './post-card-frame.js';

export type ShowcaseModel = { id:string; slug:string; displayName:string; bio:string|null; avatarUrl:string|null; postsCount?:number; reelsCount?:number };
export type ShowcasePost = { id:string; isReel:boolean; caption:string|null; publishedAt:string|null; likesCount:number; commentsCount:number; likedByMe:boolean; creator:ShowcaseModel; media:Array<{id:string;kind:string;width:number|null;height:number|null;readUrl:string}> };
export type ShowcaseData = { kind:'feed'|'reels'|'model'|'post'|'reel'; id:string|null; lang:string; loginEnabled:boolean; analyticsContainerId:string|null; model?:ShowcaseModel; items:ShowcasePost[]; nextCursor:string|null };
const el = h;
const path = (kind:string,id:string) => '/' + kind + '/' + encodeURIComponent(id);
const words = {
  en:{feed:'Feed',reels:'Reels',message:'Message',discover:'Discover creators',more:'Load more',comments:'Comments',login:'Continue with Telegram',add:'Add a comment',send:'Send',empty:'Nothing published yet',like:'Like',close:'Close',share:'Share',error:'Something went wrong'},
  ru:{feed:'Лента',reels:'Reels',message:'Написать',discover:'Открывайте авторов',more:'Загрузить ещё',comments:'Комментарии',login:'Продолжить через Telegram',add:'Добавить комментарий',send:'Отправить',empty:'Публикаций пока нет',like:'Нравится',close:'Закрыть',share:'Поделиться',error:'Что-то пошло не так'}
};
export function ShowcasePage({data, actions}: {data:ShowcaseData;actions?:{
  like:(p:ShowcasePost)=>void; comment:(p:ShowcasePost)=>void; more:()=>void; share?:(p:ShowcasePost)=>void; report?:(p:ShowcasePost)=>void;
}}) {
  const w=words[data.lang==='ru'?'ru':'en'];
  const nav=(href:string,label:string,icon:ReactNode,active:boolean)=>el('a',{href:href+'?lang='+data.lang,'aria-current':active?'page':undefined},icon,label);
  const avatar=(c:ShowcaseModel)=>c.avatarUrl?el('img',{className:'avatar tiny',src:c.avatarUrl,alt:''}):el('span',{className:'avatar tiny'},c.displayName.slice(0,2).toUpperCase());
  const card=(p:ShowcasePost)=>el(PostCardFrame,{key:p.id,label:p.creator.displayName,
    header:el('a',{className:'post-creator',href:path('model',p.creator.slug)+'?lang='+data.lang},avatar(p.creator),el('strong',null,p.creator.displayName)),
    media:el('div',{className:'post-media'},...p.media.map(m=>m.kind==='VIDEO'
      ?el('video',{key:m.id,...(p.isReel?{'data-src':m.readUrl,muted:true}:{src:m.readUrl}),controls:true,playsInline:true,preload:'none'})
      :el('img',{key:m.id,src:m.readUrl,alt:p.creator.displayName,loading:'lazy',width:m.width??undefined,height:m.height??undefined}))),
    actions:el(ReactFragment,null,
      el('button',{type:'button','aria-label':w.like,'aria-pressed':p.likedByMe,onClick:()=>actions?.like(p)},el(Heart,{size:22,fill:p.likedByMe?'currentColor':'none'}),p.likesCount),
      el('button',{type:'button','aria-label':w.comments,onClick:()=>actions?.comment(p)},el(MessageCircle,{size:22}),p.commentsCount),
      el('button',{type:'button','aria-label':w.share,onClick:()=>actions?.share?.(p)},el(Send,{size:20})),
      el('button',{type:'button','aria-label':data.lang==='ru'?'Пожаловаться':'Report',onClick:()=>actions?.report?.(p)},'⋯')),
    caption:el('p',{className:'post-caption'},el('strong',null,p.creator.displayName),' ',p.caption)
  });
  const model=data.model;
  return el('div',{className:'showcase-shell'},
    el('aside',{className:'showcase-nav'},el('a',{className:'showcase-brand',href:'/?lang='+data.lang},'GPoint'),
      el('nav',null,nav('/',w.feed,el(House,{size:21}),data.kind==='feed'),nav('/reels',w.reels,el(SquarePlay,{size:21}),data.kind==='reels')),
      el('div',{className:'showcase-languages','aria-label':'Language'},...['en','ru'].map(lang=>el('a',{key:lang,href:'?lang='+lang,hrefLang:lang,'aria-current':data.lang===lang?'true':undefined},lang.toUpperCase())))),
    el('main',{className:'showcase-main'},
      el('header',{className:'showcase-heading'},model
        ?el(ReactFragment,null,avatar(model),el('h1',null,model.displayName),el('p',null,model.bio),model.postsCount!==undefined&&el('p',{className:'showcase-counts'},model.postsCount+' '+(data.lang==='ru'?'публикаций':'posts')+' · '+(model.reelsCount??0)+' Reels'),el('a',{className:'showcase-message',href:'https://t.me/gpointappbot?startapp='+encodeURIComponent('message_'+model.slug)},el(Send,{size:16}),w.message))
        :el('h1',null,data.kind==='reels'?w.reels:w.discover)),
      model
        ?el(ReactFragment,null,
          el('section',{className:'showcase-feed'},el('h2',null,w.feed),...data.items.filter(p=>!p.isReel).map(card)),
          el('section',{className:'showcase-reels'},el('h2',null,w.reels),...data.items.filter(p=>p.isReel).map(card)))
        :el('section',{className:data.kind==='reels'||data.kind==='reel'?'showcase-reels':'showcase-feed'},...data.items.map(card)),
      !data.items.length&&el('p',null,w.empty),
      data.nextCursor&&el('button',{type:'button',onClick:()=>actions?.more()},w.more)));
}
import { Fragment as ReactFragment } from 'react';
