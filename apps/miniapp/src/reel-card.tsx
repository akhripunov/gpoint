import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Flag, Heart, Link2, MessageCircle, MoreHorizontal, Send, UserRoundX } from "lucide-react";
import { ReelFrame } from "../../../packages/contracts/src/reel-frame.js";
import { ReelVideo } from "../../../packages/contracts/src/reel-video.js";
import type { ReelDTO } from "../../../packages/contracts/src/index.js";
import { engagement, likePost, mediaUrl, removePreference, reportContent, setPreference, unlikePost } from "./api/client";
import { AvatarImage, GPointDrawer, GPointMenu, useGPointToast } from "./ui";
import { PostComments, postLink } from "./post-card";
import { tr } from "./i18n";

export function ReelCard({ reel: r, open, vip }: { reel: ReelDTO; open: (slug: string) => void; vip?: React.ReactNode }) {
  const qc = useQueryClient();
  const toast = useGPointToast();
  const [liked, setLiked] = useState(!!r.likedByMe);
  const [likes, setLikes] = useState<number>(r.likesCount ?? 0);
  const [comments, setComments] = useState<number>(r.commentsCount ?? 0);
  const [reportOpen, setReportOpen] = useState(false);
  const [savedPreference, setSavedPreference] = useState<boolean | null>(null);
  useEffect(() => {
    setLiked(!!r.likedByMe);
    setLikes(r.likesCount ?? 0);
    setComments(r.commentsCount ?? 0);
  }, [r.id, r.likedByMe, r.likesCount, r.commentsCount]);
  const refresh = () => qc.invalidateQueries({ predicate: q => ["feed", "reels", "posts", "creator", "linked-post"].includes(String(q.queryKey[0])) });
  const like = useMutation({
    mutationFn: (next: boolean) => next ? likePost(r.id) : unlikePost(r.id),
    onMutate: next => {
      const previous = { liked, likes };
      setLiked(next);
      setLikes(n => Math.max(0, n + (next ? 1 : -1)));
      return previous;
    },
    onError: (_error, _next, previous) => {
      if (previous) { setLiked(previous.liked); setLikes(previous.likes); }
      toast.error(tr("Something went wrong"));
    },
    onSuccess: result => { setLiked(result.likedByMe); setLikes(result.likesCount); void refresh(); },
  });
  const preference = useMutation({
    mutationFn: (creator: boolean) => setPreference(creator ? "DO_NOT_RECOMMEND_CREATOR" : "NOT_INTERESTED", creator ? "CREATOR" : "REEL", creator ? r.creator.id : r.id),
    onSuccess: (_result, creator) => { setSavedPreference(creator); void qc.invalidateQueries({ queryKey: ["preferences"] }); },
    onError: () => toast.error(tr("Something went wrong")),
  });
  const undoPreference = useMutation({
    mutationFn: (creator: boolean) => removePreference(creator ? "DO_NOT_RECOMMEND_CREATOR" : "NOT_INTERESTED", creator ? "CREATOR" : "REEL", creator ? r.creator.id : r.id),
    onSuccess: () => { setSavedPreference(null); void qc.invalidateQueries({ queryKey: ["preferences"] }); void refresh(); },
    onError: () => toast.error(tr("Something went wrong")),
  });
  const report = useMutation({
    mutationFn: (reason: string) => reportContent(r.id, reason),
    onSuccess: () => { setReportOpen(false); toast.success(tr("Report submitted")); },
    onError: () => toast.error(tr("Something went wrong")),
  });
  const copy = () => { void navigator.clipboard.writeText(postLink(r.id)).then(() => toast.success(tr("Link copied"))).catch(() => toast.error(tr("Could not copy link"))); };
  const share = () => {
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink && tg?.initData) tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(postLink(r.id))}`);
    else if (navigator.share) void navigator.share({ url: postLink(r.id) }).catch((e: Error) => { if (e.name !== "AbortError") copy(); });
    else copy();
  };
  const media = r.media?.find(m => m.kind === "VIDEO");
  return <div className="reel-observer">
    <ReelFrame media={media ? <ReelVideo src={mediaUrl(media.readUrl)} poster={media.posterUrl ? mediaUrl(media.posterUrl) : undefined}
      labels={{ play: tr("Play reel"), pause: tr("Pause reel"), mute: tr("Mute"), unmute: tr("Unmute") }}
      onVisible={() => { void engagement("REEL_IMPRESSION", "REEL", r.id, "REELS").catch(() => undefined); }}
      onPlay={() => { void engagement("REEL_START", "REEL", r.id, "REELS").catch(() => undefined); }}
      onComplete={() => { void engagement("REEL_COMPLETE", "REEL", r.id, "REELS").catch(() => undefined); }} /> :
      <span className="reel-player-error" role="status">{tr("Video unavailable")}</span>}
      overlay={<>
        <button type="button" onClick={() => open(r.creator.slug)}>
          <AvatarImage src={r.creator.avatarUrl} name={r.creator.displayName} imageClassName="avatar tiny" fallbackClassName="avatar tiny" fallbackLength={2}/>
          <strong>{r.creator.displayName}</strong>
        </button>
        {r.caption && <p>{r.caption}</p>}
        {vip}
        {savedPreference !== null && <small role="status">{tr(savedPreference ? "We won't recommend this creator" : "We'll show less like this")} <button type="button" disabled={undoPreference.isPending} onClick={() => undoPreference.mutate(savedPreference)}>{tr("Undo")}</button></small>}
      </>}
      actions={<>
        <button type="button" className={liked ? "is-liked" : ""} aria-label={tr(liked ? "Unlike" : "Like")} aria-pressed={liked} disabled={like.isPending} onClick={() => like.mutate(!liked)}><Heart size={25} fill={liked ? "currentColor" : "none"}/><span>{likes}</span></button>
        <GPointDrawer title="Comments" className="post-comments-sheet" trigger={<button type="button" aria-label={tr("Comments")}><MessageCircle size={25}/><span>{comments}</span></button>}>
          <PostComments id={r.id} onCount={delta => setComments(n => Math.max(0, n + delta))}/>
        </GPointDrawer>
        <button type="button" aria-label={tr("Share")} onClick={share}><Send size={25}/></button>
      </>}
      menu={<GPointMenu trigger={<button type="button" aria-label={tr("Reel actions")}><MoreHorizontal size={24}/></button>}
        items={[{label:"Copy link",icon:<Link2 size={19}/>,onSelect:copy},
          {label:"Not interested",icon:<EyeOff size={19}/>,onSelect:() => preference.mutate(false)},
          {label:"Hide creator",icon:<UserRoundX size={19}/>,onSelect:() => preference.mutate(true)},
          {label:"Report",icon:<Flag size={19}/>,onSelect:() => setReportOpen(true)}]}/>} />
    <GPointDrawer title="Report post" className="post-report-sheet" open={reportOpen} onOpenChange={setReportOpen}>
      <div className="post-report-reasons">{(["SPAM","SAFETY","PRIVACY","OTHER"] as const).map(reason =>
        <button type="button" key={reason} disabled={report.isPending} onClick={() => report.mutate(reason)}>{tr(({SPAM:"Spam",SAFETY:"Safety concern",PRIVACY:"Privacy concern",OTHER:"Other"} as const)[reason])}</button>)}</div>
    </GPointDrawer>
  </div>;
}
