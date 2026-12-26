import { shareReferral } from './user-referral-client';
import { ReferralLinkField } from './referral-link-field';
import { ChannelConnection } from "./channel-connection";
import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover } from "@base-ui/react/popover";
import { ChangeEvent, lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  adminCreators,
  adminModerateCreator,
  adminModeratePost,
  adminModerateVip,
  adminPosts,
  importPreflight,
  importIssues,
  retryImportIssue,
  importPreflightMedia,
  reviewImportPreflight,
  adminVip,
  apiBase,
  creatorAnalytics,
  creatorEarnings,
  creatorReferralSummary,
  creatorReferralHistory,
  type CreatorReferralSummary,
  requestCreatorPayout,
  giftTips,
  creatorDashboard,
  creatorImportedContent,
  creatorImportedContentHide,
  creatorImportedContentArchive,
  creatorMedia,
  creatorMediaFinalize,
  creatorMediaIntent,
  creatorMe,
  creatorOnboarding,
  creatorPostCreate,
  creatorPostUpdate,
  creatorPosts,
  creatorProfileUpdate,
  creatorPersonaGenome,
  creatorPersonas,
  creatorPersonaGenomeUpdate,
  myAiTestChatStatus,
  creatorReelCreate,
  creatorReels,
  creatorSubmit,
  creatorVip,
  creatorVipUpdate,
  disconnectTelegramChannel,
  getToken,
  mediaUrl,
  telegramChannel,
  updateTelegramChannel,
} from "./api/client";
import {
  Check,
  CheckCircle2,
  ArrowLeft,
  ChevronRight,
  BarChart3,
  Eye,
  FileText,
  Heart,
  Image as ImageIcon,
  Import,
  ExternalLink,
  MoreHorizontal,
  MessageCircle,
  Plus,
  Gift,
  Info,
  ReceiptText,
  Save,
  Share2,
  Star,
  Video,
  UserRound,
  Users,
  WalletCards,
} from "lucide-react";
import { miniAppModelProfilePath } from "./model-routing.js";
import { creatorChannelAvatarSource } from "./avatar-display.js";
import { GiftGlyph } from "./gifts-ui";
import {
  AlertConfirmation,
  BaseDialog,
  AvatarImage,
  GPointToastProvider,
  GPointSwitch,
  SelectField,
  SectionEyebrow,
  StatusBadge as DesignStatusBadge,
  Tabs,
  GPointMenu,
  useGPointToast,
} from "./ui";
import { createErosCharacterFromGuidedPersonalization, guidedPersonalizationFromCard, GUIDED_PERSONALIZATION_INTERESTS, GUIDED_PERSONALITY_TRAITS, type ErosCharacterCard, type GuidedPersonalization } from "../../../packages/contracts/src/persona-genome.js";
const CreatorMessagesPanel = lazy(() => import("./creator-messages-ui.js").then((module) => ({ default: module.CreatorMessagesPanel })));
const MyAiTestChatUI = lazy(() => import("./my-ai-test-chat-ui.js").then((module) => ({ default: module.MyAiTestChatUI })));

