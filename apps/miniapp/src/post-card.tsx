import React, { useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { BlurHashImage } from "./blurhash-image";
import { Heart, MessageCircle, Send, MoreHorizontal } from "lucide-react";
import { AvatarImage, GPointDrawer, GPointMenu, useGPointToast } from "./ui";
import { tr, getLanguage } from "./i18n";
import { addPostComment, deletePostComment, postComments, reportContent, likePost, unlikePost, follow, setPreference, mediaUrl, engagement } from "./api/client";

export function postLink(id: string) { return `https://t.me/gpointappbot?startapp=post_${encodeURIComponent(id)}`; }
async function copyLink(id: string) {
  await navigator.clipboard.writeText(postLink(id));
}
function Comments({ id, onCount }: { id: string; onCount: (delta: number) => void }) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [text, setText] = useState("");
  const comments = useInfiniteQuery({ queryKey:["post-comments",id], initialPageParam:undefined as string|undefined,
    queryFn:({pageParam}) => postComments(id,pageParam), getNextPageParam:page => page.nextCursor ?? undefined });
  const refresh = () => { void qc.invalidateQueries({predicate:q => ["feed","posts","creator","linked-post"].includes(String(q.queryKey[0]))}); return qc.invalidateQueries({queryKey:["post-comments",id]}); };
  const create = useMutation({mutationFn:() => addPostComment(id,text),onSuccess:() => { setText(""); onCount(1); void refresh(); },onError:() => toast.error(tr("Something went wrong"))});
  const remove = useMutation({mutationFn:(commentId:string) => deletePostComment(id,commentId),onSuccess:() => {onCount(-1); void refresh();},onError:() => toast.error(tr("Something went wrong"))});
  const report = useMutation({mutationFn:(commentId:string) => reportContent(id,"OTHER",commentId),onSuccess:() => toast.success(tr("Report submitted")),onError:() => toast.error(tr("Something went wrong"))});
  return <div className="post-comments">
    {comments.isLoading && <p role="status">{tr("Loading…")}</p>}
    {comments.isError && <button onClick={() => void comments.refetch()}>{tr("Retry")}</button>}
    {comments.data?.pages.flatMap(p => p.items).map(c => <div className="post-comment" key={c.id}>
      <AvatarImage src={c.avatarUrl ? mediaUrl(c.avatarUrl) : null} name={c.name} imageClassName="avatar tiny" fallbackClassName="avatar tiny" fallbackLength={2}/>
      <div><strong>{c.name}</strong> <time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString(getLanguage())}</time><p>{c.text}</p></div>
      <div className="post-comment-actions">
        {c.canDelete && <button type="button" onClick={() => remove.mutate(c.id)}>{tr("Delete comment")}</button>}
        <button type="button" onClick={() => report.mutate(c.id)}>{tr("Report comment")}</button>
      </div>
    </div>)}
    {comments.hasNextPage && <button onClick={() => void comments.fetchNextPage()}>{tr("Load more")}</button>}
    <form onSubmit={e => {e.preventDefault(); if(text.trim() && !create.isPending) create.mutate();}}>
      <input aria-label={tr("Add a comment")} placeholder={tr("Add a comment")} maxLength={1000} value={text} onChange={e => setText(e.target.value)}/>
      <button disabled={!text.trim() || create.isPending} type="submit">{tr("Send")}</button>
    </form>
  </div>;
}

