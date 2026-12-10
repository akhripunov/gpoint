import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { ChangeEvent, lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  adminCreators,
  adminModerateCreator,
  adminModeratePost,
  adminModerateVip,
  adminPosts,
  adminVip,
  apiBase,
  creatorAnalytics,
  creatorEarnings,
  creatorDashboard,
  creatorImportedContent,
  creatorImportedContentHide,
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
  creatorReelCreate,
  creatorReels,
  creatorSubmit,
  creatorVip,
  creatorVipUpdate,
  disconnectTelegramChannel,
  getToken,
  mediaUrl,
  prepareCreatorChannelSelection,
  prepareCreatorChannelReverification,
  creatorChannelSelectionStatus,
  requestCreatorTelegramChannel,
  telegramChannel,
  updateTelegramChannel,
} from "./api/client";
import {
  Check,
  CheckCircle2,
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
  Gift,
  Info,
  ReceiptText,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Star,
  Video,
  Unplug,
  UserRound,
  Users,
  WalletCards,
} from "lucide-react";
import { modelProfilePath } from "./model-routing.js";
import {
  AlertConfirmation,
  AvatarImage,
  GPointToastProvider,
  GPointSwitch,
  ImportSettingsCard,
  SelectField,
  SectionEyebrow,
  StatusBadge as DesignStatusBadge,
  Tabs,
  TelegramChannelCard,
  GPointMenu,
  useGPointToast,
} from "./ui";
import { createErosCharacterFromAuthoring, personaGenomeAuthoringFromCard, EROS_GENOME_CHOICE_VALUES, EROS_GENOME_SPECIES, type ErosCharacterCard, type PersonaGenomeAuthoring } from "../../../packages/contracts/src/persona-genome.js";
const CreatorMessagesPanel = lazy(() => import("./creator-messages-ui.js").then((module) => ({ default: module.CreatorMessagesPanel })));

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
            {x.kind} · {Math.round(x.fileSize / 1024)}KB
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
  if (q.isLoading) return <div className="empty">Loading…</div>;
  const c = q.data?.creator;
  if (!c)
    return (
      <section className="account">
        <h1>Become a Creator</h1>
        <input
          aria-label="Display name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Slug"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <textarea
          aria-label="Bio"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />
        <button
          className="primary"
          disabled={!name || !slug}
          onClick={() => save.mutate()}
        >
          Save Draft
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
      <p className="eyebrow">CREATOR PLATFORM</p>
      <h1>Creator Dashboard</h1>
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
            aria-label="Display name"
            value={name || c.displayName}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            aria-label="Slug"
            value={slug || c.slug}
            onChange={(e) => setSlug(e.target.value)}
          />
          <textarea
            aria-label="Bio"
            value={bio || c.bio}
            onChange={(e) => setBio(e.target.value)}
          />
          <p>Avatar</p>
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
          <p>Cover</p>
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
          >
            Save Draft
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
            aria-label="Post caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          <button
            className="primary"
            disabled={!caption || !assets.length}
            onClick={() => post.mutate()}
          >
            Save Draft
          </button>
          {posts.data?.items?.map((p: any) => (
            <article key={p.id}>
              <p>
                {p.status} {p.moderationReason}
              </p>
              {p.status === "REJECTED" && (
                <button onClick={() => resubmitPost(p)}>
                  Edit &amp; Resubmit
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
                >
                  Submit for Moderation
                </button>
              )}
            </article>
          ))}
        </div>
      )}
      {tab === "Reels" && (
        <div className="empty">
          <h3>Reel editor</h3>
          <MediaUpload kind="IMAGE" onReady={setReel} />
          <MediaUpload kind="VIDEO" onReady={setReel} />
          <Library onSelect={setReel} />
          <Preview asset={reel} />
          <textarea
            aria-label="Reel caption"
            value={reelCaption}
            onChange={(e) => setReelCaption(e.target.value)}
          />
          <button
            className="primary"
            disabled={!reel}
            onClick={() => reelSave.mutate()}
          >
            Save Draft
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
            aria-label="VIP title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            aria-label="Affiliate URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            className="primary"
            disabled={!title || !url}
            onClick={() => vip.mutate()}
          >
            Save / Submit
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
      adminModeratePost(id, action, reason),
    onSuccess: () => p.refetch(),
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
      <h1>Moderation</h1>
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
        aria-label="Moderation reason"
        placeholder="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {tab === "Creators" &&
        q.data?.map((c: any) => (
          <article className="vip-card" key={c.id}>
            <h3>
              {c.displayName} · {c.profile?.status}
            </h3>
            <button onClick={() => act(cm, c.id, "APPROVE")}>Approve</button>
            <button onClick={() => act(cm, c.id, "REJECT")}>Reject</button>
          </article>
        ))}
      {tab === "Content" &&
        p.data?.map((x: any) => (
          <article className="vip-card" key={x.id}>
            <h3>
              {x.creator?.displayName} · {x.status}
            </h3>
            <p>
              {x.source === "TELEGRAM_CHANNEL" ? "TELEGRAM_CHANNEL" : "GPOINT"}{" "}
              · {x.type} · {x.sanitizedText || x.caption} · safety:{" "}
              {x.safetyClassification || "UNKNOWN"} ·{" "}
              {x.moderationReason || x.safetyReason || x.ingestStatus || ""}
            </p>
            {x.media?.map((m: any) => (
              <Preview
                key={m.mediaAssetId}
                asset={{ id: m.mediaAssetId, kind: m.media.kind }}
                admin
              />
            ))}
            <button onClick={() => act(pm, x.id, "APPROVE")}>Approve</button>
            <button onClick={() => act(pm, x.id, "REJECT")}>Reject</button>
            <button onClick={() => act(pm, x.id, "HIDE")}>Hide</button>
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
            <button onClick={() => act(vm, x.id, "APPROVE")}>Approve</button>
            <button onClick={() => act(vm, x.id, "REJECT")}>Reject</button>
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
          >
            Retry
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
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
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
  importMode: "AUTO",
  importHashtag: null,
  lastSuccessfulIngestAt: "2026-09-18T16:54:00.000Z",
  lastSync: "18 Sep, 16:54",
  lastError: null,
};

export function TelegramChannelControls() {
  const q = useQuery({
    queryKey: ["telegram-channel"],
    queryFn: telegramChannel,
  });
  const c = creatorDashboardVisualFixture ? visualFixtureChannel : q.data;
  const connected = c?.status === "CONNECTED";
  if (q.isLoading) return <div className="dashboard-skeleton" aria-label="Loading channel" />;
  if (!c || !connected)
    return (
      <section className="dashboard-section dashboard-channel-panel">
        <SectionEyebrow>MY TELEGRAM CHANNEL</SectionEyebrow>
        <div className="dashboard-empty-card">
          <div className="dashboard-icon-circle"><Import size={20} /></div>
          <div>
            <h2>Connect Telegram Channel</h2>
            <p className="profile-bio">
          Select any Telegram channel where you are an administrator. GPoint
          verifies the channel and its own posting permission after selection.
            </p>
          </div>
          <CreatorChannelSelectionAction onSuccess={() => q.refetch()} />
        </div>
      </section>
    );
  return (
    <section className="dashboard-section dashboard-channel-panel" aria-label="Telegram channel">
      <SectionEyebrow>MY TELEGRAM CHANNEL</SectionEyebrow>
      <TelegramChannelCard status="Connected" title={c.title || c.username || "Telegram channel"} subtitle={c.username ? `@${String(c.username).replace(/^@/, "")}` : "Telegram channel"} avatarUrl={c.avatarUrl ?? c.photoUrl ?? c.avatarReadUrl ?? null} icon={<Send size={30} />} lastSync={creatorDashboardVisualFixture ? c.lastSync : formatDashboardDate(c.lastSuccessfulIngestAt)} />
      {c.lastError && <p className="dashboard-error" role="alert">{c.lastError}</p>}
      {!creatorDashboardVisualFixture && <CreatorReverifyAction onSuccess={() => q.refetch()} />}
    </section>
  );
}

function CreatorChannelSelectionAction({ onSuccess }: { onSuccess: () => void }) {
  const prepared = useQuery({
    queryKey: ["creator-channel-selection-prepare"],
    queryFn: prepareCreatorChannelSelection,
    enabled: !creatorDashboardVisualFixture,
    staleTime: 8 * 60_000,
    retry: false,
  });
  const [state, setState] = useState<"READY" | "REQUESTING" | "VERIFYING" | "FAILED">("READY");
  const [message, setMessage] = useState("");
  const waitForConnection = async (challengeId: string) => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const result = await creatorChannelSelectionStatus(challengeId);
      if (result.status === "CONNECTED") return;
      if (result.status === "FAILED") throw new Error(result.message || "Could not verify the connection.");
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
    throw new Error("Could not verify the connection yet.");
  };
  const select = async () => {
    if (!prepared.data) return;
    setMessage("");
    setState("REQUESTING");
    try {
      const sent = await requestCreatorTelegramChannel(prepared.data.requestId);
      if (!sent) throw new Error("Telegram channel selection was cancelled.");
      setState("VERIFYING");
      await waitForConnection(prepared.data.challengeId);
      setState("READY");
      onSuccess();
      window.dispatchEvent(new CustomEvent("gpoint:creator-connected"));
    } catch (error) {
      setState("FAILED");
      setMessage(error instanceof Error ? error.message : "Could not connect Telegram channel.");
      prepared.refetch();
    }
  };
  return (
    <>
      <button className="primary dashboard-primary" disabled={!prepared.data || prepared.isFetching || state === "REQUESTING" || state === "VERIFYING"} onClick={select}>
        {state === "REQUESTING" ? "Opening Telegram…" : state === "VERIFYING" ? "Verifying connection…" : "Select Telegram Channel"}
      </button>
      {message && <p role="alert">{message}</p>}
    </>
  );
}

function CreatorReverifyAction({ onSuccess }: { onSuccess: () => void }) {
  const prepared = useQuery({
    queryKey: ["creator-channel-reverify-prepare"],
    queryFn: prepareCreatorChannelReverification,
    enabled: !creatorDashboardVisualFixture,
    staleTime: 8 * 60_000,
    retry: false,
  });
  const [state, setState] = useState<"READY" | "REQUESTING" | "VERIFYING" | "DONE" | "FAILED">("READY");
  const [message, setMessage] = useState("");
  const waitForConnection = async (challengeId: string) => {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const result = await creatorChannelSelectionStatus(challengeId);
      if (result.status === "CONNECTED") return;
      if (result.status === "FAILED") throw new Error(result.message || "Could not verify the connection.");
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
    throw new Error("Could not verify the connection yet.");
  };
  const reverify = async () => {
    if (!prepared.data) return;
    setMessage("");
    setState("REQUESTING");
    try {
      const sent = await requestCreatorTelegramChannel(prepared.data.requestId);
      if (!sent) throw new Error("Telegram channel selection was cancelled.");
      setState("VERIFYING");
      await waitForConnection(prepared.data.challengeId);
      setState("DONE");
      onSuccess();
      window.dispatchEvent(new CustomEvent("gpoint:creator-connected"));
    } catch (error) {
      setState("FAILED");
      setMessage(error instanceof Error ? error.message : "Could not re-verify the connection.");
      prepared.refetch();
    }
  };
  return <div className="reverify-control">
    <button className="dashboard-secondary" disabled={!prepared.data || prepared.isFetching || state === "REQUESTING" || state === "VERIFYING"} onClick={reverify}>
      {state === "REQUESTING" ? "Opening Telegram…" : state === "VERIFYING" ? "Verifying connection…" : "Re-verify connection"}
    </button>
    {state === "DONE" && <p className="save-confirm" role="status">Connection verified.</p>}
    {prepared.error && <p className="dashboard-error" role="alert">Could not prepare verification. Try again.</p>}
    {message && <p className="dashboard-error" role="alert">{message}</p>}
  </div>;
}

export function TelegramImportSettings() {
  const q = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const [mode, setMode] = useState<"AUTO" | "HASHTAG" | "MANUAL">("AUTO");
  const [hashtag, setHashtag] = useState("gpoint");
  const [saved, setSaved] = useState(false);
  const update = useMutation({ mutationFn: () => updateTelegramChannel({ importMode: mode, importHashtag: hashtag }), onSuccess: () => { setSaved(true); q.refetch(); } });
  const disconnect = useMutation({ mutationFn: disconnectTelegramChannel, onSuccess: () => q.refetch() });
  const c = creatorDashboardVisualFixture ? visualFixtureChannel : q.data;
  useEffect(() => {
    if (c) { setMode(c.importMode as "AUTO" | "HASHTAG" | "MANUAL"); setHashtag(c.importHashtag || "gpoint"); }
  }, [c?.id, c?.importMode, c?.importHashtag]);
  if (q.isLoading || !c || c.status !== "CONNECTED") return null;
  const dirty = mode !== c.importMode || hashtag !== (c.importHashtag || "gpoint");
  return (
    <section className="dashboard-section dashboard-import-settings">
      <SectionEyebrow>IMPORT SETTINGS</SectionEyebrow>
      <ImportSettingsCard><div className="settings-card">
        <div className="settings-card-icon-zone"><div className="dashboard-icon-circle"><Settings size={20} /></div></div>
        <div className="settings-card-text-zone"><h3>Import mode</h3><p className="field-hint">{mode === "AUTO" ? "New posts will import automatically from your Telegram channel." : mode === "HASHTAG" ? "Only posts with this hashtag will be imported." : "Choose imported posts manually from your connected channel."}</p></div>
        <SelectField label="Import mode" labelClassName="sr-only" className="settings-card-select-zone" triggerClassName="settings-import-select" value={mode} options={[{ value: "AUTO", label: "Auto" }, { value: "HASHTAG", label: "Hashtag" }, { value: "MANUAL", label: "Manual" }]} onChange={(value) => { setMode(value as "AUTO" | "HASHTAG" | "MANUAL"); setSaved(false); }} />
        {mode === "HASHTAG" && <label className="dashboard-field">Hashtag<input aria-label="Import hashtag" value={hashtag} onChange={(e) => { setHashtag(e.target.value); setSaved(false); }} placeholder="gpoint" /></label>}
        <div className="settings-actions"><button className="dashboard-primary" disabled={!dirty || update.isPending} onClick={() => update.mutate()}><Save size={15} />{update.isPending ? "Saving…" : "Save settings"}</button>{saved && <span className="save-confirm" role="status"><Check size={14} /> Saved</span>}</div>
      </div></ImportSettingsCard>
      <div className="danger-zone"><AlertConfirmation trigger={<><Unplug size={15} aria-hidden="true" /> Disconnect channel</>} title="Disconnect this channel?" description="Future sync will stop. Historical GPoint posts remain." confirmLabel="Disconnect" onConfirm={() => disconnect.mutate()} pending={disconnect.isPending} /></div>
    </section>
  );
}

function CreatorImportToggle() {
  const channelQuery = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const channel = channelQuery.data;
  const update = useMutation({
    mutationFn: (enabled: boolean) => updateTelegramChannel({ importPaused: !enabled }),
    onSuccess: () => channelQuery.refetch(),
  });
  const connected = channel?.status === "CONNECTED";
  const enabled = channel?.importPaused !== true;
  return <section className="creator-dashboard-control-card creator-dashboard-import-card" aria-label="Telegram import controls">
    <span className="creator-dashboard-control-icon"><Import size={23} aria-hidden="true" /></span>
    <div className="creator-dashboard-control-copy">
      <strong>Import from Telegram</strong>
      <span>{connected ? enabled ? `Import active · ${channel?.importMode === "HASHTAG" ? "Hashtag filter" : channel?.importMode === "MANUAL" ? "Manual review" : "Auto"}` : `Import paused · ${channel?.importMode ?? "Auto"} mode saved` : "Connect Telegram to import posts"}</span>
      {update.isError && <span className="dashboard-error" role="alert">Import setting could not be saved.</span>}
    </div>
    <GPointSwitch
      label="Telegram import"
      labelVisible={false}
      checked={Boolean(connected && enabled)}
      disabled={!connected || channelQuery.isLoading || update.isPending}
      onCheckedChange={(next) => update.mutate(next)}
    />
  </section>;
}

function dashboardMetric(value: unknown, loading: boolean, failed: boolean) {
  if (loading) return "…";
  if (failed || typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return new Intl.NumberFormat().format(value);
}

function CreatorDashboardSummary({ data, analytics, isLoading, isError }: { data?: any; analytics?: any; isLoading: boolean; isError: boolean }) {
  const metrics = [
    { label: "Followers", value: analytics?.followers ?? data?.followersCount, icon: <Heart size={22} fill="currentColor" strokeWidth={0} /> },
    { label: "Profile views", value: analytics?.profileViews, icon: <BarChart3 size={22} /> },
    { label: "Active chats", value: analytics?.activeChats, icon: <MessageCircle size={22} /> },
  ];
  return <section className="creator-dashboard-summary" aria-label="Creator analytics overview">
    <section className="creator-dashboard-summary-hero creator-dashboard-earnings-unavailable" aria-label="Earnings availability">
      <p>EARNINGS THIS MONTH</p>
      <strong aria-label="Earnings unavailable">— <Star className="creator-dashboard-earnings-star" size={27} fill="currentColor" aria-hidden="true" /></strong>
      <span className="creator-dashboard-summary-caption">Available balance unavailable</span>
      <WalletCards size={29} aria-hidden="true" />
    </section>
    <div className="creator-dashboard-metric-grid">{metrics.map((metric) => <article className="creator-dashboard-metric-card" key={metric.label}><div className="creator-dashboard-metric-main"><span className="creator-dashboard-metric-icon">{metric.icon}</span>{metric.label === "Active chats" && typeof metric.value === "number" && metric.value > 0 && <span className="creator-dashboard-active-dot" aria-hidden="true" />}<strong>{dashboardMetric(metric.value, isLoading, isError)}</strong></div><span className="creator-dashboard-metric-label">{metric.label}</span></article>)}</div>
    {isError && <p className="dashboard-error" role="alert">Analytics are temporarily unavailable.</p>}
  </section>;
}

function CreatorRecentActivity({ posts, isLoading, isError }: { posts?: any[]; isLoading: boolean; isError: boolean }) {
  const recentPosts = posts?.slice(0, 3) ?? [];
  return <section className="dashboard-section creator-dashboard-recent-activity" aria-label="Recent posts"><SectionEyebrow>RECENT POSTS</SectionEyebrow>
    {isLoading && <p aria-label="Loading recent posts">Loading recent posts…</p>}
    {isError && <p className="dashboard-error" role="alert">Recent posts are temporarily unavailable.</p>}
    {!isLoading && !isError && recentPosts.length > 0 && <div className="creator-dashboard-activity-list">{recentPosts.map((post) => <article className="creator-dashboard-activity-row" key={post.id}><span aria-hidden="true"><FileText size={17} /></span><div><strong>{post.caption?.trim() || "Creator post"}</strong><small>Creator content</small></div><time>{formatDashboardDate(post.createdAt)}</time></article>)}</div>}
    {!isLoading && !isError && recentPosts.length === 0 && <div className="dashboard-empty-card"><FileText size={19} /><p>No posts yet.</p></div>}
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
        <h2>Create a post</h2>
        <MediaUpload kind="IMAGE" onReady={(asset) => setAssets((current) => [...current, asset])} />
        <Library kind="IMAGE" onSelect={(asset) => setAssets((current) => [...current, asset])} />
        {assets.length > 0 && <div className="creator-content-selected">{assets.map((asset) => <Preview key={asset.id} asset={asset} />)}</div>}
        <label className="dashboard-field">Caption<textarea aria-label="Post caption" rows={3} value={caption} onChange={(event) => setCaption(event.target.value)} /></label>
        {createPost.isError && <p className="dashboard-error" role="alert">The post could not be saved. Try again.</p>}
        <button className="dashboard-primary" disabled={!caption.trim() || assets.length === 0 || createPost.isPending} onClick={() => createPost.mutate()}><Save size={15} />{createPost.isPending ? "Saving…" : "Save draft"}</button>
      </div>
      <div className="creator-content-list"><h2>Posts</h2>
        {posts.isLoading && <p>Loading posts…</p>}
        {posts.isError && <p className="dashboard-error" role="alert">Posts are temporarily unavailable.</p>}
        {!posts.isLoading && !posts.isError && (posts.data?.items?.length ? posts.data.items.map((post: any) => <article className="creator-content-row" key={post.id}>
          {post.media?.[0]?.readUrl ? <img src={mediaUrl(post.media[0].readUrl)} alt="" /> : <span className="creator-content-placeholder"><FileText size={18} /></span>}
          <div><strong>{post.caption?.trim() || "Untitled post"}</strong><DesignStatusBadge status={post.status === "PUBLISHED" ? "Published" : post.status === "REJECTED" ? "Rejected" : post.status === "DRAFT" ? "Draft" : "Pending review"} tone={post.status === "PUBLISHED" ? "success" : post.status === "REJECTED" ? "danger" : "warm"} />{post.status === "REJECTED" && <button className="dashboard-secondary" onClick={() => void resubmit(post)}>Edit and resubmit</button>}</div>
        </article>) : <div className="dashboard-empty-card"><FileText size={19} /><p>No posts yet.</p></div>)}
      </div>
    </>}
    {section === "Reels" && <div className="creator-content-composer">
      <h2>Create a Reel</h2>
      <MediaUpload kind="VIDEO" onReady={setReel} />
      {reel && <Preview asset={reel} />}
      <label className="dashboard-field">Caption<textarea aria-label="Reel caption" rows={3} value={reelCaption} onChange={(event) => setReelCaption(event.target.value)} /></label>
      {createReel.isError && <p className="dashboard-error" role="alert">The Reel could not be saved. Try again.</p>}
      <button className="dashboard-primary" disabled={!reel || createReel.isPending} onClick={() => createReel.mutate()}><Save size={15} />{createReel.isPending ? "Saving…" : "Save draft"}</button>
      <div className="creator-content-list"><h2>Your Reels</h2>
        {reels.isLoading && <p>Loading Reels…</p>}{reels.isError && <p className="dashboard-error" role="alert">Reels are temporarily unavailable.</p>}
        {!reels.isLoading && !reels.isError && (reels.data?.items?.length ? reels.data.items.map((item: any) => <article className="creator-content-row" key={item.id}><span className="creator-content-placeholder"><Video size={18} /></span><div><strong>{item.caption?.trim() || "Untitled Reel"}</strong><DesignStatusBadge status={item.status === "PUBLISHED" ? "Published" : item.status === "REJECTED" ? "Rejected" : "Pending review"} tone={item.status === "PUBLISHED" ? "success" : item.status === "REJECTED" ? "danger" : "warm"} /></div></article>) : <div className="dashboard-empty-card"><Video size={19} /><p>No Reels yet.</p></div>)}
      </div>
      <p className="dashboard-copy">Paid content and subscription pricing are not available in the current creator API.</p>
    </div>}
    </Tabs>
  </div>;
}

function importedContentDayLabel(value: string, now = new Date()) {
  const date = new Date(value);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (day === today) return "Today";
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" }).format(date);
}

function importedContentStatus(status: string) {
  if (status === "PUBLISHED") return { label: "Published", tone: "success" as const };
  if (status === "PENDING" || status === "PENDING_MODERATION") return { label: "Pending review", tone: "warm" as const };
  if (status === "REJECTED") return { label: "Rejected", tone: "danger" as const };
  if (status === "HIDDEN") return { label: "Hidden", tone: "neutral" as const };
  if (status === "DRAFT") return { label: "Draft", tone: "neutral" as const };
  return null;
}

function ImportedContentThumbnail({ media, type }: { media?: { id: string; kind: "IMAGE" | "VIDEO"; readUrl: string }; type: "POST" | "REEL" }) {
  const [url, setUrl] = useState("");
  const sentinel = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!media?.id || !sentinel.current) return;
    const controller = new AbortController();
    let objectUrl = "";
    let observer: IntersectionObserver | undefined;
    const load = () => {
      const headers: Record<string, string> = {};
      const token = getToken();
      if (token) headers.authorization = `Bearer ${token}`;
      fetch(mediaUrl(media.readUrl), { headers, signal: controller.signal })
        .then((response) => response.ok ? response.blob() : Promise.reject())
        .then((blob) => { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); })
        .catch(() => {});
    };
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { observer?.disconnect(); load(); }
      }, { rootMargin: "160px" });
      observer.observe(sentinel.current);
    } else load();
    return () => { observer?.disconnect(); controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [media?.id, media?.readUrl]);

  return <span ref={sentinel} className="imported-content-thumb-frame" data-imported-media={media?.id ?? "none"}>
    {url && media?.kind === "IMAGE" ? <img className="imported-content-thumb" src={url} alt="" />
      : url && media?.kind === "VIDEO" ? <span className="imported-content-video-frame"><video className="imported-content-thumb" src={url} muted playsInline preload="metadata" aria-label="Reel preview" /><span aria-hidden="true"><Video size={15} /></span></span>
        : <span className={`imported-content-thumb imported-content-thumb-fallback${type === "REEL" ? " is-reel" : ""}`} aria-hidden="true">{type === "REEL" ? <Video size={21} /> : <ImageIcon size={21} />}</span>}
  </span>;
}