function Preview({ asset, admin = false }: { asset: any; admin?: boolean }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    const headers: any = {};
    const token = getToken();
    if (token) headers.authorization = `Bearer ${token}`;
    fetch(mediaUrl(`/media/assets/${asset?.id}`), { headers })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => {
        if (active) setUrl(URL.createObjectURL(b));
      })
      .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [asset?.id]);
  if (!asset?.id || !url) return <span>{admin ? "Loading media…" : ""}</span>;
  return asset.kind === "VIDEO" ? (
    <video
      controls
      preload="metadata"
      src={url}
      data-media-id={asset.id}
      style={{ maxWidth: "100%" }}
    />
  ) : (
    <img
      alt="uploaded media"
      src={url}
      data-media-id={asset.id}
      style={{ maxWidth: "100%" }}
    />
  );
}
function Library({ onSelect, kind }: { onSelect: (a: any) => void; kind?: "IMAGE" | "VIDEO" }) {
  const q = useQuery({ queryKey: ["creator-media"], queryFn: creatorMedia });
  return (
    <div className="free-grid">
      {q.data?.items
        .filter((x: any) => x.status === "READY" && (!kind || x.kind === kind))
        .map((x: any) => (
          <button
            className="free-tile tile-2"
            key={x.id}
            onClick={() => onSelect(x)}
          >
            {x.kind} · {Math.round(x.fileSize / 1024)}{tr("KB")}
          </button>
        ))}
    </div>
  );
}
export function CreatorDashboard() {
  const q = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe });
  const [tab, setTab] = useState("Overview");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [bio, setBio] = useState("");
  const [caption, setCaption] = useState("");
  const [assets, setAssets] = useState<any[]>([]);
  const [cover, setCover] = useState<any>();
  const [reel, setReel] = useState<any>();
  const [reelCaption, setReelCaption] = useState("");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const posts = useQuery({
    queryKey: ["creator-posts"],
    queryFn: async () => {
      const r = await fetch(`${apiBase}/creator/me/posts`, {
        headers: { authorization: `Bearer ${getToken()}` },
      });
      return r.json();
    },
    enabled: !!q.data?.creator,
  });
  const rs = useQuery({
    queryKey: ["creator-reels"],
    queryFn: creatorReels,
    enabled: tab === "Reels",
  });
  const save = useMutation({
    mutationFn: () =>
      creatorOnboarding({ displayName: name, slug, bio, tags: [] }),
    onSuccess: () => q.refetch(),
  });
  const post = useMutation({
    mutationFn: () =>
      creatorPostCreate({
        type: "IMAGE",
        caption,
        mediaIds: assets.map((x) => x.id),
      }),
    onSuccess: () => {
      setCaption("");
      posts.refetch();
    },
  });
  const reelSave = useMutation({
    mutationFn: () =>
      creatorReelCreate({
        caption: reelCaption,
        mediaIds: reel ? [reel.id] : [],
      }),
    onSuccess: () => {
      setReel(undefined);
      rs.refetch();
    },
  });
  const submit = useMutation({
    mutationFn: creatorSubmit,
    onSuccess: () => q.refetch(),
  });
  const v = useQuery({
    queryKey: ["creator-vip"],
    queryFn: creatorVip,
    enabled: !!q.data?.creator,
  });
  const a = useQuery({
    queryKey: ["creator-analytics"],
    queryFn: creatorAnalytics,
    enabled: tab === "Analytics",
  });
  const vip = useMutation({
    mutationFn: () => creatorVipUpdate({ title, affiliateUrl: url }),
    onSuccess: () => v.refetch(),
  });
  if (q.isLoading) return <div className="empty">{tr("Loading…")}</div>;
  const c = q.data?.creator;
  if (!c)
    return (
      <section className="account">
        <h1>{tr("Become a Creator")}</h1>
        <input
          aria-label={tr("Display name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label={tr("Slug")}
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <textarea
          aria-label={tr("Bio")}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />
        <button
          className="primary"
          disabled={!name || !slug}
          onClick={() => save.mutate()}
        >{tr("Save Draft")}
        </button>
      </section>
    );
  const resubmitPost = (p: any) =>
    creatorPostUpdate(p.id, {
      caption: p.caption,
      status: "PENDING",
      mediaIds: p.media?.map((m: any) => m.mediaAssetId),
    }).then(() => posts.refetch());
  return (
    <section className="account">
      <p className="eyebrow">{tr("CREATOR PLATFORM")}</p>
      <h1>{tr("Creator Dashboard")}</h1>
      <div className="content-tabs">
        {["Overview", "Profile", "Content", "Reels", "VIP", "Analytics"].map(
          (x) => (
            <button
              className={tab === x ? "selected" : ""}
              onClick={() => setTab(x)}
              key={x}
            >
              {x}
            </button>
          ),
        )}
      </div>
      <span className="tag">{c.status}</span>
      {c.moderationReason && <p role="alert">{c.moderationReason}</p>}
      {tab === "Overview" && (
        <div className="empty">
          <h3>{c.status === "PENDING" ? "Under review" : "Workspace"}</h3>
          <button
            className="primary"
            disabled={c.status === "PENDING" || c.status === "APPROVED"}
            onClick={() => submit.mutate()}
          >
            {c.status === "REJECTED" ? "Resubmit" : "Submit for Moderation"}
          </button>
        </div>
      )}
      {tab === "Profile" && (
        <div className="empty">
          <input
            aria-label={tr("Display name")}
            value={name || c.displayName}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            aria-label={tr("Slug")}
            value={slug || c.slug}
            onChange={(e) => setSlug(e.target.value)}
          />
          <textarea
            aria-label={tr("Bio")}
            value={bio || c.bio}
            onChange={(e) => setBio(e.target.value)}
          />
          <p>{tr("Avatar")}</p>
          <MediaUpload
            kind="IMAGE"
            onReady={(x) =>
              creatorProfileUpdate({ avatarMediaId: x.id }).then(() =>
                q.refetch(),
              )
            }
          />
          <Library
            onSelect={(x) =>
              creatorProfileUpdate({ avatarMediaId: x.id }).then(() =>
                q.refetch(),
              )
            }
          />
          <p>{tr("Cover")}</p>
          <MediaUpload
            kind="IMAGE"
            onReady={(x) => {
              setCover(x);
              creatorProfileUpdate({ coverMediaId: x.id }).then(() =>
                q.refetch(),
              );
            }}
          />
          <Library
            onSelect={(x) => {
              setCover(x);
              creatorProfileUpdate({ coverMediaId: x.id }).then(() =>
                q.refetch(),
              );
            }}
          />
          <Preview asset={cover} />
          <button
            className="primary"
            onClick={() =>
              creatorProfileUpdate({
                displayName: name || c.displayName,
                slug: slug || c.slug,
                bio: bio || c.bio,
              }).then(() => q.refetch())
            }
          >{tr("Save Draft")}
          </button>
        </div>
      )}
      {tab === "Content" && (
        <div className="empty">
          <MediaUpload
            kind="IMAGE"
            onReady={(x) => setAssets((y) => [...y, x])}
          />
          <MediaUpload
            kind="VIDEO"
            onReady={(x) => setAssets((y) => [...y, x])}
          />
          <Library onSelect={(x) => setAssets((y) => [...y, x])} />
          {assets.map((x) => (
            <Preview key={x.id} asset={x} />
          ))}
          <textarea
            aria-label={tr("Post caption")}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          <button
            className="primary"
            disabled={!caption || !assets.length}
            onClick={() => post.mutate()}
          >{tr("Save Draft")}
          </button>
          {posts.data?.items?.map((p: any) => (
            <article key={p.id}>
              <p>
                {p.status} {p.moderationReason}
              </p>
              {p.status === "REJECTED" && (
                <button onClick={() => resubmitPost(p)}>{tr("Edit & Resubmit")}
                </button>
              )}
              {p.status === "DRAFT" && (
                <button
                  onClick={() =>
                    creatorPostUpdate(p.id, {
                      status: "PENDING",
                      caption: p.caption,
                      mediaIds: p.media?.map((m: any) => m.mediaAssetId),
                    }).then(() => posts.refetch())
                  }
                >{tr("Submit for Moderation")}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
      {tab === "Reels" && (
        <div className="empty">
          <h3>{tr("Reel editor")}</h3>
          <MediaUpload kind="IMAGE" onReady={setReel} />
          <MediaUpload kind="VIDEO" onReady={setReel} />
          <Library onSelect={setReel} />
          <Preview asset={reel} />
          <textarea
            aria-label={tr("Reel caption")}
            value={reelCaption}
            onChange={(e) => setReelCaption(e.target.value)}
          />
          <button
            className="primary"
            disabled={!reel}
            onClick={() => reelSave.mutate()}
          >{tr("Save Draft")}
          </button>
          {rs.data?.items?.map((r: any) => (
            <article key={r.id}>
              <p>
                {r.status} {r.moderationReason}
              </p>
              <button
                onClick={() =>
                  creatorPostUpdate(r.id, {
                    status: r.status === "REJECTED" ? "PENDING" : "PENDING",
                    caption: r.caption,
                    mediaIds: r.media?.map((m: any) => m.mediaAssetId),
                  }).then(() => rs.refetch())
                }
              >
                {r.status === "REJECTED"
                  ? "Edit & Resubmit"
                  : "Submit for Moderation"}
              </button>
            </article>
          ))}
        </div>
      )}
      {tab === "VIP" && (
        <div className="empty">
          <input
            aria-label={tr("VIP title")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            aria-label={tr("Affiliate URL")}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            className="primary"
            disabled={!title || !url}
            onClick={() => vip.mutate()}
          >{tr("Save / Submit")}
          </button>
          <p>
            {v.data?.status} {v.data?.moderationReason}
          </p>
        </div>
      )}
      {tab === "Analytics" && (
        <div className="empty">
          <p>
            {a.data &&
              `Views ${a.data.profileViews} · Followers ${a.data.followers}`}
          </p>
        </div>
      )}
    </section>
  );
}
export function AdminPanel() {
  const [tab, setTab] = useState("Creators");
  const [reason, setReason] = useState("");
  const [editedCaption, setEditedCaption] = useState('');
  const [reviewedPost, setReviewedPost] = useState<string | null>(null);
  const [reviewRevision, setReviewRevision] = useState<string | undefined>();
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [preflightId, setPreflightId] = useState<string | null>(null);
  const [preflightChecks, setPreflightChecks] = useState<Record<string, boolean>>({});
  const [preflightUrl, setPreflightUrl] = useState('');
  const [preflightError, setPreflightError] = useState(false);
  const issues = useQuery({ queryKey: ['import-issues'], queryFn: importIssues, enabled: tab === 'Content' });
  const retryIssue = useMutation({ mutationFn: retryImportIssue, onSuccess: () => { void issues.refetch(); void pf.refetch(); } });
  const pf = useQuery({ queryKey: ['import-preflight'], queryFn: importPreflight, enabled: tab === 'Content' });
  useEffect(() => {
    let active = true; let objectUrl = '';
    setPreflightUrl(''); setPreflightChecks({}); setPreflightError(false);
    if (preflightId) importPreflightMedia(preflightId).then(blob => {
      objectUrl = URL.createObjectURL(blob); if (active) setPreflightUrl(objectUrl); else URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (active) setPreflightError(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [preflightId]);
  const preflightMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => reviewImportPreflight(id, action, reason, preflightChecks),
    onSuccess: () => { setPreflightId(null); void pf.refetch(); }, onError: () => setPreflightError(true),
  });
  const q = useQuery({
    queryKey: ["admin-creators"],
    queryFn: adminCreators,
    enabled: tab === "Creators",
  });
  const p = useQuery({
    queryKey: ["admin-posts"],
    queryFn: adminPosts,
    enabled: tab === "Content",
  });
  const v = useQuery({
    queryKey: ["admin-vip"],
    queryFn: adminVip,
    enabled: tab === "VIP",
  });
  const cm = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      adminModerateCreator(id, action, reason),
    onSuccess: () => q.refetch(),
  });
  const pm = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      adminModeratePost(id, action, reason, action === "APPROVE" && reviewedPost === id ? checks : undefined, action === "APPROVE" && reviewedPost === id ? editedCaption : undefined, reviewedPost === id ? reviewRevision : undefined),
    onSuccess: () => { setReviewedPost(null); setReviewRevision(undefined); setChecks({}); return p.refetch(); },
  });
  const vm = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      adminModerateVip(id, action, reason),
    onSuccess: () => v.refetch(),
  });
  const act = (m: any, id: string, a: string) => {
    if (a !== "APPROVE" && !reason.trim()) return;
    m.mutate({ id, action: a });
  };
  return (
    <section className="account">
      <h1>{tr("Moderation")}</h1>
      <div className="content-tabs">
        {["Creators", "Content", "VIP"].map((x) => (
          <button
            className={tab === x ? "selected" : ""}
            onClick={() => setTab(x)}
            key={x}
          >
            {x}
          </button>
        ))}
      </div>
      <textarea
        aria-label={tr("Moderation reason")}
        placeholder={tr("Reason")}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {tab === "Creators" &&
        q.data?.map((c: any) => (
          <article className="vip-card" key={c.id}>
            <h3>
              {c.displayName} · {c.profile?.status}
            </h3>
            <button onClick={() => act(cm, c.id, "APPROVE")}>{tr("Approve")}</button>
            <button onClick={() => act(cm, c.id, "REJECT")}>{tr("Reject")}</button>
          </article>
        ))}
      {tab === 'Content' && issues.data?.map((job: any) => <article className="vip-card" key={job.id}>
        <h3>{tr('Import review')} · {job.messageId}</h3><p>{job.reason}</p>
        {['pilot-authorization-required','verified-adult-creator-required','processing-unavailable'].includes(job.reason) && !job.usage?.attempted &&
          <button onClick={() => retryIssue.mutate(job.id)}>{tr('Retry')}</button>}
      </article>)}
      {tab === 'Content' && pf.data?.map((job: any) => <article className="vip-card" key={job.id}>
        <h3>{tr('Import preflight')} · {job.messageId}</h3><p>{job.caption}</p>
        <button onClick={() => setPreflightId(job.id)}>{tr('Manual review')}</button>
        {preflightId === job.id && <>
          {preflightUrl && (job.video ? <video controls src={preflightUrl} style={{ maxWidth: '100%' }} /> : <img alt={tr('Manual review')} src={preflightUrl} style={{ maxWidth: '100%' }} />)}
          {([['rights','Rights confirmed'],['consent','Consent confirmed'],['age','Age verified'],['privacy','Privacy confirmed'],['fullMediaReviewed','Entire media reviewed'],['aiProcessing','AI processing authorized']] as const).map(([key,label]) =>
            <label key={key}><input type="checkbox" checked={!!preflightChecks[key]} onChange={e => setPreflightChecks({ ...preflightChecks, [key]: e.target.checked })} />{tr(label)}</label>)}
          <button disabled={!preflightUrl || !reason.trim() || !['rights','consent','age','privacy','fullMediaReviewed','aiProcessing'].every(k => preflightChecks[k])} onClick={() => preflightMutation.mutate({ id: job.id, action: 'APPROVE' })}>{tr('Approve')}</button>
          <button disabled={!reason.trim()} onClick={() => preflightMutation.mutate({ id: job.id, action: 'REJECT' })}>{tr('Reject')}</button>
          {preflightError && <p role="alert">{tr('Review unavailable')}</p>}
        </>}
      </article>)}
      {tab === "Content" &&
        p.data?.map((x: any) => (
          <article className="vip-card" key={x.id}>
            <h3>
              {x.creator?.displayName} · {x.status}
            </h3>
            <p>
              {x.source === "TELEGRAM_CHANNEL" ? "TELEGRAM_CHANNEL" : "GPOINT"}{" "}
              · {x.type} · {x.sanitizedText || x.caption}{tr("· safety:")}{" "}
              {x.safetyClassification || "UNKNOWN"} ·{" "}
              {x.moderationReason || x.safetyReason || x.ingestStatus || ""}
            </p>
            {x.source === "TELEGRAM_CHANNEL" && x.sourceText && <details>
              <summary>{tr('Original caption')}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{x.sourceText}</p>
            </details>}
            {x.media?.map((m: any) => (
              <Preview
                key={m.mediaAssetId}
                asset={{ id: m.mediaAssetId, kind: m.media.kind }}
                admin
              />
            ))}
            {x.source === "TELEGRAM_CHANNEL" && x.safetyReason?.startsWith("smart-import-") && <button onClick={() => {
              setReviewedPost(x.id); setReviewRevision(x.reviewRevision); setChecks({}); setEditedCaption(x.sanitizedText ?? x.caption ?? "");
            }}>{tr("Edit cleaned caption")}</button>}
            {x.source === "TELEGRAM_CHANNEL" && reviewedPost === x.id && x.safetyReason?.startsWith("smart-import-") &&
              <textarea aria-label={tr("Edit cleaned caption")} value={editedCaption} onChange={e => setEditedCaption(e.target.value)} />}
            {x.source === "TELEGRAM_CHANNEL" && (
              <fieldset>
                <legend>{tr("Manual review")}</legend>
                {([["rights", "Rights confirmed"], ["consent", "Consent confirmed"], ["age", "Age verified"], ["fullMediaReviewed", "Entire media reviewed"], ["safety", "Safety confirmed"], ["contentEligible", "Content eligibility confirmed"]] as const).map(([key, label]) => (
                  <label key={key}><input type="checkbox" checked={reviewedPost === x.id && !!checks[key]}
                    onChange={e => { if (reviewedPost !== x.id) { setEditedCaption(x.sanitizedText ?? x.caption ?? ""); setReviewRevision(x.reviewRevision); } setReviewedPost(x.id); setChecks({ ...(reviewedPost === x.id ? checks : {}), [key]: e.target.checked }); }} />{tr(label)}</label>
                ))}
              </fieldset>
            )}
            <button disabled={x.source === "TELEGRAM_CHANNEL" && (reviewedPost !== x.id || !["rights","consent","age","fullMediaReviewed","safety","contentEligible"].every(k => checks[k]) || !reason.trim())}
              onClick={() => act(pm, x.id, "APPROVE")}>{tr("Approve")}</button>
            <button onClick={() => act(pm, x.id, "REJECT")}>{tr("Reject")}</button>
            <button onClick={() => act(pm, x.id, "HIDE")}>{tr("Hide")}</button>
          </article>
        ))}
      {tab === "VIP" &&
        v.data?.map((x: any) => (
          <article className="vip-card" key={x.id}>
            <h3>
              {x.creator?.displayName} · {x.title} · {x.status}
            </h3>
            <p>
              {x.affiliateUrl} · {x.moderationReason}
            </p>
            <button onClick={() => act(vm, x.id, "APPROVE")}>{tr("Approve")}</button>
            <button onClick={() => act(vm, x.id, "REJECT")}>{tr("Reject")}</button>
          </article>
        ))}
    </section>
  );
}
function xhr(
  url: string,
  method: string,
  body: XMLHttpRequestBodyInit,
  headers: Record<string, string>,
  progress: (n: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    Object.entries(headers).forEach(([k, v]) => x.setRequestHeader(k, v));
    x.upload.onprogress = (e) =>
      e.lengthComputable && progress(Math.round((e.loaded / e.total) * 100));
    x.onload = () =>
      x.status >= 200 && x.status < 300
        ? resolve()
        : reject(Error(`upload ${x.status}`));
    x.onerror = () => reject(Error("network upload failed"));
    x.send(body);
  });
}

export function MediaUpload({
  kind,
  onReady,
}: {
  kind: "IMAGE" | "VIDEO";
  onReady: (asset: any) => void;
}) {
  const [state, setState] = useState("IDLE");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed =
      kind === "IMAGE"
        ? ["image/jpeg", "image/png", "image/webp"]
        : ["video/mp4"];
    if (!allowed.includes(file.type)) {
      setError("Unsupported MIME");
      setState("ERROR");
      return;
    }
    if (file.size > (kind === "IMAGE" ? 10 : 50) * 1024 * 1024) {
      setError("File too large");
      setState("ERROR");
      return;
    }
    try {
      setState("VALIDATING");
      const intent = await creatorMediaIntent({
        kind,
        mimeType: file.type,
        fileSize: file.size,
      });
      setState("UPLOADING");
      const bytes = await file.arrayBuffer();
      if (intent.uploadUrl.startsWith("http"))
        await xhr(
          intent.uploadUrl,
          "PUT",
          bytes,
          { "content-type": file.type },
          setProgress,
        );
      else {
        const dataBase64 = btoa(String.fromCharCode(...new Uint8Array(bytes)));
        await xhr(
          `${apiBase}${intent.uploadUrl}`,
          "POST",
          JSON.stringify({ dataBase64 }),
          {
            "content-type": "application/json",
            authorization: `Bearer ${getToken()}`,
          },
          setProgress,
        );
      }
      setState("FINALIZING");
      const asset = await creatorMediaFinalize(intent.mediaId);
      setProgress(100);
      setState("READY");
      onReady(asset);
    } catch (err) {
      setState("ERROR");
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  };
  return (
    <div className="empty">
      <input
        type="file"
        accept={
          kind === "IMAGE" ? "image/jpeg,image/png,image/webp" : "video/mp4"
        }
        onChange={choose}
      />
      <p>
        {state}
        {state === "UPLOADING" && ` ${progress}%`}
      </p>
      {state === "ERROR" && (
        <>
          <p role="alert">{error}</p>
          <button
            onClick={() => {
              setState("IDLE");
              setError("");
            }}
          >{tr("Retry")}
          </button>
        </>
      )}
    </div>
  );
}

function formatDashboardDate(value?: string | null) {
  if (!value) return "Not synchronized yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not synchronized yet";
  return new Intl.DateTimeFormat(getLanguage(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

// Only the deterministic visual harness may opt into this fixture. Production
// renders the API response exclusively and never sees these values.
const creatorDashboardVisualFixture = import.meta.env.DEV && new URLSearchParams(window.location.search).get("visualFixture") === "creator-dashboard";
const visualFixtureChannel = {
  id: "visual-fixture-channel",
  title: "Models Hub",
  username: null,
  avatarUrl: "/visual-fixtures/models-hub-avatar.png",
  photoUrl: null,
  avatarReadUrl: null,
  status: "CONNECTED",
  publicationMode: "MINI_APP_AND_WEB",
  lastSuccessfulIngestAt: "2026-09-18T16:54:00.000Z",
  lastSync: "18 Sep, 16:54",
  lastError: null,
};

export function TelegramChannelControls() {
  const q = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const c = creatorDashboardVisualFixture ? visualFixtureChannel : q.data;
  const connected = c?.status === "CONNECTED";
  const queryClient = useQueryClient();
  const disconnect = useMutation({ mutationFn: disconnectTelegramChannel, onSuccess: async (result) => {
    queryClient.setQueryData(["telegram-channel"], result);
    await q.refetch();
  } });
  useEffect(() => {
    if (!c?.disconnectPending) return;
    const timer = window.setInterval(() => { void q.refetch(); }, 5000);
    return () => window.clearInterval(timer);
  }, [c?.disconnectPending, q.refetch]);
  if (q.isLoading) return <div className="dashboard-skeleton" aria-label={tr("Loading Telegram channel")} />;
  if (q.isError && !q.data) return <section className="creator-settings-v2" aria-label={tr("Telegram channel settings")}>
    <SectionEyebrow>{tr("TELEGRAM CHANNEL")}</SectionEyebrow>
    <p className="dashboard-error" role="alert">{tr("Couldn't load Telegram channel settings. Try again.")}</p>
  </section>;
  if (c?.disconnectPending) return <section className="creator-settings-v2" aria-label={tr("Telegram channel settings")}>
    <SectionEyebrow>{tr("TELEGRAM CHANNEL")}</SectionEyebrow>
    <p role="status">{tr("Channel disconnection is pending. GPoint will retry automatically.")}</p>
  </section>;
  if (!connected) return <ChannelConnection previousChannelTitle={c?.status === 'DISCONNECTED' ? c.title || tr('Telegram channel') : undefined} onConnected={() => { void q.refetch(); }} />;
  const title = c.title?.trim() || "Telegram channel";
  const avatar = c.avatarUrl ?? c.photoUrl ?? c.avatarReadUrl ?? null;
  return <section className="creator-settings-v2" aria-label={tr("Telegram channel settings")}>
    <SectionEyebrow>{tr("TELEGRAM CHANNEL")}</SectionEyebrow>
    <div className="creator-settings-channel-card">
      <span className="creator-settings-channel-avatar"><AvatarImage src={avatar} name={title} imageClassName="creator-settings-channel-image" fallbackClassName="creator-settings-channel-fallback" alt="" /></span>
      <div className="creator-settings-channel-copy">
        <h2>{title}</h2>
        <p>{tr("Telegram channel")}</p>
        <DesignStatusBadge status="Connected" tone="success" />
      </div>
    </div>
    {c.lastError && <p className="dashboard-error" role="alert">{tr("Channel connection needs attention. Check the bot permissions in Telegram.")}</p>}
    {disconnect.isError && <p className="dashboard-error" role="alert">{tr("Couldn't disconnect the channel. Try again.")}</p>}
    <div className="creator-settings-channel-actions">
      <AlertConfirmation
        trigger={tr("Disconnect channel")}
        title={tr("Disconnect this channel?")}
        description="New posts will no longer be imported. Previously imported GPoint posts, your character, memories, relationships, and conversations will remain."
        confirmLabel="Disconnect"
        onConfirm={() => disconnect.mutate()}
        pending={disconnect.isPending}
      />
    </div>
  </section>;
}

type PublicationMode = "MINI_APP_AND_WEB" | "MINI_APP_ONLY";
const importHelp = "GPoint automatically selects and reviews posts from your Telegram channel. Only eligible photos and videos are imported. External links, mentions and promotional calls to action are removed. Telegram video notes and text-only posts are not imported. Publication mode determines where your content appears.";

function CreatorImportControls() {
  const channelQuery = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const channel = creatorDashboardVisualFixture ? visualFixtureChannel : channelQuery.data;
  const connected = channel?.status === "CONNECTED";
  const update = useMutation({ mutationFn: updateTelegramChannel, onSuccess: () => channelQuery.refetch() });
  const mode: PublicationMode = channel?.publicationMode === "MINI_APP_ONLY" ? "MINI_APP_ONLY" : "MINI_APP_AND_WEB";
  const paused = channel?.importPaused === true;
  const statusLabel = channelQuery.isLoading ? "Checking Telegram connection…" : channelQuery.isError ? "Import settings unavailable" : !connected ? "Connect Telegram to manage imports" : paused ? "Import paused" : "Import active";
  return <section className="creator-dashboard-control-card creator-dashboard-import-card" aria-label={tr("Telegram import controls")}>
    <span className="creator-dashboard-control-icon"><Import size={21} aria-hidden="true" /></span>
    <div className="creator-dashboard-control-copy">
      <div className="creator-dashboard-import-title">
        <strong>{tr("Import from Telegram")}</strong>
        <Popover.Root>
          <Popover.Trigger className="creator-dashboard-import-help-trigger" aria-label={tr("About Telegram import")}>
            <Info size={16} aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner className="creator-dashboard-import-help-positioner" side="top" align="start" sideOffset={9} collisionPadding={12} positionMethod="fixed">
              <Popover.Popup className="creator-dashboard-import-help-popup">
                <Popover.Arrow className="creator-dashboard-import-help-arrow" />
                <div className="creator-dashboard-import-help-heading">
                  <Popover.Title>{tr("About Telegram import")}</Popover.Title>
                  <Popover.Close className="creator-dashboard-import-help-close" aria-label={tr("Close")}>×</Popover.Close>
                </div>
                <Popover.Description>{tr(importHelp)}</Popover.Description>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <span>{tr(statusLabel)}</span>
      {update.isError && <span className="dashboard-error" role="alert">{tr("Import setting could not be saved.")}</span>}
    </div>
    <GPointSwitch
      label="Telegram import"
      labelVisible={false}
      checked={Boolean(connected && !paused)}
      disabled={!connected || channelQuery.isLoading || channelQuery.isError || update.isPending}
      onCheckedChange={(next) => update.mutate({ importPaused: !next })}
    />
    <div className="creator-dashboard-import-mode-row">
      <span className="creator-dashboard-import-mode-label">{tr("Publication mode")}</span>
      <SelectField
        label="Publication mode"
        labelClassName="sr-only"
        className="creator-dashboard-import-mode-select"
        triggerClassName="creator-dashboard-import-mode-trigger"
        value={mode}
        disabled={!connected || channelQuery.isLoading || channelQuery.isError || update.isPending}
        options={[{ value: "MINI_APP_AND_WEB", label: "Mini App and website" }, { value: "MINI_APP_ONLY", label: "Mini App only" }]}
        onChange={(value) => update.mutate({ publicationMode: value as PublicationMode })}
      />
    </div>
  </section>;
}

function dashboardMetric(value: unknown, loading: boolean, failed: boolean) {
  if (loading) return "…";
  if (failed || typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return new Intl.NumberFormat(getLanguage()).format(value);
}

function CreatorDashboardSummary({ data, analytics, isLoading, isError }: { data?: any; analytics?: any; isLoading: boolean; isError: boolean }) {
  const metrics = [
    { label: "Followers", value: analytics?.followers ?? data?.followersCount, icon: <Heart size={22} fill="currentColor" strokeWidth={0} /> },
    { label: "Profile views", value: analytics?.profileViews, icon: <BarChart3 size={22} /> },
    { label: "Active chats", value: analytics?.activeChats, icon: <MessageCircle size={22} /> },
  ];
  return <section className="creator-dashboard-summary" aria-label={tr("Creator analytics overview")}>
    <section className="creator-dashboard-summary-hero creator-dashboard-earnings-unavailable" aria-label={tr("Earnings availability")}>
      <p>{tr("EARNINGS THIS MONTH")}</p>
      <strong aria-label={tr("Earnings unavailable")}>— <Star className="creator-dashboard-earnings-star" size={27} fill="currentColor" aria-hidden="true" /></strong>
      <span className="creator-dashboard-summary-caption">{tr("Available balance unavailable")}</span>
      <WalletCards size={29} aria-hidden="true" />
    </section>
    <div className="creator-dashboard-metric-grid">{metrics.map((metric) => <article className="creator-dashboard-metric-card" key={metric.label}><div className="creator-dashboard-metric-main"><span className="creator-dashboard-metric-icon">{metric.icon}</span>{metric.label === "Active chats" && typeof metric.value === "number" && metric.value > 0 && <span className="creator-dashboard-active-dot" aria-hidden="true" />}<strong>{dashboardMetric(metric.value, isLoading, isError)}</strong></div><span className="creator-dashboard-metric-label">{tr(metric.label)}</span></article>)}</div>
    {isError && <p className="dashboard-error" role="alert">{tr("Analytics are temporarily unavailable.")}</p>}
  </section>;
}

function CreatorRecentActivity({ posts, isLoading, isError }: { posts?: any[]; isLoading: boolean; isError: boolean }) {
  const recentPosts = posts?.slice(0, 3) ?? [];
  return <section className="dashboard-section creator-dashboard-recent-activity" aria-label={tr("Recent posts")}><SectionEyebrow>{tr("RECENT POSTS")}</SectionEyebrow>
    {isLoading && <p aria-label={tr("Loading recent posts")}>{tr("Loading recent posts…")}</p>}
    {isError && <p className="dashboard-error" role="alert">{tr("Recent posts are temporarily unavailable.")}</p>}
    {!isLoading && !isError && recentPosts.length > 0 && <div className="creator-dashboard-activity-list">{recentPosts.map((post) => <article className="creator-dashboard-activity-row" key={post.id}><span aria-hidden="true"><FileText size={17} /></span><div><strong>{post.caption?.trim() || "Creator post"}</strong><small>{tr("Creator content")}</small></div><time>{formatDashboardDate(post.createdAt)}</time></article>)}</div>}
    {!isLoading && !isError && recentPosts.length === 0 && <div className="dashboard-empty-card"><FileText size={19} /><p>{tr("No posts yet.")}</p></div>}
  </section>;
}

function LegacyCreatorContentManager() {
  const [section, setSection] = useState<"Posts" | "Reels">("Posts");
  const [caption, setCaption] = useState("");
  const [assets, setAssets] = useState<any[]>([]);
  const [reel, setReel] = useState<any>();
  const [reelCaption, setReelCaption] = useState("");
  const posts = useQuery({ queryKey: ["creator-imported-posts"], queryFn: creatorPosts, enabled: section === "Posts" });
  const reels = useQuery({ queryKey: ["creator-reels"], queryFn: creatorReels, enabled: section === "Reels" });
  const createPost = useMutation({
    mutationFn: () => creatorPostCreate({ type: "IMAGE", caption: caption.trim(), mediaIds: assets.map((asset) => asset.id) }),
    onSuccess: async () => { setCaption(""); setAssets([]); await posts.refetch(); },
  });
  const createReel = useMutation({
    mutationFn: () => creatorReelCreate({ caption: reelCaption.trim(), mediaIds: reel ? [reel.id] : [] }),
    onSuccess: async () => { setReel(undefined); setReelCaption(""); await reels.refetch(); },
  });
  const resubmit = async (post: any) => {
    await creatorPostUpdate(post.id, { caption: post.caption, status: "PENDING", mediaIds: post.media?.map((item: any) => item.mediaAssetId) });
    await posts.refetch();
  };
  return <div className="creator-content-manager">
    <Tabs items={["Posts", "Reels"]} active={section} onChange={(value) => { if (value === "Posts" || value === "Reels") setSection(value); }} className="creator-content-switch">
    {section === "Posts" && <>
      <div className="creator-content-composer">
        <h2>{tr("Create a post")}</h2>
        <MediaUpload kind="IMAGE" onReady={(asset) => setAssets((current) => [...current, asset])} />
        <Library kind="IMAGE" onSelect={(asset) => setAssets((current) => [...current, asset])} />
        {assets.length > 0 && <div className="creator-content-selected">{assets.map((asset) => <Preview key={asset.id} asset={asset} />)}</div>}
        <label className="dashboard-field">{tr("Caption")}<textarea aria-label={tr("Post caption")} rows={3} value={caption} onChange={(event) => setCaption(event.target.value)} /></label>
        {createPost.isError && <p className="dashboard-error" role="alert">{tr("The post could not be saved. Try again.")}</p>}
        <button className="dashboard-primary" disabled={!caption.trim() || assets.length === 0 || createPost.isPending} onClick={() => createPost.mutate()}><Save size={15} />{createPost.isPending ? "Saving…" : "Save draft"}</button>
      </div>
      <div className="creator-content-list"><h2>{tr("Posts")}</h2>
        {posts.isLoading && <p>{tr("Loading posts…")}</p>}
        {posts.isError && <p className="dashboard-error" role="alert">{tr("Posts are temporarily unavailable.")}</p>}
        {!posts.isLoading && !posts.isError && (posts.data?.items?.length ? posts.data.items.map((post: any) => <article className="creator-content-row" key={post.id}>
          {post.media?.[0]?.readUrl ? <img src={mediaUrl(post.media[0].readUrl)} alt="" /> : <span className="creator-content-placeholder"><FileText size={18} /></span>}
          <div><strong>{post.caption?.trim() || "Untitled post"}</strong><DesignStatusBadge status={post.status === "PUBLISHED" ? "Published" : post.status === "REJECTED" ? "Rejected" : post.status === "DRAFT" ? "Draft" : "Pending review"} tone={post.status === "PUBLISHED" ? "success" : post.status === "REJECTED" ? "danger" : "warm"} />{post.status === "REJECTED" && <button className="dashboard-secondary" onClick={() => void resubmit(post)}>{tr("Edit and resubmit")}</button>}</div>
        </article>) : <div className="dashboard-empty-card"><FileText size={19} /><p>{tr("No posts yet.")}</p></div>)}
      </div>
    </>}
    {section === "Reels" && <div className="creator-content-composer">
      <h2>{tr("Create a Reel")}</h2>
      <MediaUpload kind="VIDEO" onReady={setReel} />
      {reel && <Preview asset={reel} />}
      <label className="dashboard-field">{tr("Caption")}<textarea aria-label={tr("Reel caption")} rows={3} value={reelCaption} onChange={(event) => setReelCaption(event.target.value)} /></label>
      {createReel.isError && <p className="dashboard-error" role="alert">{tr("The Reel could not be saved. Try again.")}</p>}
      <button className="dashboard-primary" disabled={!reel || createReel.isPending} onClick={() => createReel.mutate()}><Save size={15} />{createReel.isPending ? "Saving…" : "Save draft"}</button>
      <div className="creator-content-list"><h2>{tr("Your Reels")}</h2>
        {reels.isLoading && <p>{tr("Loading Reels…")}</p>}{reels.isError && <p className="dashboard-error" role="alert">{tr("Reels are temporarily unavailable.")}</p>}
        {!reels.isLoading && !reels.isError && (reels.data?.items?.length ? reels.data.items.map((item: any) => <article className="creator-content-row" key={item.id}><span className="creator-content-placeholder"><Video size={18} /></span><div><strong>{item.caption?.trim() || "Untitled Reel"}</strong><DesignStatusBadge status={item.status === "PUBLISHED" ? "Published" : item.status === "REJECTED" ? "Rejected" : "Pending review"} tone={item.status === "PUBLISHED" ? "success" : item.status === "REJECTED" ? "danger" : "warm"} /></div></article>) : <div className="dashboard-empty-card"><Video size={19} /><p>{tr("No Reels yet.")}</p></div>)}
      </div>
      <p className="dashboard-copy">{tr("Paid content and subscription pricing are not available in the current creator API.")}</p>
    </div>}
    </Tabs>
  </div>;
}

function importedContentDayLabel(value: string, now = new Date()) {
  const date = new Date(value);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (day === today) return tr("Today");
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()) return tr("Yesterday");
  return new Intl.DateTimeFormat(getLanguage(), { month: "long", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" }).format(date);
}

function importedContentStatus(status: string) {
  if (status === "QUEUED") return { label: "Queued", tone: "neutral" as const };
  if (status === "PROCESSING") return { label: "Processing", tone: "warm" as const };
  if (status === "RETRY") return { label: "Retry scheduled", tone: "warm" as const };
  if (status === "REVIEW") return { label: "Needs attention", tone: "warm" as const };
  if (status === "NOT_PUBLISHED") return { label: "Not published", tone: "neutral" as const };
  if (status === "PUBLISHED") return { label: "Published", tone: "success" as const };
  if (status === "PENDING" || status === "PENDING_MODERATION") return { label: "Pending review", tone: "warm" as const };
  if (status === "REJECTED") return { label: "Rejected", tone: "danger" as const };
  if (status === "HIDDEN") return { label: "Hidden", tone: "neutral" as const };
  if (status === "DRAFT") return { label: "Draft", tone: "neutral" as const };
  return null;
}

function ImportedContentThumbnail({ media, type }: { media?: { id: string; kind: "IMAGE" | "VIDEO"; readUrl: string }; type: "POST" | "REEL" }) {
  const [failed, setFailed] = useState(false);
  const [videoVisible, setVideoVisible] = useState(false);
  const frame = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setFailed(false);
    setVideoVisible(false);
    if (media?.kind !== "VIDEO" || !frame.current) return;
    if (!("IntersectionObserver" in window)) { setVideoVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVideoVisible(true); observer.disconnect(); }
    }, { rootMargin: "160px" });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [media?.id, media?.readUrl, media?.kind]);
  return <span ref={frame} className="imported-content-thumb-frame" data-imported-media={media?.id ?? "none"}>
    {media?.readUrl && !failed ? media.kind === "IMAGE"
      ? <img className="imported-content-thumb" src={mediaUrl(media.readUrl)} alt="" loading="lazy" onError={() => setFailed(true)} />
      : <span className="imported-content-video-frame"><video className="imported-content-thumb" src={videoVisible ? mediaUrl(media.readUrl) : undefined} muted playsInline preload="metadata" aria-label={tr("Reel preview")} onError={() => setFailed(true)} /><span aria-hidden="true"><Video size={15} /></span></span>
      : <span className={`imported-content-thumb imported-content-thumb-fallback${type === "REEL" ? " is-reel" : ""}`} aria-hidden="true">{type === "REEL" ? <Video size={21} /> : <ImageIcon size={21} />}</span>}
  </span>;
}

function CreatorContentManager({ onSettings }: { onSettings: () => void }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<import("./api/client").CreatorImportedContentFilter>("ALL");
  const content = useInfiniteQuery({
    queryKey: ["creator-imported-content", filter, getLanguage()],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => creatorImportedContent(filter, pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
    retry: false,
  });
  const hide = useMutation({ mutationFn: creatorImportedContentHide, onSuccess: async () => { await content.refetch(); } });
  const archive = useMutation({
    mutationFn: creatorImportedContentArchive,
    onSuccess: async (_result, jobId) => {
      await queryClient.cancelQueries({ queryKey: ["creator-imported-content"] });
      queryClient.setQueriesData<{ pages: import("./api/client").CreatorImportedContentPage[]; pageParams: unknown[] }>(
        { queryKey: ["creator-imported-content"] }, data => data && ({
          ...data, pages: data.pages.map(page => ({ ...page,
            stats: { ...page.stats, attention: Math.max(0, page.stats.attention - 1) },
            items: page.items.filter(item => item.dismissJobId !== jobId),
          })),
        }));
      await queryClient.invalidateQueries({ queryKey: ["creator-imported-content"] });
    },
  });
  const items = content.data?.pages.flatMap((page) => page.items) ?? [];
  const stats = content.data?.pages[0]?.stats;
  const groups = items.reduce<Array<{ label: string; items: typeof items }>>((result, item) => {
    const label = importedContentDayLabel(item.publishedAt);
    const group = result.at(-1);
    if (group?.label === label) group.items.push(item);
    else result.push({ label, items: [item] });
    return result;
  }, []);
  const count = (value: number | undefined) => typeof value === "number" ? new Intl.NumberFormat(getLanguage()).format(value) : content.isError ? "—" : "…";

  return <section className="imported-content" aria-label={tr("Imported Content")}>
    <header className="imported-content-heading"><h2>{tr("Imported Content")}</h2><p>{tr("Posts and reels imported from Telegram.")}</p></header>
    <div className="imported-content-stats" aria-label={tr("Imported content totals")}>
      <div className="imported-content-stat is-total"><strong>{count(stats?.totalImported)}</strong><span>{tr("Total imported")}</span></div>
      <div className="imported-content-stat"><strong>{count(stats?.posts)}</strong><span>{tr("Posts")}</span></div>
      <div className="imported-content-stat"><strong>{count(stats?.reels)}</strong><span>{tr("Reels")}</span></div>
      <div className="imported-content-stat"><strong>{count(stats?.attention)}</strong><span>{tr("Needs attention")}</span></div>
    </div>
    <div className="imported-content-filters" role="group" aria-label={tr("Filter imported content")}>
      {([["ALL", "All"], ["PUBLISHED", "Published"], ["PROCESSING", "In progress"], ["ATTENTION", "Needs attention"], ["HIDDEN", "Hidden"], ["POSTS", "Posts"], ["REELS", "Reels"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{tr(label)}</button>)}
    </div>

    {content.isLoading && <div className="imported-content-list" aria-label={tr("Loading imported content")} role="status">{Array.from({ length: 5 }, (_, index) => <div className="imported-content-skeleton" key={index}><span /><div><i /><i /></div></div>)}</div>}
    {content.isError && <div className="imported-content-state" role="alert"><FileText size={23} /><strong>{tr("Content is temporarily unavailable")}</strong><p>{tr("Try again in a moment.")}</p><button type="button" onClick={() => void content.refetch()}>{tr("Retry")}</button></div>}
    {!content.isLoading && !content.isError && items.length === 0 && <div className="imported-content-state"><FileText size={23} /><strong>{stats?.totalImported === 0 ? tr("No imported content yet.") : `No ${filter === "POSTS" ? "posts" : "reels"} to show.`}</strong><p>{stats?.totalImported === 0 ? tr("Received Telegram posts will appear here.") : tr("Try another filter to see more content.")}</p></div>}
    {!content.isLoading && !content.isError && items.length > 0 && <div className="imported-content-list">
      {groups.map((group, index) => <section className="imported-content-day" key={group.label + ":" + index} aria-label={group.label}><h3>{tr(group.label)}</h3>{group.items.map((item) => {
        const status = importedContentStatus(item.status);
        const timestamp = new Date(item.publishedAt);
        const actions = [
          ...(item.telegramUrl ? [{ label: "Open in Telegram", onSelect: () => { window.open(item.telegramUrl!, "_blank", "noopener,noreferrer"); } }] : []),
          ...(item.dismissJobId && !item.postId && ["REVIEW", "NOT_PUBLISHED"].includes(item.status) ? [{ label: "Remove from list", destructive: true, disabled: archive.isPending, onSelect: () => archive.mutate(item.dismissJobId!) }] : []),
          ...(item.status === "PUBLISHED" && item.postId ? [{ label: hide.isPending ? "Hiding…" : "Hide from GPoint", destructive: true, disabled: hide.isPending, onSelect: () => hide.mutate(item.postId!) }] : []),
        ];
        return <article className="imported-content-card" key={item.id}>
          <ImportedContentThumbnail media={item.media[0]} type={item.type} />
          <div className="imported-content-copy"><div className="imported-content-meta"><span className={item.type === "REEL" ? "is-reel" : ""}>{item.type === "REEL" ? <Video size={13} /> : <FileText size={13} />}{tr(item.type === "REEL" ? "Reel" : "Post")}</span><time dateTime={item.publishedAt}>{new Intl.DateTimeFormat(getLanguage(), { hour: "numeric", minute: "2-digit" }).format(timestamp)}</time></div><p>{item.caption?.trim() || tr("Content unavailable")}</p>
          {item.channelStatus && item.channelStatus !== "CONNECTED" && <small>{tr(item.channelStatus === "PREVIOUS" ? "Previous Telegram channel" : "Telegram not connected")} <button type="button" className="imported-channel-settings" onClick={onSettings}>{tr("Channel settings")}</button></small>}
          {item.reason && <small>{tr(item.reason)}</small>}
          {item.nextAttemptAt && <small>{tr("Next attempt")}: {new Intl.DateTimeFormat(getLanguage(), { dateStyle: "short", timeStyle: "short" }).format(new Date(item.nextAttemptAt))}</small>}
          {status && <DesignStatusBadge status={status.label} tone={status.tone} />}</div>
          {actions.length > 0 && <GPointMenu trigger={<button type="button" className="imported-content-actions" aria-label={tr("Content actions")}><MoreHorizontal size={19} /></button>} items={actions} />}
        </article>;
      })}</section>)}
      {archive.isError && <p className="dashboard-error" role="alert">{tr("Could not remove this import. Try again.")}</p>}
      {hide.isError && <p className="dashboard-error" role="alert">{tr("Could not hide this post from GPoint. Try again.")}</p>}
      {content.hasNextPage && <button className="imported-content-load-more" type="button" disabled={content.isFetchingNextPage} onClick={() => void content.fetchNextPage()}>{content.isFetchingNextPage ? "Loading more…" : "Load more"}</button>}
    </div>}
  </section>;
}

function displayRevenueStars(value: string) {
  const n = BigInt(value), a = n < 0n ? -n : n;
  const fraction = (a % 1000000000n).toString().padStart(9, "0").replace(/0+$/, "");
  return (n < 0n ? "-" : "") + (a / 1000000000n).toString() + (fraction ? "." + fraction : "");
}
function displayMicroUsdt(value: string) {
  const amount = BigInt(value);
  const fraction = (amount % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  const separator = new Intl.NumberFormat(getLanguage()).formatToParts(1.1).find(p => p.type === "decimal")?.value ?? ".";
  return (amount / 1000000n).toLocaleString(getLanguage()) + (fraction ? separator + fraction : "");
}

function CreatorEarningsPanel() {
  const [earningsDetail, setEarningsDetail] = useState<"conversations" | "referrals" | "tips" | "paid-content" | null>(null);
  const query = useQuery({ queryKey: ["creator-earnings"], queryFn: creatorEarnings, staleTime: 30_000 });
  useEffect(() => {
    const page = document.querySelector<HTMLElement>(".app-shell > main.page");
    if (page && ["auto", "scroll"].includes(getComputedStyle(page).overflowY)) page.scrollTo(0, 0);
    else window.scrollTo(0, 0);
  }, [earningsDetail]);
  if (query.isLoading) return <div className="creator-earnings-state" role="status">{tr("Loading earnings…")}</div>;
  if (query.isError) {
    const status = (query.error as { status?: number } | null)?.status;
    const denied = status === 401 || status === 403 || status === 404;
    return <section className="dashboard-section creator-dashboard-unavailable" role="alert"><SectionEyebrow>{tr("EARNINGS")}</SectionEyebrow><h2>{tr(denied ? "Earnings are not available for this account" : "Earnings are temporarily unavailable")}</h2>{!denied && <><p className="dashboard-copy">{tr("Your earnings information could not be loaded.")}</p><button className="creator-earnings-retry" onClick={() => void query.refetch()}>{tr("Try again")}</button></>}</section>;
  }
  const summary = query.data;
  if (!summary || summary.screenStatus !== 'ready') return <div className="creator-earnings-state" role="alert">{tr("Earnings are temporarily unavailable.")}</div>;
  if (earningsDetail === "conversations") return <CreatorConversationsEarningsDetails revenue={summary.conversationRevenue} onBack={() => setEarningsDetail(null)} />;
  if (earningsDetail === "referrals") return <CreatorReferralsEarningsDetails enabled={Boolean(summary.creatorReferralsAvailable)} onBack={() => setEarningsDetail(null)} />;
  if (earningsDetail === "tips") return <CreatorTipsEarningsDetails enabled={Boolean(summary.testTips || summary.productionTips)} onBack={() => setEarningsDetail(null)} />;
  if (earningsDetail === "paid-content") return <CreatorPaidContentEarningsDetails onBack={() => setEarningsDetail(null)} />;
  const sources = [
    [MessageCircle, "Conversations", "Paid chats and AI interactions", summary.sources.conversations],
    [ImageIcon, "Paid content", "Photos, videos and exclusive posts", summary.sources.paidContent],
    [Gift, "Tips", "Direct support from your audience", summary.sources.tips],
    [Users, "Referrals", "Earn from creators you invite to GPoint", summary.sources.referrals],
  ] as const;
  return <section className="creator-earnings" aria-label={tr("Creator earnings")}>
    <section className="creator-earnings-hero" aria-label={tr("Earnings summary")}>
      <div className="creator-earnings-hero-content">
        <p className="creator-earnings-title">{tr("TOTAL EARNINGS")} <Info size={15} aria-label={tr("Earnings information")} /></p>
        <strong className="creator-earnings-total" aria-label={tr(summary.conversationRevenue ? "Confirmed conversation earnings" : summary.testTips ? "Total test earnings" : "Total earnings unavailable")}>{summary.productionTips ? displayRevenueStars((BigInt(summary.productionTips.lifetimeNanoStars) + BigInt(summary.conversationRevenue?.balanceNanoStars ?? "0") + BigInt(summary.creatorReferralEarningsNanoStars ?? "0")).toString()) : summary.conversationRevenue ? displayRevenueStars(summary.conversationRevenue.balanceNanoStars) : summary.testTips ? summary.testTips.lifetimeStars.toLocaleString(getLanguage()) : "—"} <Star size={21} fill="currentColor" aria-hidden="true" /></strong>
        {summary.testTips && <small role="status">{tr("Test earnings · not available for withdrawal")}</small>}
        <div className="creator-earnings-divider" />
        <div className="creator-earnings-available"><span>{tr(summary.payout?.minimumMicroUsdt ? "Confirmed balance" : "Available for withdrawal")} <Info size={14} aria-hidden="true" /></span><strong aria-label={tr(summary.payout?.minimumMicroUsdt ? "Confirmed balance" : "Available for withdrawal")}>{summary.payout?.requestsAvailable ? displayRevenueStars(summary.payout.availableNanoStars) : "—"} <Star size={16} fill="currentColor" aria-hidden="true" /></strong></div>
      </div>
      <div className="creator-earnings-orb" aria-hidden="true"><span>★</span></div>
    </section>
    <section className="creator-earnings-section" aria-labelledby="creator-earnings-sources">
      <SectionEyebrow>{tr("REVENUE SOURCES")}</SectionEyebrow><h3 id="creator-earnings-sources" className="sr-only">{tr("Revenue sources")}</h3>
      <div className="creator-earnings-source-list">{sources.map(([Icon, label, description]) => {
        const content = <><span className="creator-earnings-source-icon"><Icon size={20} aria-hidden="true" /></span><span className="creator-earnings-source-copy"><strong>{tr(label)}</strong><small>{tr(description)}</small></span><strong className="creator-earnings-source-total" aria-label={label === "Tips" && summary.testTips ? "Tips test amount" : `${label} amount unavailable`}>{label === "Tips" && summary.productionTips ? displayRevenueStars(summary.productionTips.lifetimeNanoStars) : label === "Tips" && summary.testTips ? summary.testTips.lifetimeStars.toLocaleString(getLanguage()) : label === "Referrals" && summary.creatorReferralEarningsNanoStars != null ? displayRevenueStars(summary.creatorReferralEarningsNanoStars) : "—"} <Star size={17} fill="currentColor" aria-hidden="true" /></strong><ChevronRight size={17} className="creator-earnings-chevron" aria-hidden="true" /></>;
        return <button className="creator-earnings-source creator-earnings-source-button" type="button" aria-label={`${label}, open earnings details`} onClick={() => setEarningsDetail(label === "Conversations" ? "conversations" : label === "Referrals" ? "referrals" : label === "Paid content" ? "paid-content" : "tips")} key={label}>{content}</button>;
      })}</div>
    </section>
    <section className="creator-earnings-section" aria-labelledby="creator-earnings-activity">
      <div className="creator-earnings-activity-heading"><SectionEyebrow>{tr("RECENT TRANSACTIONS")}</SectionEyebrow><h3 id="creator-earnings-activity" className="sr-only">{tr("Recent transactions")}</h3></div>
      {summary.productionTips?.recent?.length ? summary.productionTips.recent.map(entry => <div className="creator-conversation-history-empty" key={entry.id}><span>{tr(entry.operation === "REVERSAL" ? "Gift refund" : "Gift")} · {new Date(entry.occurredAt).toLocaleDateString(getLanguage())}</span><strong>{entry.amountStars} ★</strong></div>) : summary.testTips?.recent.length ? summary.testTips.recent.map(entry => <div className="creator-conversation-history-empty" key={entry.id}><span>{tr(entry.operation === "REVERSAL" ? "Gift refund" : "Gift")} · {new Date(entry.occurredAt).toLocaleDateString(getLanguage())}{tr("· Test")}</span><strong>{entry.amountStars} ★</strong></div>) : <div className="creator-earnings-empty"><ReceiptText size={31} aria-hidden="true" /><strong>{tr("No transactions yet")}</strong><p>{tr("Your earnings and transaction history will appear here")}<br className="creator-earnings-desktop-break" />{tr("once monetization is activated.")}</p></div>}
    </section>
    {summary.payout?.requestsAvailable
      ? <CreatorPayoutForm payout={summary.payout} refresh={() => void query.refetch()} />
      : <div className="creator-earnings-withdraw"><button type="button" disabled aria-disabled="true"><WalletCards size={22} aria-hidden="true" />{tr("Withdraw funds")}</button></div>}
  </section>;
}

function CreatorPayoutForm({ payout, refresh }: { payout: NonNullable<import("../../../packages/contracts/src/index.js").CreatorEarningsSummaryDTO["payout"]>; refresh: () => void }) {
  const [amount, setAmount] = useState("");
  const [destination, setDestination] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const key = useRef<string | null>(null);
  const submit = useMutation({ mutationFn: async () => {
    const match = /^(\d+)(?:\.(\d{1,9}))?$/.exec(amount.trim());
    if (!match) throw new Error("Invalid amount");
    const nano = BigInt(match[1]!) * 1000000000n + BigInt((match[2] ?? "").padEnd(9, "0"));
    if (nano <= 0n || nano < BigInt(payout.minimumNanoStars ?? "1") || nano > BigInt(payout.availableNanoStars)) throw new Error("Invalid amount");
    key.current ??= crypto.randomUUID();
    return requestCreatorPayout(key.current, nano.toString(), destination.trim(), confirmed);
  }, onSuccess: () => { key.current = null; setAmount(""); setDestination(""); setConfirmed(false); setNotice("Payout requested."); refresh(); },
    onError: () => setNotice("Could not request payout. Check the amount or retry.") });
  return <section className="creator-earnings-withdraw">
    <form onSubmit={e => { e.preventDefault(); setNotice(""); submit.mutate(); }}>
      <label>{tr("Withdraw funds")} · {tr("Stars")} <input inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); key.current = null; }} /></label>
      <label>{tr("TON wallet address")} <input value={destination} autoComplete="off" onChange={e => { setDestination(e.target.value); setConfirmed(false); key.current = null; }} /></label>
      <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{tr("I confirm this is my TON mainnet wallet")}</label>
      {payout.minimumMicroUsdt && <p>{tr("Minimum payout")} · {displayMicroUsdt(payout.minimumMicroUsdt)} USDT</p>}
      {payout.processingBusinessDays && <p>{tr("Up to {days} business days after funds become available", { days: payout.processingBusinessDays })}</p>}
      <button type="submit" disabled={submit.isPending || !amount || !destination.trim() || !confirmed}>{tr("Withdraw funds")}</button>
    </form>
    {notice && <p role="status">{tr(notice)}</p>}
    {BigInt(payout.debtNanoStars) > 0n && <p role="status">Balance adjustment: {displayRevenueStars(payout.debtNanoStars)} Stars</p>}
    {payout.history.map(p => <p key={p.id}>{p.netMicroUsdt ? displayMicroUsdt(p.netMicroUsdt) + " USDT" : displayRevenueStars(p.amountNanoStars) + " Stars"} · {p.status}</p>)}
  </section>;
}

function CreatorConversationsEarningsDetails({ onBack, revenue }: { onBack: () => void; revenue?: import("../../../packages/contracts/src/index.js").CreatorEarningsSummaryDTO["conversationRevenue"] }) {
  const metrics = [
    "GPoint creator pool",
    "Participating creators",
    "Subscribers chatting with your AI",
    "Your effective share",
  ];
  return <section className="creator-conversation-earnings" aria-label={tr("Conversation earnings details")}>
    <header className="creator-conversation-heading creator-conversation-earnings-heading">
      <button className="creator-conversation-earnings-back" type="button" onClick={onBack} aria-label={tr("Back to revenue sources")}><ArrowLeft size={20} aria-hidden="true" /></button>
      <h2>{tr("Conversations")}</h2>
    </header>
    <section className="creator-conversation-how" aria-label={tr("How it works")}>
      <h3>{tr("How it works")}</h3>
      <p>{tr("GPoint shares 20% of each paid subscription period equally among the distinct creators the subscriber chats with. Message count does not affect the share. If there are no chats, GPoint keeps 100%.")}</p>
    </section>
    <section className="creator-conversation-distribution" aria-label={tr("Revenue distribution")}>
      <div className="creator-conversation-section-heading"><h3>{tr("Revenue distribution")}</h3><span>{tr("This month")}</span></div>
      <div className="creator-conversation-metrics">{metrics.map((label) => <article className="creator-conversation-metric" key={label}><span>{tr(label)}</span><strong>{label === "Your effective share" ? "—%" : "—"}{label === "GPoint creator pool" && <Star className="creator-conversation-stars" size={16} fill="currentColor" aria-hidden="true" />}</strong></article>)}</div>
    </section>
    <section className="creator-conversation-estimate" aria-label={tr("Your earnings this month")}>
      <div><h3>{tr("Your earnings this month")}</h3><span>{tr("Estimated earnings")}</span></div>
      <strong aria-label={tr("Estimated earnings")}>{revenue?.estimatedNanoStars != null ? displayRevenueStars(revenue.estimatedNanoStars) : "—"} <Star className="creator-conversation-stars" size={22} fill="currentColor" aria-hidden="true" /><small>{tr("Stars")}</small></strong>
    </section>
    {revenue && <section className="creator-conversation-history" aria-label={tr("Revenue ledger summary")}>
      <h3>{tr("Revenue ledger")}</h3>
      {([["Confirmed earnings", revenue.confirmedNanoStars], ["Adjustments", revenue.adjustmentsNanoStars], ["Ledger balance", revenue.balanceNanoStars]] as const).map(([label, amount]) =>
        <div className="creator-conversation-history-empty" key={label}><span>{tr(label)}</span><strong>{displayRevenueStars(amount)} ★</strong></div>)}
    </section>}
    <section className="creator-conversation-history" aria-label={tr("Earnings history")}>
      <h3>{tr("Earnings history")}</h3>
      {revenue?.history.length ? revenue.history.map((entry, index) => <div className="creator-conversation-history-empty" key={entry.periodId + entry.kind + index}><span>{tr(entry.kind === "CREATOR_REVERSAL" ? "Adjustment" : "Confirmed")} · {new Date(entry.occurredAt).toLocaleDateString(getLanguage())}</span><strong>{displayRevenueStars(entry.amountNanoStars)} ★</strong></div>) : <div className="creator-conversation-history-empty"><span>{tr("No earnings history yet")}</span></div>}
    </section>
  </section>;
}

function CreatorPaidContentEarningsDetails({ onBack }: { onBack: () => void }) {
  const metrics = [
    { label: "Content sold", value: "—" },
    { label: "Unique buyers", value: "—" },
    { label: "Average purchase", value: "—", stars: true },
    { label: "Your revenue share", value: "80%", accent: true },
  ];
  return <section className="creator-conversation-earnings" aria-label={tr("Paid content earnings details")}>
    <header className="creator-conversation-heading creator-conversation-earnings-heading">
      <button className="creator-conversation-earnings-back" type="button" onClick={onBack} aria-label={tr("Back to revenue sources")}><ArrowLeft size={20} aria-hidden="true" /></button>
      <h2>{tr("Paid content")}</h2>
    </header>
    <section className="creator-conversation-how" aria-label={tr("How it works")}>
      <h3>{tr("How it works")}</h3>
      <p>{tr("Sell exclusive photos and videos to your audience. You earn 80% of eligible content sales, while GPoint retains a 20% platform fee.")}</p>
    </section>
    <section className="creator-conversation-distribution" aria-label={tr("Paid content statistics")}>
      <div className="creator-conversation-section-heading"><h3>{tr("Paid content statistics")}</h3><span>{tr("This month")}</span></div>
      <div className="creator-conversation-metrics">{metrics.map(({ label, value, stars, accent }) => <article className="creator-conversation-metric" key={label}><span>{tr(label)}</span><strong className={accent ? "is-accent" : undefined}>{value}{stars && <Star className="creator-conversation-stars" size={16} fill="currentColor" aria-hidden="true" />}</strong></article>)}</div>
    </section>
    <section className="creator-conversation-estimate" aria-label={tr("Your earnings this month")}>
      <div><h3>{tr("Your earnings this month")}</h3><span>{tr("Paid content")}</span></div>
      <strong aria-label={tr("Paid content earnings unavailable")}>— <Star className="creator-conversation-stars" size={22} fill="currentColor" aria-hidden="true" /><small>{tr("Stars")}</small></strong>
    </section>
    <section className="creator-conversation-history" aria-label={tr("Content sales")}>
      <h3>{tr("Content sales")}</h3><div className="creator-conversation-history-empty"><span>{tr("No content sales yet")}</span></div>
    </section>
    <section className="creator-conversation-history" aria-label={tr("Earnings history")}>
      <h3>{tr("Earnings history")}</h3><div className="creator-conversation-history-empty"><span>{tr("No earnings history yet")}</span></div>
    </section>
  </section>;
}

function CreatorTipsEarningsDetails({ onBack, enabled }: { onBack: () => void; enabled: boolean }) {
  const tips = useInfiniteQuery({ queryKey: ["gift-tips"], queryFn: ({ pageParam }) => giftTips(pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: page => page.nextCursor ?? undefined, retry: false, enabled });
  const data = tips.data?.pages[0];
  const entries = tips.data?.pages.flatMap(page => page.items) ?? [];
  const metrics = [
    { label: "Gifts received", value: data?.giftsReceived.toLocaleString(getLanguage()) ?? "—" },
    { label: "Unique supporters", value: data?.uniqueSupporters.toLocaleString(getLanguage()) ?? "—" },
    { label: "Average gift value", value: data?.averageGiftValue?.toLocaleString(getLanguage(), { maximumFractionDigits: 2 }) ?? "—", stars: true },
    { label: "Your revenue share", value: "80%", accent: true },
  ];
  return <section className="creator-conversation-earnings creator-tips-earnings" aria-label={tr("Tips earnings details")}>
    <header className="creator-conversation-heading creator-conversation-earnings-heading">
      <button className="creator-conversation-earnings-back" type="button" onClick={onBack} aria-label={tr("Back to revenue sources")}><ArrowLeft size={20} aria-hidden="true" /></button>
      <h2>{tr("Tips")}</h2>
    </header>
    {data?.environment === "TEST" && <p role="status">{tr("Test accounting · unavailable for withdrawal")}</p>}
    <section className="creator-conversation-how" aria-label={tr("How it works")}>
      <h3>{tr("How it works")}</h3>
      <p>{tr("Receive virtual gifts and Stars from your audience. You earn 80% of eligible gift payments, while GPoint retains a 20% platform fee.")}</p>
    </section>
    <section className="creator-conversation-distribution" aria-label={tr("Gift statistics")}>
      <div className="creator-conversation-section-heading"><h3>{tr("Gift statistics")}</h3><span>{tr("This month")}</span></div>
      <div className="creator-conversation-metrics">{metrics.map(({ label, value, stars, accent }) => <article className="creator-conversation-metric" key={label}><span>{tr(label)}</span><strong className={accent ? "is-accent" : undefined}>{value}{stars && <Star className="creator-conversation-stars" size={16} fill="currentColor" aria-hidden="true" />}</strong></article>)}</div>
    </section>
    <section className="creator-conversation-estimate" aria-label={tr("Your earnings this month")}>
      <div><h3>{tr("Your earnings this month")}</h3><span>{tr("Gifts and tips")}</span></div>
      <strong aria-label={tr(data ? "Test gift earnings" : "Gift earnings unavailable")}>{data ? data.thisMonthStars.toLocaleString(getLanguage()) : "—"} <Star className="creator-conversation-stars" size={22} fill="currentColor" aria-hidden="true" /><small>{tr("Stars")}</small></strong>
    </section>
    <section className="creator-conversation-history" aria-label={tr("Received gifts")}>
      <h3>{tr("Received gifts")}</h3>
      {data?.received.length ? data.received.map(gift => <div className="creator-conversation-history-empty" key={gift.id}><span><GiftGlyph id={gift.giftId} size={16} /> {gift.giftName} · {gift.occurredAt ? new Date(gift.occurredAt).toLocaleDateString(getLanguage()) : ""}{gift.status === "REFUNDED" ? " · Refunded" : ""}</span><strong>{gift.amountStars} ★ · {gift.creatorStars}{" "}{tr("earned")}</strong></div>) : <div className="creator-conversation-history-empty"><span>{tr("No gifts received yet")}</span></div>}
    </section>
    <section className="creator-conversation-history" aria-label={tr("Earnings history")}>
      <h3>{tr("Earnings history")}</h3>
      {entries.length ? entries.map(entry => <div className="creator-conversation-history-empty" key={entry.id}><span>{tr(entry.operation === "REVERSAL" ? "Refund" : "Gift")} · {new Date(entry.occurredAt).toLocaleDateString(getLanguage())}</span><strong>{entry.amountStars} ★</strong></div>) : <div className="creator-conversation-history-empty"><span>{tr("No earnings history yet")}</span></div>}
      {tips.hasNextPage && <button type="button" onClick={() => void tips.fetchNextPage()} disabled={tips.isFetchingNextPage}>{tr("Load more")}</button>}
    </section>
  </section>;
}

function CreatorReferralEarningsHistory({ summary }: { summary: CreatorReferralSummary }) {
  const history = useInfiniteQuery({
    queryKey: ['creator-referral-history'],
    queryFn: ({ pageParam }) => creatorReferralHistory(pageParam),
    initialPageParam: undefined as string | undefined,
    initialData: { pages: [{ items: summary.history, nextCursor: summary.historyNextCursor ?? null }], pageParams: [undefined] },
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 30_000,
    retry: false,
  });
  const items = history.data.pages.flatMap(page => page.items);
  return <section className="creator-conversation-history" aria-label={tr("Earnings history")}>
    <h3>{tr("Earnings history")}</h3>
    {items.length ? items.map(h => <div className="creator-conversation-history-empty" key={h.id}><span>{new Date(h.createdAt).toLocaleDateString(getLanguage())}</span><strong>{displayRevenueStars(h.amountNanoStars)} ★</strong></div>) : <div className="creator-conversation-history-empty"><span>{tr("No earnings history yet")}</span></div>}
    {history.isFetchNextPageError && <p role="alert">{tr("Referral history unavailable.")}</p>}
    {history.hasNextPage && <button className="gpoint-button" type="button" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>{tr(history.isFetchingNextPage ? "Loading…" : history.isFetchNextPageError ? "Retry" : "Load more")}</button>}
  </section>;
}

function CreatorReferralsEarningsDetails({ onBack, enabled }: { onBack: () => void; enabled: boolean }) {
  const referral = useQuery({ queryKey: ['creator-referral-summary'], queryFn: creatorReferralSummary, retry: false, enabled });
  const [notice, setNotice] = useState('');
  const link = referral.data?.link;
  const share = async () => { if (!link) return; try { await shareReferral(link); setNotice(''); } catch { setNotice('Sharing is unavailable'); } };
  const metrics = [
    { label: "Invited creators", value: referral.data?.invited.toString() ?? "—" },
    { label: "Active creators", value: referral.data?.active.toString() ?? "—" },
    { label: "Referral link clicks", value: "—" },
    { label: "Commission rate", value: "5%", accent: true },
  ];
  return <section className="creator-conversation-earnings creator-referrals-earnings" aria-label={tr("Creator referral details")}>
    <header className="creator-conversation-heading creator-conversation-earnings-heading">
      <button className="creator-conversation-earnings-back" type="button" onClick={onBack} aria-label={tr("Back to revenue sources")}><ArrowLeft size={20} aria-hidden="true" /></button>
      <h2>{tr("Referrals")}</h2>
    </header>
    <section className="creator-conversation-how" aria-label={tr("How it works")}>
      <h3>{tr("How it works")}</h3>
      <p>{tr("Invite other creators to GPoint and earn 5% of their earnings for the first 12 months. Your rewards are paid by GPoint and do not reduce their income.")}</p>
    </section>
    <section className="creator-referral-link-card" aria-label={tr("Your referral link")}>
      <ReferralLinkField link={link} onNotice={setNotice} unavailable="Referral link unavailable" />
      {notice && <p role="status">{tr(notice)}</p>}
      <div className="creator-referral-link-actions">
        <button type="button" disabled={!link} onClick={() => void share()}><Share2 size={16} aria-hidden="true" />{tr("Share invite link")}</button>
      </div>
    </section>
    <section className="creator-conversation-distribution" aria-label={tr("Referral statistics")}>
      <div className="creator-conversation-section-heading"><h3>{tr("Referral statistics")}</h3>{!referral.data && <span>{tr("This month")}</span>}</div>
      <div className="creator-conversation-metrics">{metrics.map(({ label, value, accent }) => <article className="creator-conversation-metric" key={label}><span>{tr(label)}</span><strong className={accent ? "is-accent" : undefined}>{value}</strong></article>)}</div>
    </section>
    <section className="creator-conversation-estimate" aria-label={tr(referral.data ? "Referral rewards" : "Your earnings this month")}>
      <div><h3>{tr(referral.data ? "Referral rewards" : "Your earnings this month")}</h3><span>{tr(referral.data ? "Total" : "Referral rewards")}</span></div>
      <strong aria-label={tr("Referral rewards")}>{referral.data ? displayRevenueStars(referral.data.earnedNanoStars) : "—"} <Star className="creator-conversation-stars" size={22} fill="currentColor" aria-hidden="true" /><small>{tr("Stars")}</small></strong>
    </section>
    <section className="creator-conversation-history" aria-label={tr("Invited creators")}>
      <h3>{tr("Invited creators")}</h3>
      {referral.data?.creators.length ? referral.data.creators.map(c => <div className="creator-conversation-history-empty" key={c.id}><span>{c.displayName}</span></div>) : <div className="creator-conversation-history-empty"><span>{tr("No invited creators yet")}</span></div>}
    </section>
    {referral.data ? <CreatorReferralEarningsHistory summary={referral.data} /> : <section className="creator-conversation-history" aria-label={tr("Earnings history")}>
      <h3>{tr("Earnings history")}</h3>
      <div className="creator-conversation-history-empty"><span>{tr("No earnings history yet")}</span></div>
    </section>}
  </section>;
}

const EMPTY_GUIDED_PERSONALIZATION: GuidedPersonalization = {
  name: '', age: '', city: '', interests: [], about: '', traits: [], personalityDetails: '',
  tone: '', messageLength: '', emojis: '', communicationDetails: '',
};

function CreatorMyAiPanel({ creatorId, creatorName, avatarUrl, onDirtyChange, onChatActiveChange }: { creatorId: string; creatorName: string; avatarUrl?: string | null; onDirtyChange: (dirty: boolean) => void; onChatActiveChange: (active: boolean) => void }) {
  const queryClient = useQueryClient();
  const personaList = useQuery({ queryKey: ['creator-personas'], queryFn: creatorPersonas });
  const personas = (personaList.data?.items ?? []).filter((persona) => !persona.isTestPersona);
  const [selectedId, setSelectedId] = useState(creatorId);
  const selectedPersona = personas.find((persona) => persona.id === selectedId);
  const [section, setSection] = useState<'About me' | 'Personality' | 'Communication'>('About me');
  const [form, setForm] = useState<GuidedPersonalization>({ ...EMPTY_GUIDED_PERSONALIZATION, name: creatorName });
  const [baseline, setBaseline] = useState('');
  const [interestDraft, setInterestDraft] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [testChatOpen, setTestChatOpen] = useState(false);
  const [dirtyPromptOpen, setDirtyPromptOpen] = useState(false);
  const [openingAfterSave, setOpeningAfterSave] = useState(false);
  const dirty = Boolean(baseline) && JSON.stringify(form) !== baseline;
  const genomeQuery = useQuery({
    queryKey: ['creator-persona-genome', selectedId],
    queryFn: () => creatorPersonaGenome(selectedId),
    enabled: Boolean(selectedId),
    refetchInterval: (query) => query.state.data?.provisioning ? 3000 : false,
    refetchOnWindowFocus: true,
  });
  // Channel connection queues Genome provisioning. Check chat availability only
  // after that job finishes, so an early 409 cannot strand the button.
  const testChatReady = Boolean(selectedId && selectedPersona?.telegramConnected &&
    genomeQuery.data?.provisioned && !genomeQuery.data.provisioning && genomeQuery.data.provisioningAvailable);
  const testChatStatus = useQuery({
    queryKey: ['my-ai-test-chat-status', selectedId],
    queryFn: () => myAiTestChatStatus(selectedId),
    enabled: testChatReady,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const genomeSave = useMutation({
    mutationFn: ({ targetId, value, existingCard }: { targetId: string; value: GuidedPersonalization; existingCard: ErosCharacterCard | null }) =>
      creatorPersonaGenomeUpdate(targetId, createErosCharacterFromGuidedPersonalization(value, existingCard)),
    onSuccess: async (result, variables) => {
      const saved = result?.card ? guidedPersonalizationFromCard(result.card) : variables.value;
      setForm(saved);
      setBaseline(JSON.stringify(saved));
      setSaveMessage(result?.queuedForErosSync ? 'Changes saved.' : 'Changes saved, but Eros could not sync this character.');
      await genomeQuery.refetch();
    },
    onError: () => setSaveMessage("Couldn't save changes. Try again."),
  });

  useEffect(() => {
    const id = selectedPersona?.id ?? creatorId;
    setSelectedId((current) => current || id);
  }, [creatorId, selectedPersona?.id]);

  useEffect(() => {
    if (!genomeQuery.data || dirty) return;
    const next = genomeQuery.data.card
      ? guidedPersonalizationFromCard(genomeQuery.data.card)
      : { ...EMPTY_GUIDED_PERSONALIZATION, name: selectedPersona?.displayName ?? creatorName };
    setForm(next);
    setBaseline(JSON.stringify(next));
    setSaveMessage('');
  }, [genomeQuery.data, selectedId, dirty]);

  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = (patch: Partial<GuidedPersonalization>) => {
    setForm((current) => ({ ...current, ...patch }));
    setSaveMessage('');
  };
  const confirmDiscard = () => !dirty || window.confirm('You have unsaved changes. Leave without saving?');
  const toggleInterest = (interest: string) => {
    const selected = form.interests.some((item) => item.toLocaleLowerCase() === interest.toLocaleLowerCase());
    update({ interests: selected ? form.interests.filter((item) => item.toLocaleLowerCase() !== interest.toLocaleLowerCase()) : [...form.interests, interest] });
  };
  const addInterest = () => {
    const next = interestDraft.trim();
    if (next && !form.interests.some((item) => item.toLocaleLowerCase() === next.toLocaleLowerCase())) update({ interests: [...form.interests, next] });
    setInterestDraft('');
  };
  const save = () => {
    if (genomeQuery.data?.card === undefined || !selectedId) return;
    genomeSave.mutate({ targetId: selectedId, value: form, existingCard: genomeQuery.data.card });
  };

  useEffect(() => { onChatActiveChange(testChatOpen); }, [testChatOpen, onChatActiveChange]);

  const openTestChat = () => {
    if (genomeQuery.data?.provisioning) { setSaveMessage('Updating your AI…'); return; }
    if (dirty) { setDirtyPromptOpen(true); return; }
    setTestChatOpen(true);
  };

  const saveAndOpenTestChat = async () => {
    if (!selectedId || !genomeQuery.data?.card) return;
    setOpeningAfterSave(true);
    try {
      const saved = await genomeSave.mutateAsync({ targetId: selectedId, value: form, existingCard: genomeQuery.data.card });
      if (!saved?.queuedForErosSync) { setSaveMessage('Your AI could not be updated yet. Try again shortly.'); return; }
      setSaveMessage('Updating your AI…');
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const fresh = await creatorPersonaGenome(selectedId);
        queryClient.setQueryData(['creator-persona-genome', selectedId], fresh);
        if (fresh.provisioned && !fresh.provisioning && fresh.provisioningAvailable) {
          setDirtyPromptOpen(false);
          setTestChatOpen(true);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      setSaveMessage('Your AI is still updating. Try again when syncing is complete.');
    } catch { setSaveMessage("Couldn't confirm the updated AI yet. Try again."); }
    finally { setOpeningAfterSave(false); }
  };

  if (testChatOpen) return <Suspense fallback={<div className="my-ai-test-chat-state" role="status">{tr("Opening your test chat…")}</div>}><MyAiTestChatUI creatorId={selectedId} creatorName={selectedPersona?.displayName ?? creatorName} avatarUrl={avatarUrl} onBack={() => setTestChatOpen(false)} onEdit={() => setTestChatOpen(false)} /></Suspense>;

  return <section className="dashboard-section creator-my-ai" aria-label={tr("My AI personalization")}>
    <header className="creator-my-ai-heading">
      <SectionEyebrow>{tr("MY AI")}</SectionEyebrow>
      <h2>{tr("Personalize your AI")}</h2>
      <p>{tr("Help your AI get to know you and communicate in your style.")}</p>
    </header>
    <section className="creator-my-ai-test-card" aria-label={tr("Test your AI")}>
      <span className="creator-my-ai-test-icon"><MessageCircle size={20} aria-hidden="true" /></span>
      <div className="creator-my-ai-test-copy"><strong>{tr("Test your AI")}</strong><span>{tr("See how your AI talks to your subscribers.")}</span></div>
      <button type="button" className="creator-my-ai-test-button" onClick={openTestChat} disabled={!testChatReady || !testChatStatus.data?.enabled || openingAfterSave}>
        {openingAfterSave ? 'Updating your AI…' : testChatStatus.data?.started ? 'Continue test chat' : 'Start test chat'}
      </button>
      {testChatStatus.isError && <p className="creator-my-ai-test-status" role="status">{tr("Test chat is temporarily unavailable.")}</p>}
      {testChatStatus.data && !testChatStatus.data.enabled && <p className="creator-my-ai-test-status" role="status">{tr("Test chat is not available right now.")}</p>}
      {genomeQuery.data?.provisioning && <p className="creator-my-ai-test-status" role="status">{tr("Updating your AI…")}</p>}
      {saveMessage && !dirty && <p className="creator-my-ai-test-status" role="status">{saveMessage}</p>}
    </section>
    <BaseDialog.Root open={dirtyPromptOpen} onOpenChange={setDirtyPromptOpen}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="gpoint-dialog-backdrop" />
        <BaseDialog.Viewport className="gpoint-dialog-viewport">
          <BaseDialog.Popup className="gpoint-dialog-popup my-ai-test-chat-dirty-dialog">
            <BaseDialog.Title className="gpoint-dialog-title">{tr("Save your personalization first?")}</BaseDialog.Title>
            <BaseDialog.Description className="gpoint-dialog-description">{tr("Your test chat uses the last personalization successfully synced to Eros.")}</BaseDialog.Description>
            {openingAfterSave && <p role="status">{tr("Updating your AI…")}</p>}
            {saveMessage && <p role="status">{saveMessage}</p>}
            <div className="gpoint-dialog-actions my-ai-test-chat-dirty-actions">
              <button type="button" className="gpoint-dialog-button" onClick={() => setDirtyPromptOpen(false)}>{tr("Cancel")}</button>
              <button type="button" className="gpoint-dialog-button" disabled={openingAfterSave} onClick={() => { setDirtyPromptOpen(false); setTestChatOpen(true); }}>{tr("Continue with saved settings")}</button>
              <button type="button" className="gpoint-dialog-button danger-confirm" disabled={openingAfterSave || !form.name.trim()} onClick={() => void saveAndOpenTestChat()}>{openingAfterSave ? 'Updating…' : 'Save and continue'}</button>
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
    {personas.length > 1 && <SelectField label="AI character" value={selectedId} options={personas.map((persona) => ({ value: persona.id, label: persona.displayName }))} onChange={(value) => { if (value !== selectedId && confirmDiscard()) { setSelectedId(value); setForm({ ...EMPTY_GUIDED_PERSONALIZATION, name: personas.find((persona) => persona.id === value)?.displayName ?? '' }); setBaseline(''); } }} />}
    {personaList.isError && <p className="dashboard-error" role="alert">{tr("Couldn't load your AI characters.")}</p>}
    {genomeQuery.isLoading && <p className="creator-my-ai-state" role="status">{tr("Loading your personalization…")}</p>}
    {genomeQuery.isError && <div className="creator-my-ai-error" role="alert"><p>{tr("Your personalization is temporarily unavailable.")}</p><button type="button" className="creator-my-ai-secondary" onClick={() => void genomeQuery.refetch()}>{tr("Try again")}</button></div>}
    {genomeQuery.data && <>
      <div className="creator-my-ai-sections" role="tablist" aria-label={tr("Personalization sections")}>
        {(['About me', 'Personality', 'Communication'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={section === item} className={section === item ? 'is-selected' : ''} onClick={() => setSection(item)}>{item}</button>)}
      </div>
      <div className="creator-my-ai-panel" role="tabpanel" aria-labelledby={`creator-my-ai-${section.toLowerCase().replaceAll(' ', '-')}`}>
        {section === 'About me' && <div className="creator-my-ai-section">
          <div><h3 id="creator-my-ai-about-me">{tr("Tell us about yourself")}</h3><p>{tr("Your AI will use these details when talking to your subscribers.")}</p></div>
          <label className="dashboard-field">{tr("Name")}<input aria-label={tr("Name")} value={form.name} disabled={Boolean(selectedPersona?.telegramConnected)} onChange={(event) => update({ name: event.target.value })} />{selectedPersona?.telegramConnected && <small className="creator-my-ai-field-note">{tr("Synced from your connected Telegram channel.")}</small>}</label>
          <div className="creator-my-ai-inline-fields">
            <label className="dashboard-field">{tr("Age (optional)")}<input aria-label={tr("Age (optional)")} inputMode="numeric" value={form.age} onChange={(event) => update({ age: event.target.value.replace(/[^0-9]/g, '') })} /></label>
            <label className="dashboard-field">{tr("City (optional)")}<input aria-label={tr("City (optional)")} value={form.city} onChange={(event) => update({ city: event.target.value })} /></label>
          </div>
          <div className="creator-my-ai-field"><div className="creator-my-ai-label">{tr("What are you interested in?")}</div><p>{tr("Select as many as you like.")}</p>
            <div className="creator-my-ai-chips" role="group" aria-label={tr("Interests")}>
              {[...GUIDED_PERSONALIZATION_INTERESTS, ...form.interests.filter((item) => !(GUIDED_PERSONALIZATION_INTERESTS as readonly string[]).some((preset) => preset.toLowerCase() === item.toLowerCase()))].map((item) => {
                const active = form.interests.some((selected) => selected.toLowerCase() === item.toLowerCase());
                return <button type="button" className={`creator-my-ai-chip${active ? ' is-selected' : ''}`} aria-pressed={active} key={item} onClick={() => toggleInterest(item)}>{active && <Check size={14} aria-hidden="true" />}{item}</button>;
              })}
            </div>
            <div className="creator-my-ai-add-interest"><label className="sr-only" htmlFor="creator-my-ai-custom-interest">{tr("Add your own interest")}</label><input id="creator-my-ai-custom-interest" value={interestDraft} onChange={(event) => setInterestDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addInterest(); } }} placeholder={tr("Add your own interest")} /><button type="button" aria-label={tr("Add interest")} onClick={addInterest} disabled={!interestDraft.trim()}><Plus size={18} /></button></div>
          </div>
          <label className="dashboard-field">{tr("Anything else about you?")}<textarea rows={4} value={form.about} onChange={(event) => update({ about: event.target.value })} placeholder={tr("For example: I love evening walks, Italian food and spending weekends by the sea.")} /><small className="creator-my-ai-field-note">{tr("Optional. Only share details you're comfortable with your AI using in conversations.")}</small></label>
          <div className="creator-my-ai-actions"><span /> <button type="button" className="dashboard-primary" onClick={() => setSection('Personality')}>{tr("Continue")}</button></div>
        </div>}
        {section === 'Personality' && <div className="creator-my-ai-section">
          <div><h3 id="creator-my-ai-personality">{tr("What are you like?")}</h3><p>{tr("Choose the qualities that best describe your personality.")}</p></div>
          <div className="creator-my-ai-chips" role="group" aria-label={tr("Personality traits")}>
            {[...GUIDED_PERSONALITY_TRAITS, ...form.traits.filter((item) => !(GUIDED_PERSONALITY_TRAITS as readonly string[]).some((preset) => preset.toLowerCase() === item.toLowerCase()))].map((item) => {
              const active = form.traits.some((selected) => selected.toLowerCase() === item.toLowerCase());
              return <button type="button" className={`creator-my-ai-chip${active ? ' is-selected' : ''}`} aria-pressed={active} key={item} onClick={() => update({ traits: active ? form.traits.filter((selected) => selected.toLowerCase() !== item.toLowerCase()) : [...form.traits, item] })}>{active && <Check size={14} aria-hidden="true" />}{item}</button>;
            })}
          </div>
          <label className="dashboard-field">{tr("Anything else about your personality?")}<textarea rows={4} value={form.personalityDetails} onChange={(event) => update({ personalityDetails: event.target.value })} placeholder={tr("For example: I'm a little shy at first, but I love making people laugh.")} /></label>
          <div className="creator-my-ai-actions"><button type="button" className="creator-my-ai-secondary" onClick={() => setSection('About me')}>{tr("Back")}</button><button type="button" className="dashboard-primary" onClick={() => setSection('Communication')}>{tr("Continue")}</button></div>
        </div>}
        {section === 'Communication' && <div className="creator-my-ai-section">
          <div><h3 id="creator-my-ai-communication">{tr("How do you usually chat?")}</h3><p>{tr("Customize how your AI writes messages.")}</p></div>
          <div className="creator-my-ai-field"><div className="creator-my-ai-label">{tr("Tone of voice")}</div><div className="creator-my-ai-chips" role="group" aria-label={tr("Tone of voice")}>{([['casual', 'Casual'], ['warm', 'Warm & caring'], ['playful', 'Playful'], ['romantic', 'Romantic'], ['confident', 'Confident']] as const).map(([value, label]) => <button key={value} type="button" className={`creator-my-ai-chip${form.tone === value ? ' is-selected' : ''}`} aria-pressed={form.tone === value} onClick={() => update({ tone: form.tone === value ? '' : value })}>{form.tone === value && <Check size={14} aria-hidden="true" />}{label}</button>)}</div></div>
          <div className="creator-my-ai-field"><div className="creator-my-ai-label">{tr("Message length")}</div><div className="creator-my-ai-segmented" role="group" aria-label={tr("Message length")}>{([['short', 'Short'], ['balanced', 'Balanced'], ['detailed', 'Detailed']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={form.messageLength === value} className={form.messageLength === value ? 'is-selected' : ''} onClick={() => update({ messageLength: form.messageLength === value ? '' : value })}>{tr(label)}</button>)}</div></div>
          <div className="creator-my-ai-field"><div className="creator-my-ai-label">{tr("Do you use emojis?")}</div><div className="creator-my-ai-segmented" role="group" aria-label={tr("Do you use emojis?")}>{([['rarely', 'Rarely'], ['sometimes', 'Sometimes'], ['often', 'Often']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={form.emojis === value} className={form.emojis === value ? 'is-selected' : ''} onClick={() => update({ emojis: form.emojis === value ? '' : value })}>{tr(label)}</button>)}</div></div>
          <label className="dashboard-field">{tr("Anything else about your style?")}<textarea rows={4} value={form.communicationDetails} onChange={(event) => update({ communicationDetails: event.target.value })} placeholder={tr("For example: I like jokes and informal conversations.")} /></label>
          <p className="creator-my-ai-field-note">{tr("These preferences guide your AI's style; they don't guarantee exact wording.")}</p>
          <div className="creator-my-ai-actions"><button type="button" className="creator-my-ai-secondary" onClick={() => setSection('Personality')}>{tr("Back")}</button><button type="button" className="dashboard-primary" disabled={genomeSave.isPending || !dirty || !form.name.trim()} onClick={save}><Save size={15} />{genomeSave.isPending ? 'Saving…' : 'Save personalization'}</button></div>
          <div className="creator-my-ai-feedback" aria-live="polite">{genomeSave.isPending ? 'Saving…' : saveMessage || (!genomeQuery.data.provisioningAvailable ? 'Eros sync is unavailable for this character.' : genomeQuery.data.provisioning ? 'Updating your AI…' : genomeQuery.data.provisioned ? 'Ready' : '')}</div>
          {genomeSave.isError && <p className="dashboard-error" role="alert">{tr("Couldn't save changes. Try again.")}</p>}
        </div>}
      </div>
    </>}
  </section>;
}

export function CreatorWorkspaceDashboard({ openProfile }: { openProfile: (slug: string) => void }) {
  return <GPointToastProvider><CreatorWorkspaceDashboardContent openProfile={openProfile} /></GPointToastProvider>;
}

function CreatorWorkspaceDashboardContent({ openProfile }: { openProfile: (slug: string) => void }) {
  const toast = useGPointToast();
  const [tab, setTab] = useState("Overview");
  const [myAiDirty, setMyAiDirty] = useState(false);
  const [myAiChatActive, setMyAiChatActive] = useState(false);
  const changeDashboardTab = (next: string) => {
    if (tab === 'My AI' && next !== tab && myAiDirty && !window.confirm('You have unsaved changes. Leave without saving?')) return;
    if (next !== tab) setMyAiDirty(false);
    setTab(next);
  };
  const q = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe });
  const dashboard = useQuery({ queryKey: ["creator-dashboard"], queryFn: creatorDashboard });
  const creatorChannel = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const analytics = useQuery({ queryKey: ["creator-analytics"], queryFn: creatorAnalytics, enabled: tab === "Overview" });
  if (q.isLoading) return <div className="empty">{tr("Loading creator workspace…")}</div>;
  const creator = q.data?.creator;
  if (!creator) return <div className="empty">{tr("Creator workspace unavailable.")}</div>;
  return (
    <section className={`creator-workspace creator-dashboard${creatorDashboardVisualFixture ? " visual-fixture" : ""}${tab === "Messages" ? " creator-messages-active" : ""}${myAiChatActive ? " my-ai-test-chat-active" : ""}`} aria-label={tr("Creator Dashboard")}>
      <Tabs items={['Overview', 'Earnings', 'Content', 'Messages', 'My AI', 'Settings']} active={tab} onChange={changeDashboardTab} className="content-tabs creator-dashboard-tabs">
      {tab === 'Overview' && <>
        <section className="creator-dashboard-profile-row" aria-label={tr("Creator profile")}>
          <div className="creator-dashboard-profile-avatar"><AvatarImage src={creatorChannelAvatarSource({ channelAvatarUrl: creatorChannel.data?.avatarUrl ?? null })} name={creator.displayName} imageClassName="creator-dashboard-profile-image" fallbackClassName="creator-dashboard-profile-fallback" alt="" /></div>
          <div className="creator-dashboard-profile-copy"><strong>{creator.displayName}</strong><span className={creatorChannel.data?.status === "CONNECTED" ? "is-connected" : "is-neutral"}>{creatorChannel.isLoading ? "Checking Telegram connection…" : creatorChannel.isError ? "Telegram status unavailable" : creatorChannel.data?.status === "CONNECTED" ? <><Check size={16} aria-hidden="true" />{tr("Telegram connected")}</> : tr("Telegram not connected")}</span></div>
          {creator.slug && <a className="creator-dashboard-view-profile" href={miniAppModelProfilePath(creator.slug)} onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            openProfile(creator.slug);
          }}><Eye size={18} aria-hidden="true" />{tr("View profile")}</a>}
        </section>
        <CreatorDashboardSummary data={dashboard.data?.stats} analytics={analytics.data} isLoading={dashboard.isLoading || analytics.isLoading} isError={dashboard.isError || analytics.isError} />
        <CreatorImportControls />
      </>}
      {tab === 'Messages' && <Suspense fallback={<div className="creator-messages-state" role="status">{tr("Loading messages…")}</div>}><CreatorMessagesPanel /></Suspense>}
      {tab === 'Earnings' && <CreatorEarningsPanel />}
      {tab === 'Settings' && <TelegramChannelControls />}
      {tab === 'My AI' && <CreatorMyAiPanel creatorId={creator.id} creatorName={creator.displayName} avatarUrl={creator.avatarUrl ?? creator.photoUrl ?? creator.avatarReadUrl ?? null} onDirtyChange={setMyAiDirty} onChatActiveChange={setMyAiChatActive} />}
      {tab === 'Content' && <CreatorContentManager onSettings={() => changeDashboardTab("Settings")} />}
      </Tabs>
    </section>
  );
}
