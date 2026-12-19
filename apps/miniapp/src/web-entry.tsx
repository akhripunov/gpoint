import { CommentRow } from '../../../packages/contracts/src/comment-row.js';
import React, { useEffect, useState } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { ShowcasePage, type ShowcaseData, type ShowcasePost } from '../../../packages/contracts/src/showcase.js';
import { startWebAnalytics } from './web-analytics.js';
import { BaseDialog } from './ui';
import './style.css';
import './ui/tokens.css';
import './web-showcase.css';

const initial=JSON.parse(document.getElementById('showcase-data')!.textContent!) as ShowcaseData;
const key='gpoint.web.session';
let token=sessionStorage.getItem(key);
async function api<T>(url:string, init:RequestInit={}):Promise<T> {
  const r=await fetch('/api'+url,{...init,headers:{...(init.body?{'content-type':'application/json'}:{}),'x-gpoint-web':'1',...(token?{authorization:'Bearer '+token}:{}),...init.headers}});
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
function WebApp() {
  const [data,setData]=useState(initial);
  const [analytics,setAnalytics]=useState<ReturnType<typeof startWebAnalytics>|null>(null);
  useEffect(()=>{setAnalytics(startWebAnalytics(initial.analyticsContainerId,initial.kind,location.search));},[]);
  const [dialog,setDialog]=useState<'login'|'comments'|'age'|null>(null);
  const [pending,setPending]=useState<{p:ShowcasePost;action:'like'|'comment'|'report'|'follow'}|null>(null);
  const [comments,setComments]=useState<Array<{id:string;name:string;text:string;createdAt:string;avatarUrl?:string|null;canDelete?:boolean}>>([]);
  const [text,setText]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [cursor,setCursor]=useState<string|null>(null);
  useEffect(()=>{
    const videos=Array.from(document.querySelectorAll<HTMLVideoElement>('.showcase-reels video'));
    if(!('IntersectionObserver' in window))return;
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const video=entry.target as HTMLVideoElement;
        if(entry.isIntersecting && entry.intersectionRatio>=0.65){
          for(const other of videos)if(other!==video)other.pause();
          if(!video.src && video.dataset.src) video.src=video.dataset.src;
          video.muted=true;void video.play().catch(()=>undefined);
        } else video.pause();
      }
    },{threshold:[0,0.65]});
    videos.forEach(v=>observer.observe(v));
    return ()=>{observer.disconnect();videos.forEach(v=>v.pause());};
  },[data.items.length,data.kind]);
  const refresh=async()=> {
    const fresh=await api<ShowcaseData>('/showcase/data?'+new URLSearchParams({kind:data.kind, ...(data.id?{id:data.id}:{}),lang:data.lang,...(data.profileTab?{tab:data.profileTab}:{})}));
    setData(fresh);
  };
  useEffect(()=>{ if(token) void refresh().catch(()=>{token=null;sessionStorage.removeItem(key);}); },[]);
  async function perform(p:ShowcasePost,action:'like'|'comment'|'report'|'follow') {
    if (!token) {setPending({p,action});setDialog('login');return;}
    try {
      const age=await api<{required:boolean}>('/app-age/state');
      if(age.required){setPending({p,action});setDialog('age');return;}
      if(action==='report') {
        await api('/feed/'+p.id+'/report',{method:'POST',body:JSON.stringify({reason:'OTHER'})});
        setDialog(null);setError('Report submitted');
      } else if(action==='follow') {
        const r=await api<{following:boolean}>('/creators/'+encodeURIComponent(p.creator.id)+'/follow',{method:p.creator.following?'DELETE':'POST'});
        setData(d=>({...d,items:d.items.map(x=>x.creator.id===p.creator.id?{...x,creator:{...x.creator,...r}}:x)}));setDialog(null);
      } else if(action==='like') {
        const r=await api<{likedByMe:boolean;likesCount:number}>('/feed/'+p.id+'/like',{method:p.likedByMe?'DELETE':'POST'});
        setData(d=>({...d,items:d.items.map(x=>x.id===p.id?{...x,...r}:x)}));setDialog(null);
      } else {
        const r=await api<{items:typeof comments;nextCursor:string|null}>('/showcase/comments/'+p.id);
        setComments(r.items);setCursor(r.nextCursor);setPending({p,action});setDialog('comments');
      }
    } catch {setError('Something went wrong');}
  }
  useEffect(()=>{
    if(dialog!=='login'||!data.loginEnabled)return;
    const host=document.getElementById('telegram-login');
    if(!host)return;
    const bot=import.meta.env.VITE_TELEGRAM_BOT_NAME || 'gpointappbot';
    (window as any).onGPointTelegramAuth=async (user:unknown)=>{
      try {
        const r=await api<{accessToken:string}>('/auth/telegram-web',{method:'POST',body:JSON.stringify(user)});
        token=r.accessToken;sessionStorage.setItem(key,token);setDialog(null);
        await refresh(); if(pending) {
          const fresh=await api<ShowcaseData>('/showcase/data?'+new URLSearchParams({kind:pending.p.isReel?'reel':'post',id:pending.p.id,lang:data.lang,...(data.profileTab?{tab:data.profileTab}:{})}));
          await perform(fresh.items[0],pending.action);
        }
      } catch {setError('Login failed');}
    };
    const script=document.createElement('script');script.src='https://telegram.org/js/telegram-widget.js?22';
    script.async=true;script.setAttribute('data-telegram-login',bot);script.setAttribute('data-onauth','onGPointTelegramAuth(user)');script.setAttribute('data-size','large');host.replaceChildren(script);
    return ()=>{host.replaceChildren();delete (window as any).onGPointTelegramAuth;};
  },[dialog,pending,data.loginEnabled]);
  async function send() {
    if(!pending||!text.trim()||busy)return;
    if(!token){setDialog('login');return;}
    const age=await api<{required:boolean}>('/app-age/state').catch(()=>null);
    if(!age){setError('Access unavailable');return;}
    if(age.required){setDialog('age');return;}
    setBusy(true);
    try {
      await api('/feed/'+pending.p.id+'/comments',{method:'POST',body:JSON.stringify({text})});
      setText('');await perform(pending.p,'comment');await refresh();
    } catch {setError('Could not send');} finally {setBusy(false);}
  }
  async function more() {
    if(!data.nextCursor||busy)return;
    setBusy(true);
    try {
      const next=await api<ShowcaseData>('/showcase/data?'+new URLSearchParams({kind:data.kind,...(data.id?{id:data.id}:{}),lang:data.lang,cursor:data.nextCursor,...(data.profileTab?{tab:data.profileTab}:{})}));
      setData(d=>({...d,items:[...d.items,...next.items],nextCursor:next.nextCursor}));
    } catch {setError('Could not load more');} finally {setBusy(false);}
  }
  return <><ShowcasePage data={data} actions={{like:p=>void perform(p,'like'),comment:p=>void perform(p,'comment'),more:()=>void more(),follow:p=>void perform(p,'follow'),
      share:p=>{const url=location.origin+'/'+(p.isReel?'reel':'post')+'/'+encodeURIComponent(p.id);void (navigator.share?navigator.share({url}):navigator.clipboard.writeText(url)).catch(()=>setError('Could not share'));},
      message:()=>analytics?.emit('telegram_message_click'),
      report:p=>void perform(p,'report')}}/>
    {data.analyticsContainerId&&<details className="showcase-privacy"><summary>{'Analytics preferences'}</summary><button onClick={()=>analytics?.consent(true)}>{'Allow analytics'}</button> <button onClick={()=>analytics?.consent(false)}>{'Decline analytics'}</button></details>}
    <BaseDialog.Root open={!!dialog} onOpenChange={open=>{if(!open){setDialog(null);setError('');}}}>
      <BaseDialog.Portal><BaseDialog.Backdrop className="gpoint-dialog-backdrop"/><BaseDialog.Popup className="gpoint-dialog-popup showcase-dialog">
        <BaseDialog.Title className="gpoint-dialog-title">{dialog==='login'?'Telegram':dialog==='age'?('Confirm your age'):('Comments')}</BaseDialog.Title>
        {dialog==='login'&&(data.loginEnabled ? <div id="telegram-login"/> : <p role="status">{'Telegram sign-in is currently unavailable.'}</p>)}
        {dialog==='age'&&<button onClick={async()=>{try {const state=await api<{required:boolean}>('/app-age/self-attest',{method:'POST',body:JSON.stringify({confirmed18Plus:true})});if(state.required){setError('Access unavailable');return;}setDialog(null);if(pending)await perform(pending.p,pending.action);}catch{setError('Access unavailable');}}}>{'I am 18 or older'}</button>}
        {dialog==='comments'&&<><div className="post-comments">{comments.map(c=><CommentRow key={c.id} name={c.name} text={c.text} createdAt={c.createdAt} lang="en"
            avatar={c.avatarUrl?<img className="avatar tiny" src={c.avatarUrl} alt=""/>:<span className="avatar tiny">{c.name.slice(0,2)}</span>}
            actions={<>{c.canDelete&&<button onClick={async()=>{try{await api('/feed/'+pending!.p.id+'/comments/'+c.id,{method:'DELETE'});await perform(pending!.p,'comment');await refresh();}catch{setError('Could not delete comment');}}}>{'Delete'}</button>}
            <button onClick={async()=>{try{await api('/feed/'+pending!.p.id+'/comments/'+c.id+'/report',{method:'POST',body:JSON.stringify({reason:'OTHER'})});setError('Report submitted');}catch{setError('Could not report');}}}>{'Report'}</button></>}/>)}</div>
          {cursor&&<button onClick={async()=>{try {const r=await api<{items:typeof comments;nextCursor:string|null}>('/showcase/comments/'+pending!.p.id+'?cursor='+cursor);setComments(c=>[...c,...r.items]);setCursor(r.nextCursor);}catch{setError('Could not load comments');}}}>{'Load more'}</button>}
          {<form onSubmit={e=>{e.preventDefault();void send();}}><input value={text} maxLength={1000} onChange={e=>setText(e.target.value)} placeholder={'Add a comment'} required/><button disabled={busy||!text.trim()}>{'Send'}</button></form>}
          <small>{'Your comment will appear on the website and in the Mini App.'}</small></>}
        {error&&<p role="alert">{error}</p>}
        <BaseDialog.Close>{'Close'}</BaseDialog.Close>
      </BaseDialog.Popup></BaseDialog.Portal>
    </BaseDialog.Root>{error&&!dialog&&<p role="alert">{error}</p>}</>;
}
// Telegram's default Mini App URL may launch at the domain root.
if (new URLSearchParams(location.hash.slice(1)).has('tgWebAppData') || new URLSearchParams(location.search).has('tgWebAppData')) {
  const params=new URLSearchParams(location.search);
  const target=location.pathname.match(/^\/(model|post|reel)\/([a-zA-Z0-9_-]+)\/?$/);
  if(target) params.set('gpointLaunch', (target[1]==='model'?'model_':'post_')+target[2]);
  location.replace('/miniapp?'+params.toString()+location.hash);
} else hydrateRoot(document.getElementById('showcase')!,<WebApp/>);
