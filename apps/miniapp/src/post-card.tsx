import { PostCardFrame, PostCommentPrompt, postMediaClassName } from "../../../packages/contracts/src/post-card-frame.js";
import React, { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BlurHashImage } from "./blurhash-image";
import { Heart, MessageCircle, Send, MoreHorizontal, EyeOff, UserRoundX, Flag, Share2, Link2, Trash2 } from "lucide-react";
import { AvatarImage, GPointDrawer, GPointMenu, useGPointToast } from "./ui";
import { tr, getLanguage } from "./i18n";
import { addPostComment, deletePostComment, postComments, reportContent, likePost, unlikePost, follow, setPreference, mediaUrl, engagement, ownerPostRemovalAccess, ownerRemovePost } from "./api/client";

export function postLink(id: string) { return `https://t.me/gpointappbot?startapp=post_${encodeURIComponent(id)}`; }
async function copyLink(id: string) { await navigator.clipboard.writeText(postLink(id)); }

function FeedReelVideo({ src, poster }: { src: string; poster?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const play = () => {
      if (!video.getAttribute('src')) video.src = src;
      video.muted = true;
      void video.play().catch(() => undefined);
    };
    if (!('IntersectionObserver' in window)) {
      play();
      return () => { video.pause(); video.removeAttribute('src'); video.load(); };
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.65) play();
      else video.pause();
    }, { threshold: [0, 0.65] });
    observer.observe(video);
    return () => { observer.disconnect(); video.pause(); video.removeAttribute('src'); video.load(); };
  }, [src]);
  return <video ref={ref} muted playsInline controls preload="none" poster={poster}/>;
}

export function PostComments({ id, onCount }: { id: string; onCount: (delta: number) => void }) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [text, setText] = useState("");
  const comments = useInfiniteQuery({ queryKey:["post-comments",id], initialPageParam:undefined as string|undefined,
    queryFn:({pageParam}) => postComments(id,pageParam), getNextPageParam:page => page.nextCursor ?? undefined });
  const refresh = () => { void qc.invalidateQueries({predicate:q => ["feed","reels","posts","creator","linked-post"].includes(String(q.queryKey[0]))}); return qc.invalidateQueries({queryKey:["post-comments",id]}); };
  const create = useMutation({mutationFn:() => addPostComment(id,text),onSuccess:() => { setText(""); onCount(1); void refresh(); },onError:() => toast.error(tr("Something went wrong"))});
  const remove = useMutation({mutationFn:(commentId:string) => deletePostComment(id,commentId),onSuccess:() => {onCount(-1); void refresh();},onError:() => toast.error(tr("Something went wrong"))});
  const report = useMutation({mutationFn:(commentId:string) => reportContent(id,"OTHER",commentId),onSuccess:() => toast.success(tr("Report submitted")),onError:() => toast.error(tr("Something went wrong"))});
  const rows = comments.data?.pages.flatMap(p => p.items);
  return <div className="post-comments">
    <div className="post-comments-list" aria-live="polite">
      {comments.isLoading && <p role="status">{tr("Loading…")}</p>}
      {comments.isError && <button onClick={() => void comments.refetch()}>{tr("Retry")}</button>}
      {comments.isSuccess && rows?.length === 0 && <p className="post-comments-empty">{tr("No comments yet")}</p>}
      {rows?.map(c => <div className="post-comment" key={c.id}>
        <AvatarImage src={c.avatarUrl ? mediaUrl(c.avatarUrl) : null} name={c.name} imageClassName="avatar tiny" fallbackClassName="avatar tiny" fallbackLength={2}/>
        <div><strong>{c.name}</strong> <time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString(getLanguage())}</time><p>{c.text}</p>
          <div className="post-comment-actions">
            {c.canDelete && <button type="button" onClick={() => remove.mutate(c.id)}>{tr("Delete comment")}</button>}
            <button type="button" onClick={() => report.mutate(c.id)}>{tr("Report comment")}</button>
          </div>
        </div>
      </div>)}
      {comments.hasNextPage && <button onClick={() => void comments.fetchNextPage()}>{tr("Load more")}</button>}
    </div>
    <form className="post-comments-composer" onSubmit={e => {e.preventDefault(); if(text.trim() && !create.isPending) create.mutate();}}>
      <input aria-label={tr("Add a comment")} placeholder={tr("Add a comment")} maxLength={1000} value={text} onChange={e => setText(e.target.value)}/>
      <button className="post-comment-send" aria-label={tr("Send")} disabled={!text.trim() || create.isPending} type="submit"><Send size={20} aria-hidden="true"/></button>
    </form>
  </div>;
}