function CreatorContentManager() {
  const [filter, setFilter] = useState<"ALL" | "POSTS" | "REELS">("ALL");
  const content = useInfiniteQuery({
    queryKey: ["creator-imported-content", filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => creatorImportedContent(filter, pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
    retry: false,
  });
  const hide = useMutation({ mutationFn: creatorImportedContentHide, onSuccess: async () => { await content.refetch(); } });
  const items = content.data?.pages.flatMap((page) => page.items) ?? [];
  const stats = content.data?.pages[0]?.stats;
  const groups = items.reduce<Array<{ label: string; items: typeof items }>>((result, item) => {
    const label = importedContentDayLabel(item.publishedAt);
    const group = result.at(-1);
    if (group?.label === label) group.items.push(item);
    else result.push({ label, items: [item] });
    return result;
  }, []);
  const count = (value: number | undefined) => typeof value === "number" ? new Intl.NumberFormat().format(value) : content.isError ? "—" : "…";

  return <section className="imported-content" aria-label="Imported Content">
    <header className="imported-content-heading"><h2>Imported Content</h2><p>Posts and reels imported from Telegram.</p></header>
    <div className="imported-content-stats" aria-label="Imported content totals">
      <div className="imported-content-stat is-total"><strong>{count(stats?.totalImported)}</strong><span>Total imported</span></div>
      <div className="imported-content-stat"><strong>{count(stats?.posts)}</strong><span>Posts</span></div>
      <div className="imported-content-stat"><strong>{count(stats?.reels)}</strong><span>Reels</span></div>
    </div>
    <div className="imported-content-filters" role="group" aria-label="Filter imported content">
      {([["ALL", "All"], ["POSTS", "Posts"], ["REELS", "Reels"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{label}</button>)}
    </div>

    {content.isLoading && <div className="imported-content-list" aria-label="Loading imported content" role="status">{Array.from({ length: 5 }, (_, index) => <div className="imported-content-skeleton" key={index}><span /><div><i /><i /></div></div>)}</div>}
    {content.isError && <div className="imported-content-state" role="alert"><FileText size={23} /><strong>Content is temporarily unavailable</strong><p>Try again in a moment.</p><button type="button" onClick={() => void content.refetch()}>Retry</button></div>}
    {!content.isLoading && !content.isError && items.length === 0 && <div className="imported-content-state"><FileText size={23} /><strong>{stats?.totalImported === 0 ? "No imported content yet." : `No ${filter === "POSTS" ? "posts" : "reels"} to show.`}</strong><p>{stats?.totalImported === 0 ? "Posts and reels imported from Telegram will appear here." : "Try another filter to see more content."}</p></div>}
    {!content.isLoading && !content.isError && items.length > 0 && <div className="imported-content-list">
      {groups.map((group) => <section className="imported-content-day" key={group.label} aria-label={group.label}><h3>{group.label}</h3>{group.items.map((item) => {
        const status = importedContentStatus(item.status);
        const timestamp = new Date(item.publishedAt);
        const actions = [
          ...(item.telegramUrl ? [{ label: "Open in Telegram", onSelect: () => { window.open(item.telegramUrl!, "_blank", "noopener,noreferrer"); } }] : []),
          ...(item.status !== "HIDDEN" ? [{ label: hide.isPending ? "Hiding…" : "Hide from GPoint", destructive: true, disabled: hide.isPending, onSelect: () => hide.mutate(item.id) }] : []),
        ];
        return <article className="imported-content-card" key={item.id}>
          <ImportedContentThumbnail media={item.media[0]} type={item.type} />
          <div className="imported-content-copy"><div className="imported-content-meta"><span className={item.type === "REEL" ? "is-reel" : ""}>{item.type === "REEL" ? <Video size={13} /> : <FileText size={13} />}{item.type}</span><time dateTime={item.publishedAt}>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(timestamp)}</time></div><p>{item.caption?.trim() || (item.type === "REEL" ? "Video from Telegram" : "Photo from Telegram")}</p>{status && <DesignStatusBadge status={status.label} tone={status.tone} />}</div>
          {actions.length > 0 && <GPointMenu trigger={<button type="button" className="imported-content-actions" aria-label="Content actions"><MoreHorizontal size={19} /></button>} items={actions} />}
        </article>;
      })}</section>)}
      {hide.isError && <p className="dashboard-error" role="alert">Could not hide this post from GPoint. Try again.</p>}
      {content.hasNextPage && <button className="imported-content-load-more" type="button" disabled={content.isFetchingNextPage} onClick={() => void content.fetchNextPage()}>{content.isFetchingNextPage ? "Loading more…" : "Load more"}</button>}
    </div>}
  </section>;
}

function CreatorEarningsPanel() {
  const query = useQuery({ queryKey: ["creator-earnings"], queryFn: creatorEarnings, staleTime: 30_000 });
  if (query.isLoading) return <div className="creator-earnings-state" role="status">Loading earnings…</div>;
  if (query.isError) {
    const status = (query.error as { status?: number } | null)?.status;
    const denied = status === 401 || status === 403 || status === 404;
    return <section className="dashboard-section creator-dashboard-unavailable" role="alert"><SectionEyebrow>EARNINGS</SectionEyebrow><h2>{denied ? "Earnings are not available for this account" : "Earnings are temporarily unavailable"}</h2>{!denied && <><p className="dashboard-copy">Your earnings information could not be loaded.</p><button className="creator-earnings-retry" onClick={() => void query.refetch()}>Try again</button></>}</section>;
  }
  const summary = query.data;
  if (!summary || summary.screenStatus !== 'ready') return <div className="creator-earnings-state" role="alert">Earnings are temporarily unavailable.</div>;
  const sources = [
    [MessageCircle, "Conversations", "Paid chats and AI interactions", summary.sources.conversations],
    [ImageIcon, "Paid content", "Photos, videos and exclusive posts", summary.sources.paidContent],
    [Gift, "Tips", "Direct support from your audience", summary.sources.tips],
    [Users, "Referrals", "Earn from users you invite to GPoint", summary.sources.referrals],
  ] as const;
  return <section className="creator-earnings" aria-label="Creator earnings">
    <section className="creator-earnings-hero" aria-label="Earnings summary">
      <div className="creator-earnings-hero-content">
        <p className="creator-earnings-title">TOTAL EARNINGS <Info size={15} aria-label="Earnings information" /></p>
        <strong className="creator-earnings-total" aria-label="Total earnings unavailable">— <Star size={21} fill="currentColor" aria-hidden="true" /></strong>
        <div className="creator-earnings-divider" />
        <div className="creator-earnings-available"><span>Available for withdrawal <Info size={14} aria-hidden="true" /></span><strong aria-label="Available for withdrawal unavailable">— <Star size={16} fill="currentColor" aria-hidden="true" /></strong></div>
      </div>
      <div className="creator-earnings-orb" aria-hidden="true"><span>★</span></div>
    </section>
    <section className="creator-earnings-section" aria-labelledby="creator-earnings-sources">
      <SectionEyebrow>REVENUE SOURCES</SectionEyebrow><h3 id="creator-earnings-sources" className="sr-only">Revenue sources</h3>
      <div className="creator-earnings-source-list">{sources.map(([Icon, label, description]) => <div className="creator-earnings-source" key={label}><span className="creator-earnings-source-icon"><Icon size={20} aria-hidden="true" /></span><span className="creator-earnings-source-copy"><strong>{label}</strong><small>{description}</small></span><strong className="creator-earnings-source-total" aria-label={`${label} amount unavailable`}>— <Star size={17} fill="currentColor" aria-hidden="true" /></strong><ChevronRight size={17} className="creator-earnings-chevron" aria-hidden="true" /></div>)}</div>
    </section>
    <section className="creator-earnings-section" aria-labelledby="creator-earnings-activity">
      <div className="creator-earnings-activity-heading"><SectionEyebrow>RECENT TRANSACTIONS</SectionEyebrow><h3 id="creator-earnings-activity" className="sr-only">Recent transactions</h3></div>
      <div className="creator-earnings-empty"><ReceiptText size={31} aria-hidden="true" /><strong>No transactions yet</strong><p>Your earnings and transaction history will appear here<br className="creator-earnings-desktop-break" /> once monetization is activated.</p></div>
    </section>
    <div className="creator-earnings-withdraw"><button type="button" disabled aria-disabled="true"><WalletCards size={22} aria-hidden="true" />Withdraw funds</button></div>
  </section>;
}

export function CreatorWorkspaceDashboard() {
  return <GPointToastProvider><CreatorWorkspaceDashboardContent /></GPointToastProvider>;
}

function CreatorWorkspaceDashboardContent() {
  const toast = useGPointToast();
  const [tab, setTab] = useState("Overview");
  const q = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe });
  const dashboard = useQuery({ queryKey: ["creator-dashboard"], queryFn: creatorDashboard });
  const creatorChannel = useQuery({ queryKey: ["telegram-channel"], queryFn: telegramChannel });
  const analytics = useQuery({ queryKey: ["creator-analytics"], queryFn: creatorAnalytics, enabled: tab === "Overview" });
  const profileSave = useMutation({ mutationFn: (body: any) => creatorProfileUpdate(body), onSuccess: () => { void q.refetch(); toast.success("Profile saved", "Your creator profile has been updated."); }, onError: () => toast.error("Profile wasn't saved", "Try again in a moment.") });
  const personaList = useQuery({ queryKey: ["creator-personas"], queryFn: creatorPersonas, enabled: tab === "My AI" });
  const [genomeCreatorId, setGenomeCreatorId] = useState("");
  useEffect(() => { if (q.data?.creator?.id) setGenomeCreatorId(current => current || q.data.creator.id); }, [q.data?.creator?.id]);
  const genomeQuery = useQuery({ queryKey: ["creator-persona-genome", genomeCreatorId], queryFn: () => creatorPersonaGenome(genomeCreatorId), enabled: tab === "My AI" && Boolean(genomeCreatorId) });
  const genomeSave = useMutation({ mutationFn: ({ creatorId, profile, existingCard }: { creatorId: string; profile: PersonaGenomeAuthoring; existingCard: ErosCharacterCard | null | undefined }) => creatorPersonaGenomeUpdate(creatorId, createErosCharacterFromAuthoring(profile, existingCard)), onSuccess: () => genomeQuery.refetch() });
  const [genomeAuthoring, setGenomeAuthoring] = useState<PersonaGenomeAuthoring>({});
  useEffect(() => {
    if (!genomeQuery.data) return;
    const persona = personaList.data?.items?.find((item) => item.id === genomeCreatorId);
    setGenomeAuthoring({ ...personaGenomeAuthoringFromCard(genomeQuery.data.card), name: genomeQuery.data.card?.data.name ?? persona?.displayName ?? "" });
  }, [genomeQuery.data, genomeCreatorId, personaList.data]);
  const [profileName, setProfileName] = useState("");
  const [profileSlug, setProfileSlug] = useState("");
  const [profileBio, setProfileBio] = useState("");
  useEffect(() => {
    if (q.data?.creator) {
      setProfileName(q.data.creator.displayName || "");
      setProfileSlug(q.data.creator.slug || "");
      setProfileBio(q.data.creator.bio || "");
    }
  }, [q.data?.creator?.id, q.data?.creator?.displayName, q.data?.creator?.slug, q.data?.creator?.bio]);
  if (q.isLoading) return <div className="empty">Loading creator workspace…</div>;
  const creator = q.data?.creator;
  if (!creator) return <div className="empty">Creator workspace unavailable.</div>;
  return (
    <section className={`creator-workspace creator-dashboard${creatorDashboardVisualFixture ? " visual-fixture" : ""}${tab === "Messages" ? " creator-messages-active" : ""}`} aria-label="Creator tools">
      <div className="dashboard-heading"><SectionEyebrow>CREATOR TOOLS</SectionEyebrow><h1>Creator Dashboard</h1><p>Manage your audience, earnings, AI and content.</p></div>
      <Tabs items={['Overview', 'Messages', 'Earnings', 'My AI', 'Content', 'Settings']} active={tab} onChange={setTab} className="content-tabs creator-dashboard-tabs">
      {tab === 'Overview' && <>
        <section className="creator-dashboard-profile-row" aria-label="Creator profile">
          <div className="creator-dashboard-profile-avatar"><AvatarImage src={creator.avatarUrl ?? creator.photoUrl ?? creator.avatarReadUrl ?? null} name={creator.displayName} imageClassName="creator-dashboard-profile-image" fallbackClassName="creator-dashboard-profile-fallback" alt="" /></div>
          <div className="creator-dashboard-profile-copy"><strong>{creator.displayName}</strong><span className={creatorChannel.data?.status === "CONNECTED" ? "is-connected" : "is-neutral"}>{creatorChannel.isLoading ? "Checking Telegram connection…" : creatorChannel.isError ? "Telegram status unavailable" : creatorChannel.data?.status === "CONNECTED" ? <><Check size={16} aria-hidden="true" />Telegram connected</> : "Telegram not connected"}</span></div>
          {creator.slug && <a className="creator-dashboard-view-profile" href={modelProfilePath(creator.slug)}><Eye size={18} aria-hidden="true" />View profile</a>}
        </section>
        <CreatorDashboardSummary data={dashboard.data?.stats} analytics={analytics.data} isLoading={dashboard.isLoading || analytics.isLoading} isError={dashboard.isError || analytics.isError} />
        <CreatorImportToggle />
      </>}
      {tab === 'Messages' && <Suspense fallback={<div className="creator-messages-state" role="status">Loading messages…</div>}><CreatorMessagesPanel /></Suspense>}
      {tab === 'Earnings' && <CreatorEarningsPanel />}
      {tab === 'Settings' && (
        <div className="dashboard-section profile-settings-panel">
          <SectionEyebrow>SETTINGS</SectionEyebrow><h2>Profile and channel settings</h2><p className="dashboard-copy">Update your public profile and manage the connected Telegram channel.</p>
          <label className="dashboard-field">Display name<input aria-label="Creator display name" value={profileName} onChange={(e) => setProfileName(e.target.value)} /></label>
          <label className="dashboard-field">GPoint handle<input aria-label="Creator handle" value={profileSlug} onChange={(e) => setProfileSlug(e.target.value)} /></label>
          <label className="dashboard-field">Bio<textarea aria-label="Creator bio" rows={4} value={profileBio} onChange={(e) => setProfileBio(e.target.value)} placeholder="Tell people what you create." /></label>
          <button className="dashboard-primary" disabled={profileSave.isPending} onClick={() => profileSave.mutate({ displayName: profileName, slug: profileSlug, bio: profileBio, tags: [] })}><Save size={15} />{profileSave.isPending ? "Saving…" : "Save profile"}</button>
          <div className="profile-state"><ShieldCheck size={16} /><span>Public profile:</span><DesignStatusBadge status={creator.status === "APPROVED" ? "Live" : "Pending review"} tone={creator.status === "APPROVED" ? "success" : "warm"} /></div>
          <TelegramChannelControls />
          <TelegramImportSettings />
        </div>
      )}
      {tab === 'My AI' && (
        <div className="dashboard-section profile-settings-panel">
          <SectionEyebrow>MY AI</SectionEyebrow><h2>Persona Genome</h2>
          <p className="dashboard-copy">New saves use the native Eros Character v1.6.2 document; existing cards remain readable. Keep public creator details in Profile settings. Eros runs the active character; changes are queued for its normal provisioning lifecycle.</p>
          {genomeQuery.isLoading && <p>Loading Persona Genome…</p>}
          {genomeQuery.isError && <p className="dashboard-error" role="alert">Persona Genome is temporarily unavailable.</p>}
          {!genomeQuery.isLoading && <>
            <SelectField label="Persona Genome character" value={genomeCreatorId} options={(personaList.data?.items ?? []).map(persona => ({ value: persona.id, label: `${persona.displayName}${persona.isTestPersona ? " — isolated test persona" : ""}` }))} onChange={(value) => { setGenomeCreatorId(value); setGenomeAuthoring({ name: personaList.data?.items?.find((item) => item.id === value)?.displayName ?? "" }); }} />
            {personaList.isError && <p className="dashboard-error" role="alert">Couldn't load your characters.</p>}
            <p className="dashboard-copy">Share only details you want Eros to use as this character’s canon. Public Creator Profile details stay separate. Optional fields can be left blank.</p>
            <label className="dashboard-field">Character name<input aria-label="Character name" value={genomeAuthoring.name ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, name: e.target.value }))} /></label>
            <label className="dashboard-field">Age, if confirmed<input aria-label="Character age" type="number" min="1" step="1" value={genomeAuthoring.age ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, age: e.target.value }))} /></label>
            <label className="dashboard-field">Gender<input aria-label="Character gender" value={genomeAuthoring.gender ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, gender: e.target.value }))} placeholder="Optional; enter only a confirmed value" /></label>
            <label className="dashboard-field">Hometown<input aria-label="Character hometown" value={genomeAuthoring.hometown ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, hometown: e.target.value }))} placeholder="Optional" /></label>
            <label className="dashboard-field">Biography<textarea aria-label="Character biography" rows={4} value={genomeAuthoring.biography ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, biography: e.target.value }))} placeholder="A few confirmed details about this character’s life." /></label>
            <label className="dashboard-field">Character and temperament<textarea aria-label="Character and temperament" rows={3} value={genomeAuthoring.character ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, character: e.target.value }))} placeholder="How would you describe their personality?" /></label>
            <label className="dashboard-field">Communication style<textarea aria-label="Communication style" rows={3} value={genomeAuthoring.communicationStyle ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, communicationStyle: e.target.value }))} placeholder="How do they usually speak?" /></label>
            <label className="dashboard-field">Interests <span className="dashboard-copy">One per line</span><textarea aria-label="Character interests" rows={3} value={genomeAuthoring.interests ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, interests: e.target.value }))} placeholder="Ceramics\nOld libraries" /></label>
            <label className="dashboard-field">Habits <span className="dashboard-copy">One per line</span><textarea aria-label="Character habits" rows={3} value={genomeAuthoring.habits ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, habits: e.target.value }))} placeholder="Keeps a paper planner" /></label>
            <label className="dashboard-field">Profession<input aria-label="Character profession" value={genomeAuthoring.profession ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, profession: e.target.value }))} placeholder="Optional" /></label>
            <label className="dashboard-field">Daily schedule<textarea aria-label="Character daily schedule" rows={2} value={genomeAuthoring.dailySchedule ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, dailySchedule: e.target.value }))} placeholder="Optional" /></label>
            <label className="dashboard-field">Timezone<input aria-label="Character timezone" value={genomeAuthoring.timezone ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, timezone: e.target.value }))} placeholder="For example, Europe/London" /></label>
            <SelectField label="Employment level" value={genomeAuthoring.employed ?? ""} options={[{ value: "", label: "Not specified" }, { value: "free", label: "Not employed" }, { value: "part_time", label: "Part time" }, { value: "full_time", label: "Full time" }]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, employed: value }))} />
            <SelectField label="Outdoor preference" value={genomeAuthoring.outdoorsy ?? ""} options={[{ value: "", label: "Not specified" }, { value: "outdoor", label: "Outdoorsy" }, { value: "neutral", label: "No strong preference" }, { value: "indoor", label: "Prefers indoors" }]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, outdoorsy: value }))} />
            <label className="dashboard-field">Lucky colour<input aria-label="Lucky colour" value={genomeAuthoring.luckyColor ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, luckyColor: e.target.value }))} placeholder="Optional" /></label>
            <label className="dashboard-field">Clothing preferences<textarea aria-label="Clothing preferences" rows={3} value={genomeAuthoring.clothing ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, clothing: e.target.value }))} placeholder="Optional; used when the wardrobe steward is enabled" /></label>
            {([["sugar", "Sweet tooth"], ["salty", "Likes salty food"], ["spicy", "Likes spicy food"], ["hotpot", "Likes hot pot"], ["ice", "Likes cold treats"]] as const).map(([field, label]) => <SelectField key={field} label={label} value={genomeAuthoring[field] ?? ""} options={[{ value: "", label: "Not specified" }, { value: "true", label: "Yes" }, { value: "false", label: "No" }]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, [field]: value }))} />)}
            <SectionEyebrow>PERSONALITY &amp; WORLD</SectionEyebrow>
            <p className="dashboard-copy">Native Eros preferences. Leave optional fields unspecified to keep the engine defaults. Attachment is secure by default.</p>
            <SelectField label="Attachment style" value={genomeAuthoring.avoidant ?? ""} options={[{ value: "", label: "Secure (default)" }, { value: "false", label: "Anxious" }, { value: "true", label: "Avoidant" }]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, avoidant: value }))} />
            {([["milk_tea", "Likes milk tea"], ["traditional", "Traditional values"], ["loves_family", "Loves family"], ["loves_money", "Values money"], ["fear_cold", "Sensitive to cold"], ["fear_heat", "Sensitive to heat"], ["narcissistic", "Narcissistic traits"], ["cooking", "Likes cooking"], ["empathy", "Empathy"], ["carsick", "Gets carsick"], ["likes_butt", "Partner preference: buttocks"], ["likes_chest", "Partner preference: chest"], ["likes_legs", "Partner preference: legs"]] as const).map(([field, label]) => <SelectField key={field} label={label} value={genomeAuthoring[field] ?? ""} options={[{ value: "", label: "Not specified" }, { value: "true", label: "Yes" }, { value: "false", label: "No" }]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, [field]: value }))} />)}
            {([["reading", "Reading preference"], ["bet", "Betting preference"], ["decorum", "Personal presentation"], ["politics", "Political outlook"], ["gaming", "Gaming preference"], ["love_animal", "Animal preference"], ["underwear", "Underwear preference"], ["fighting", "Fighting preference"], ["camping", "Camping preference"], ["setting", "World setting"]] as const).map(([field, label]) => <SelectField key={field} label={label} value={genomeAuthoring[field] ?? ""} options={[{ value: "", label: "Not specified" }, ...EROS_GENOME_CHOICE_VALUES[field].map((value) => ({ value, label: value === "mmorpg" ? "MMORPG" : value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ") }))]} onChange={(value) => setGenomeAuthoring((current) => ({ ...current, [field]: value }))} />)}
            <label className="dashboard-field">Music taste<input aria-label="Music taste" value={genomeAuthoring.music_taste ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, music_taste: e.target.value }))} placeholder="Optional" /></label>
            <label className="dashboard-field">Species<input aria-label="Species" list="gpoint-genome-species" value={genomeAuthoring.species ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, species: e.target.value }))} placeholder="Optional; human by default" /><datalist id="gpoint-genome-species">{EROS_GENOME_SPECIES.map((value) => <option key={value} value={value} />)}</datalist></label>
            {genomeSave.isError && <p className="dashboard-error" role="alert">Couldn't save the character details. Try again; your current Genome remains unchanged until a save succeeds.</p>}
            <button className="dashboard-primary" disabled={genomeSave.isPending || genomeQuery.isError || !genomeCreatorId || !(genomeAuthoring.name ?? "").trim()} onClick={() => genomeSave.mutate({ creatorId: genomeCreatorId, profile: genomeAuthoring, existingCard: genomeQuery.data?.card })}><Save size={15} />{genomeSave.isPending ? "Saving…" : "Save character details"}</button>
            <p className="dashboard-copy">Saving updates this character’s existing Eros Genome through the normal provisioning queue. It does not edit your public profile or clear subscriber relationships and memories.</p>
          </>}
          <div className="profile-state"><ShieldCheck size={16} /><span>Eros runtime:</span><DesignStatusBadge status={genomeQuery.data?.provisioned ? "Provisioned" : "Not provisioned"} tone={genomeQuery.data?.provisioned ? "success" : "warm"} /></div>
        </div>
      )}
      {tab === 'Content' && <CreatorContentManager />}
      </Tabs>
    </section>
  );
}