export function PostCard({ post, open, prioritizeMedia = false, mode }: {post:any;open?:(creator:any)=>void;prioritizeMedia?:boolean;mode?:"for-you"|"following"}) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [liked,setLiked] = useState(!!post.likedByMe);
  const [likes,setLikes] = useState(post.likesCount ?? 0);
  const [count,setCount] = useState(post.commentsCount ?? 0);
  const [following,setFollowing] = useState(!!post.following);
  useEffect(() => {setLiked(!!post.likedByMe);setLikes(post.likesCount ?? 0);setCount(post.commentsCount ?? 0);setFollowing(!!post.following);}, [post.id,post.likedByMe,post.likesCount,post.commentsCount,post.following]);
  useEffect(() => { if (mode) void engagement("POST_IMPRESSION","POST",post.id, mode === "for-you" ? "FOR_YOU" : "FOLLOWING").catch(() => undefined); }, [post.id, mode]);
  const like = useMutation({mutationFn:(next:boolean) => next ? likePost(post.id) : unlikePost(post.id),
    onMutate:async next => { const previous={liked,likes}; setLiked(next); setLikes(Math.max(0,likes+(next?1:-1))); return previous; },
    onError:(_e,_v,previous) => {if(previous){setLiked(previous.liked);setLikes(previous.likes);} toast.error(tr("Something went wrong"));},
    onSuccess:r => {setLiked(r.likedByMe);setLikes(r.likesCount);void qc.invalidateQueries({predicate:q => ["feed","posts","creator","linked-post"].includes(String(q.queryKey[0]))});} });
  const followAction = useMutation({mutationFn:() => follow(post.creator.id,!following),onSuccess:r => {setFollowing(r.following);void qc.invalidateQueries({queryKey:["feed"]});},onError:() => toast.error(tr("Something went wrong"))});
  const preference = useMutation({mutationFn:(creator:boolean) => setPreference(creator ? "DO_NOT_RECOMMEND_CREATOR" : "NOT_INTERESTED",creator ? "CREATOR" : "POST",creator ? post.creator.id : post.id),
    onSuccess:() => {toast.success(tr("Preferences saved")); void qc.invalidateQueries({queryKey:["feed"]});},onError:() => toast.error(tr("Something went wrong"))});
  const report = useMutation({mutationFn:(reason:string) => reportContent(post.id,reason),onSuccess:() => toast.success(tr("Report submitted")),onError:() => toast.error(tr("Something went wrong"))});
  const copy = () => { void copyLink(post.id).then(() => toast.success(tr("Link copied"))).catch(() => toast.error(tr("Could not copy link"))); };
  return <article className="post-card post-card-v2" aria-label={`Post by ${post.creator?.displayName ?? "Creator"}`}>
    <header className="post-header">
      <button type="button" className="post-creator" onClick={() => open?.(post.creator)} disabled={!open}>
        <AvatarImage src={post.creator?.avatarUrl} name={post.creator?.displayName ?? "Creator"} imageClassName="avatar tiny" fallbackClassName="avatar tiny" fallbackLength={2}/>
        <strong>{post.creator?.displayName}</strong>
      </button>
      {open && <button type="button" className="post-follow" disabled={followAction.isPending} onClick={() => followAction.mutate()}>{tr(following ? "Following" : "Follow")}</button>}
      <GPointMenu trigger={<button type="button" className="post-icon" aria-label={tr("Post actions")}><MoreHorizontal size={24}/></button>}
        items={[{label:"Copy link",onSelect:copy},{label:"Not interested",onSelect:() => preference.mutate(false)},{label:"Don't recommend this creator",onSelect:() => preference.mutate(true)},...(["SPAM","SAFETY","PRIVACY","OTHER"] as const).map(reason => ({label:`${tr("Report post")} · ${tr(reason)}`,onSelect:() => report.mutate(reason),destructive:true}))]}/>
    </header>
    {post.media?.map((m:any) => <div className="post-media" key={m.id}>{m.kind === "VIDEO"
      ? <video controls playsInline preload="metadata" src={mediaUrl(m.readUrl)}/>
      : <BlurHashImage hash={m.blurHash} alt={`${post.creator?.displayName ?? "Creator"} post`} width={m.width} height={m.height} prioritize={prioritizeMedia} src={mediaUrl(m.readUrl)}/>}</div>)}
    <div className="post-actions">
      <button type="button" className={liked ? "is-liked" : ""} aria-label={tr(liked ? "Unlike" : "Like")} aria-pressed={liked} disabled={like.isPending} onClick={() => like.mutate(!liked)}><Heart size={24} fill={liked ? "currentColor" : "none"}/><span>{likes}</span></button>
      <GPointDrawer title="Comments" trigger={<button type="button" aria-label={tr("Comments")}><MessageCircle size={24}/><span>{count}</span></button>}>
        <Comments id={post.id} onCount={delta => setCount((n: number) => Math.max(0,n+delta))}/>
      </GPointDrawer>
      <GPointMenu trigger={<button type="button" aria-label={tr("Share")}><Send size={24}/></button>}
        items={[{label:"Share via Telegram",onSelect:() => {const url=`https://t.me/share/url?url=${encodeURIComponent(postLink(post.id))}`; const tg=(window as any).Telegram?.WebApp; if(tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url,"_blank","noopener,noreferrer");}},
          {label:"System share",disabled:!navigator.share,onSelect:() => {void navigator.share({url:postLink(post.id)}).catch(() => undefined);}},{label:"Copy link",onSelect:copy}]}/>
    </div>
    <p className="post-caption" onClick={() => open?.(post.creator)}><strong>{post.creator?.displayName}</strong> {post.caption}</p>
    <GPointDrawer title="Comments" trigger={<button type="button" className="post-add-comment">{tr("Add a comment")}</button>}>
      <Comments id={post.id} onCount={delta => setCount((n: number) => Math.max(0,n+delta))}/>
    </GPointDrawer>
  </article>;
}