export function PostCard({ post, open, discuss, prioritizeMedia = false, mode }: {post:any;open?:(creator:any)=>void;discuss?:(creator:any,postId:string)=>void;prioritizeMedia?:boolean;mode?:"for-you"|"following"}) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [liked,setLiked] = useState(!!post.likedByMe);
  const [likes,setLikes] = useState(post.likesCount ?? 0);
  const [count,setCount] = useState(post.commentsCount ?? 0);
  const [following,setFollowing] = useState(!!post.following);
  const [reportOpen,setReportOpen] = useState(false);
  const [removeOpen,setRemoveOpen] = useState(false);
  const [removed,setRemoved] = useState(false);
  const removalAccess = useQuery({queryKey:["owner-post-removal-access"], queryFn:ownerPostRemovalAccess, staleTime:60_000, retry:false});
  const removePost = useMutation({mutationFn:() => ownerRemovePost(post.id),
    onSuccess:() => {
      setRemoveOpen(false); setRemoved(true); toast.success(tr("Post deleted"));
      void qc.invalidateQueries({predicate:q => ["feed","reels","posts","creator","linked-post","explore"].includes(String(q.queryKey[0]))});
    },
    onError:() => toast.error(tr("Something went wrong"))
  });
  useEffect(() => { setRemoved(false); setRemoveOpen(false); }, [post.id]);
  useEffect(() => {setLiked(!!post.likedByMe);setLikes(post.likesCount ?? 0);setCount(post.commentsCount ?? 0);setFollowing(!!post.following);}, [post.id,post.likedByMe,post.likesCount,post.commentsCount,post.following]);
  useEffect(() => { if (mode) void engagement(post.isReel ? "REEL_IMPRESSION" : "POST_IMPRESSION",post.isReel ? "REEL" : "POST",post.id, mode === "for-you" ? "FOR_YOU" : "FOLLOWING").catch(() => undefined); }, [post.id, post.isReel, mode]);
  const like = useMutation({mutationFn:(next:boolean) => next ? likePost(post.id) : unlikePost(post.id),
    onMutate:async next => { const previous={liked,likes}; setLiked(next); setLikes(Math.max(0,likes+(next?1:-1))); return previous; },
    onError:(_e,_v,previous) => {if(previous){setLiked(previous.liked);setLikes(previous.likes);} toast.error(tr("Something went wrong"));},
    onSuccess:r => {setLiked(r.likedByMe);setLikes(r.likesCount);void qc.invalidateQueries({predicate:q => ["feed","reels","posts","creator","linked-post"].includes(String(q.queryKey[0]))});} });
  const followAction = useMutation({mutationFn:() => follow(post.creator.id,!following),onSuccess:r => {setFollowing(r.following);void qc.invalidateQueries({queryKey:["feed"]});},onError:() => toast.error(tr("Something went wrong"))});
  const preference = useMutation({mutationFn:(creator:boolean) => setPreference(creator ? "DO_NOT_RECOMMEND_CREATOR" : "NOT_INTERESTED",creator ? "CREATOR" : post.isReel ? "REEL" : "POST",creator ? post.creator.id : post.id),
    onSuccess:() => {toast.success(tr("Preferences saved")); void qc.invalidateQueries({queryKey:["feed"]});},onError:() => toast.error(tr("Something went wrong"))});
  const report = useMutation({mutationFn:(reason:string) => reportContent(post.id,reason),onSuccess:() => {setReportOpen(false); toast.success(tr("Report submitted"));},onError:() => toast.error(tr("Something went wrong"))});
  const copy = () => { void copyLink(post.id).then(() => toast.success(tr("Link copied"))).catch(() => toast.error(tr("Could not copy link"))); };
  const share = () => {
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink && tg?.initData) {
      tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(postLink(post.id))}`);
    } else if (navigator.share) {
      void navigator.share({url:postLink(post.id)}).catch((error:Error) => { if(error.name !== "AbortError") copy(); });
    } else copy();
  };
  if (removed) return null;
  return <PostCardFrame label={`Post by ${post.creator?.displayName ?? "Creator"}`} header={<>
      <button type="button" className="post-creator" onClick={() => open?.(post.creator)} disabled={!open}>
        <AvatarImage src={post.creator?.avatarUrl} name={post.creator?.displayName ?? "Creator"} imageClassName="avatar tiny" fallbackClassName="avatar tiny" fallbackLength={2}/>
        <strong>{post.creator?.displayName}</strong>
      </button>
      {open && <button type="button" className="post-follow" disabled={followAction.isPending} onClick={() => followAction.mutate()}>{tr(following ? "Following" : "Follow")}</button>}
      <GPointMenu trigger={<button type="button" className="post-icon" aria-label={tr("Post actions")}><MoreHorizontal size={24}/></button>}
        items={[...(discuss ? [{label:tr("Discuss with model"),icon:<MessageCircle size={19}/>,onSelect:() => discuss(post.creator,post.id)}] : []),{label:"Not interested",icon:<EyeOff size={19}/>,onSelect:() => preference.mutate(false)},{label:"Hide creator",icon:<UserRoundX size={19}/>,onSelect:() => preference.mutate(true)},{label:"Report",icon:<Flag size={19}/>,onSelect:() => setReportOpen(true)},
          ...(removalAccess.data?.allowed ? [{label:"Delete post",icon:<Trash2 size={19}/>,destructive:true,onSelect:() => setRemoveOpen(true)}] : [])]}/>
    </>} media={<div className={postMediaClassName(post.media?.length ?? 0)}>
    {post.media?.map((m:any) => <div className="post-media" key={m.id}>{m.kind === "VIDEO"
      ? post.isReel && mode
        ? <FeedReelVideo src={mediaUrl(m.readUrl)} poster={m.posterUrl ? mediaUrl(m.posterUrl) : undefined}/>
        : <video controls playsInline preload="none" src={mediaUrl(m.readUrl)} poster={m.posterUrl ? mediaUrl(m.posterUrl) : undefined}/>
      : <BlurHashImage hash={m.blurHash} alt={`${post.creator?.displayName ?? "Creator"} post`} width={m.width} height={m.height} prioritize={prioritizeMedia} src={mediaUrl(m.readUrl)}/>}</div>)}
    </div>} actions={<>
      <button type="button" className={liked ? "is-liked" : ""} aria-label={tr(liked ? "Unlike" : "Like")} aria-pressed={liked} disabled={like.isPending} onClick={() => like.mutate(!liked)}><Heart size={24} fill={liked ? "currentColor" : "none"}/><span>{likes}</span></button>
      <GPointDrawer title="Comments" className="post-comments-sheet" trigger={<button type="button" aria-label={tr("Comments")}><MessageCircle size={24}/><span>{count}</span></button>}>
        <PostComments id={post.id} onCount={delta => setCount((n: number) => Math.max(0,n+delta))}/>
      </GPointDrawer>
      <GPointMenu trigger={<button type="button" aria-label={tr("Share")}><Send size={24}/></button>}
        items={[{label:"Share",icon:<Share2 size={19}/>,onSelect:share},{label:"Copy link",icon:<Link2 size={19}/>,onSelect:copy}]}/>
    </>} caption={<p className="post-caption" onClick={() => open?.(post.creator)}><strong>{post.creator?.displayName}</strong> {post.caption}</p>} footer={<><GPointDrawer title="Comments" className="post-comments-sheet" trigger={<PostCommentPrompt label={tr("Add a comment")}/>}>
      <PostComments id={post.id} onCount={delta => setCount((n: number) => Math.max(0,n+delta))}/>
    </GPointDrawer>
    <GPointDrawer title="Delete post?" open={removeOpen} onOpenChange={setRemoveOpen}>
      <p>{tr("This removes the post from GPoint and the website. The original Telegram post will stay unchanged.")}</p>
      <div className="gpoint-dialog-actions">
        <button type="button" className="gpoint-dialog-button" onClick={() => setRemoveOpen(false)}>{tr("Cancel")}</button>
        <button type="button" className="gpoint-dialog-button danger-confirm" disabled={removePost.isPending} onClick={() => removePost.mutate()}>{tr("Delete post")}</button>
      </div>
    </GPointDrawer>
    <GPointDrawer title="Report post" className="post-report-sheet" open={reportOpen} onOpenChange={setReportOpen}>
      <div className="post-report-reasons">{(["SPAM","SAFETY","PRIVACY","OTHER"] as const).map(reason => <button type="button" key={reason} disabled={report.isPending} onClick={() => report.mutate(reason)}>{tr(({SPAM:"Spam",SAFETY:"Safety concern",PRIVACY:"Privacy concern",OTHER:"Other"} as const)[reason])}</button>)}</div>
    </GPointDrawer>
  </>} />;
}
