import { useMutation, useQuery } from "@tanstack/react-query";
import { ChangeEvent, useEffect, useState } from "react";
import {
  adminCreators,
  adminModerateCreator,
  adminModeratePost,
  adminModerateVip,
  adminPosts,
  adminVip,
  apiBase,
  creatorAnalytics,
  creatorMedia,
  creatorMediaFinalize,
  creatorMediaIntent,
  creatorMe,
  creatorOnboarding,
  creatorPostCreate,
  creatorPostUpdate,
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
  BarChart3,
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  Import,
  Save,
  Send,
  Settings,
  Settings2,
  ShieldCheck,
  Users,
  Video,
  Heart,
  Unplug,
  UserRound,
} from "lucide-react";
import {
  CreatorToolCard,
  ImportSettingsCard,
  SectionEyebrow,
  StatusBadge as DesignStatusBadge,
  Tabs,
  TelegramChannelCard,
} from "./ui";
import { createErosCharacterFromAuthoring, personaGenomeAuthoringFromCard, type PersonaGenomeAuthoring } from "../../../packages/contracts/src/persona-genome.js";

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
function Library({ onSelect }: { onSelect: (a: any) => void }) {
  const q = useQuery({ queryKey: ["creator-media"], queryFn: creatorMedia });
  return (
    <div className="free-grid">
      {q.data?.items
        .filter((x: any) => x.status === "READY")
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
  const [mode, setMode] = useState("AUTO");
  const [hashtag, setHashtag] = useState("gpoint");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [saved, setSaved] = useState(false);
  const update = useMutation({ mutationFn: () => updateTelegramChannel({ importMode: mode, importHashtag: hashtag }), onSuccess: () => { setSaved(true); q.refetch(); } });
  const disconnect = useMutation({ mutationFn: disconnectTelegramChannel, onSuccess: () => { setConfirmDisconnect(false); q.refetch(); }, onError: () => { setConfirmDisconnect(false); } });
  const c = creatorDashboardVisualFixture ? visualFixtureChannel : q.data;
  useEffect(() => {
    if (c) { setMode(c.importMode); setHashtag(c.importHashtag || "gpoint"); }
  }, [c?.id, c?.importMode, c?.importHashtag]);
  if (q.isLoading || !c || c.status !== "CONNECTED") return null;
  const dirty = mode !== c.importMode || hashtag !== (c.importHashtag || "gpoint");
  return (
    <section className="dashboard-section dashboard-import-settings">
      <SectionEyebrow>IMPORT SETTINGS</SectionEyebrow>
      <ImportSettingsCard><div className="settings-card">
        <div className="settings-card-icon-zone"><div className="dashboard-icon-circle"><Settings size={20} /></div></div>
        <div className="settings-card-text-zone"><h3>Import mode</h3><p className="field-hint">{mode === "AUTO" ? "New posts will import automatically from your Telegram channel." : mode === "HASHTAG" ? "Only posts with this hashtag will be imported." : "Choose imported posts manually from your connected channel."}</p></div>
        <label className="dashboard-field settings-card-select-zone"><span className="sr-only">Import mode</span><select aria-label="Import mode" value={mode} onChange={(e) => { setMode(e.target.value); setSaved(false); }}><option value="AUTO">Auto</option><option value="HASHTAG">Hashtag</option><option value="MANUAL">Manual</option></select></label>
        {mode === "HASHTAG" && <label className="dashboard-field">Hashtag<input aria-label="Import hashtag" value={hashtag} onChange={(e) => { setHashtag(e.target.value); setSaved(false); }} placeholder="gpoint" /></label>}
        <div className="settings-actions"><button className="dashboard-primary" disabled={!dirty || update.isPending} onClick={() => update.mutate()}><Save size={15} />{update.isPending ? "Saving…" : "Save settings"}</button>{saved && <span className="save-confirm" role="status"><Check size={14} /> Saved</span>}</div>
      </div></ImportSettingsCard>
      <div className="danger-zone"><button className="danger-link" onClick={() => setConfirmDisconnect(true)}><Unplug size={15} /> Disconnect channel</button>{confirmDisconnect && <div className="confirm-panel" role="dialog" aria-label="Confirm channel disconnect"><strong>Disconnect this channel?</strong><p>Future sync will stop. Historical GPoint posts remain.</p><div><button onClick={() => setConfirmDisconnect(false)}>Cancel</button><button className="danger-confirm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>Disconnect</button></div></div>}</div>
    </section>
  );
}

function dashboardMetric(value: unknown, loading: boolean, failed: boolean) {
  if (loading) return "…";
  if (failed || typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return new Intl.NumberFormat().format(value);
}

function CreatorDashboardSummary({ data, isLoading, isError }: { data?: any; isLoading: boolean; isError: boolean }) {
  const metrics = [
    { label: "PROFILE VIEWS", value: data?.profileViews, detail: "Last 30 days", icon: <UserRound size={22} /> },
    { label: "POST VIEWS", value: data?.postViews, detail: "Last 30 days", icon: <FileText size={20} /> },
    { label: "REEL VIEWS", value: data?.reelViews, detail: "Last 30 days", icon: <Video size={21} /> },
    { label: "VIP CLICKS", value: data?.vipClicks, detail: "Last 30 days", icon: <Heart size={20} /> },
  ];
  return <section className="creator-dashboard-summary" aria-label="Creator analytics overview">
    <section className="creator-dashboard-summary-hero" aria-label="Current followers">
      <p>YOUR AUDIENCE</p>
      <strong>{dashboardMetric(data?.followers, isLoading, isError)}</strong>
      <span className="creator-dashboard-summary-caption">Followers</span>
      <Users size={29} aria-hidden="true" />
    </section>
    <div className="creator-dashboard-metric-grid">{metrics.map((metric) => <article className="creator-dashboard-metric-card" key={metric.label}><span className="creator-dashboard-metric-icon">{metric.icon}</span><div><small>{metric.label}</small><strong>{dashboardMetric(metric.value, isLoading, isError)}</strong><span>{metric.detail}</span></div></article>)}</div>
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

export function CreatorWorkspaceDashboard() {
  const q = useQuery({ queryKey: ["creator-me"], queryFn: creatorMe });
  const [tab, setTab] = useState("Overview");
  const posts = useQuery({
    queryKey: ["creator-imported-posts"],
    queryFn: async () => {
      const response = await fetch(`${apiBase}/creator/me/posts`, {
        headers: { authorization: `Bearer ${getToken()}` },
      });
      if (!response.ok) throw new Error(`posts ${response.status}`);
      return response.json();
    },
    enabled: tab === "Overview" || tab === "Imported Posts",
  });
  const stats = useQuery({
    queryKey: ["creator-analytics"],
    queryFn: creatorAnalytics,
    enabled: true,
  });
  const profileSave = useMutation({ mutationFn: (body: any) => creatorProfileUpdate(body), onSuccess: () => q.refetch() });
  const personaList = useQuery({ queryKey: ["creator-personas"], queryFn: creatorPersonas, enabled: tab === "Persona Genome" });
  const [genomeCreatorId, setGenomeCreatorId] = useState("");
  useEffect(() => { if (q.data?.creator?.id) setGenomeCreatorId(current => current || q.data.creator.id); }, [q.data?.creator?.id]);
  const genomeQuery = useQuery({ queryKey: ["creator-persona-genome", genomeCreatorId], queryFn: () => creatorPersonaGenome(genomeCreatorId), enabled: tab === "Persona Genome" && Boolean(genomeCreatorId) });
  const genomeSave = useMutation({ mutationFn: ({ creatorId, profile, existingCard }: { creatorId: string; profile: PersonaGenomeAuthoring; existingCard: any }) => creatorPersonaGenomeUpdate(creatorId, createErosCharacterFromAuthoring(profile, existingCard)), onSuccess: () => genomeQuery.refetch() });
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
  const tools = [
    { tab: "Profile settings", title: "Profile settings", copy: "Manage your creator profile", icon: <UserRound size={20} /> },
    { tab: "Imported Posts", title: "Imported posts", copy: "View and manage content", icon: <FileText size={18} /> },
    { tab: "Stats", title: "Stats", copy: "Track your growth", icon: <BarChart3 size={18} /> },
  ];
  return (
    <section className={`creator-workspace creator-dashboard${creatorDashboardVisualFixture ? " visual-fixture" : ""}`} aria-label="Creator tools">
      <div className="dashboard-heading"><h1><span>Creator</span> Dashboard</h1><p>Your content, your audience, more possibilities.</p></div>
      <Tabs items={['Overview', 'Profile settings', 'Persona Genome', 'Imported Posts', 'Stats']} active={tab} onChange={setTab} className="content-tabs" />
      {tab === 'Overview' && <>
        <CreatorDashboardSummary data={stats.data} isLoading={stats.isLoading} isError={stats.isError} />
        <TelegramChannelControls />
        <div className="dashboard-section"><SectionEyebrow>CREATOR TOOLS</SectionEyebrow><div className="gpoint-tool-grid">{tools.map((tool) => <CreatorToolCard key={tool.tab} title={tool.title} description={tool.copy} icon={tool.icon} onClick={() => setTab(tool.tab)} />)}</div></div>
        <TelegramImportSettings />
        <CreatorRecentActivity posts={posts.data?.items} isLoading={posts.isLoading} isError={posts.isError} />
      </>}
      {tab === 'Profile settings' && (
        <div className="dashboard-section profile-settings-panel">
          <SectionEyebrow>PROFILE SETTINGS</SectionEyebrow><h2>Shape your public profile</h2><p className="dashboard-copy">Keep your creator identity clear and easy to recognize.</p>
          <label className="dashboard-field">Display name<input aria-label="Creator display name" value={profileName} onChange={(e) => setProfileName(e.target.value)} /></label>
          <label className="dashboard-field">GPoint handle<input aria-label="Creator handle" value={profileSlug} onChange={(e) => setProfileSlug(e.target.value)} /></label>
          <label className="dashboard-field">Bio<textarea aria-label="Creator bio" rows={4} value={profileBio} onChange={(e) => setProfileBio(e.target.value)} placeholder="Tell people what you create." /></label>
          <button className="dashboard-primary" disabled={profileSave.isPending} onClick={() => profileSave.mutate({ displayName: profileName, slug: profileSlug, bio: profileBio, tags: [] })}><Save size={15} />{profileSave.isPending ? "Saving…" : "Save profile"}</button>
          <div className="profile-state"><ShieldCheck size={16} /><span>Public profile:</span><DesignStatusBadge status={creator.status === "APPROVED" ? "Live" : "Pending review"} tone={creator.status === "APPROVED" ? "success" : "warm"} /></div>
        </div>
      )}
      {tab === 'Persona Genome' && (
        <div className="dashboard-section profile-settings-panel">
          <SectionEyebrow>EROS CHARACTER 1.1</SectionEyebrow><h2>Author the character</h2>
          <p className="dashboard-copy">This is the native Eros Character v1.1 document. Keep public creator details in Profile settings. Eros runs the active character; changes are queued for its normal provisioning lifecycle.</p>
          {genomeQuery.isLoading && <p>Loading Persona Genome…</p>}
          {genomeQuery.isError && <p className="dashboard-error" role="alert">Persona Genome is temporarily unavailable.</p>}
          {!genomeQuery.isLoading && <>
            <label className="dashboard-field">Character<select aria-label="Persona Genome character" value={genomeCreatorId} onChange={(e) => { setGenomeCreatorId(e.target.value); setGenomeAuthoring({ name: personaList.data?.items?.find((item) => item.id === e.target.value)?.displayName ?? "" }); }}>
              {(personaList.data?.items ?? []).map(persona => <option key={persona.id} value={persona.id}>{persona.displayName}{persona.isTestPersona ? " — isolated test persona" : ""}</option>)}
            </select></label>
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
            <label className="dashboard-field">Employment level<select aria-label="Character employment level" value={genomeAuthoring.employed ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, employed: e.target.value }))}><option value="">Not specified</option><option value="free">Not employed</option><option value="part_time">Part time</option><option value="full_time">Full time</option></select></label>
            <label className="dashboard-field">Outdoor preference<select aria-label="Character outdoor preference" value={genomeAuthoring.outdoorsy ?? ""} onChange={(e) => setGenomeAuthoring((current) => ({ ...current, outdoorsy: e.target.value }))}><option value="">Not specified</option><option value="outdoor">Outdoorsy</option><option value="neutral">No strong preference</option><option value="indoor">Prefers indoors</option></select></label>
            {genomeSave.isError && <p className="dashboard-error" role="alert">Couldn't save the character details. Try again; your current Genome remains unchanged until a save succeeds.</p>}
            <button className="dashboard-primary" disabled={genomeSave.isPending || genomeQuery.isError || !genomeCreatorId || !(genomeAuthoring.name ?? "").trim()} onClick={() => genomeSave.mutate({ creatorId: genomeCreatorId, profile: genomeAuthoring, existingCard: genomeQuery.data?.card })}><Save size={15} />{genomeSave.isPending ? "Saving…" : "Save character details"}</button>
            <p className="dashboard-copy">Saving updates this character’s existing Eros Genome through the normal provisioning queue. It does not edit your public profile or clear subscriber relationships and memories.</p>
          </>}
          <div className="profile-state"><ShieldCheck size={16} /><span>Eros runtime:</span><DesignStatusBadge status={genomeQuery.data?.provisioned ? "Provisioned" : "Not provisioned"} tone={genomeQuery.data?.provisioned ? "success" : "warm"} /></div>
        </div>
      )}
      {tab === 'Imported Posts' && (
        <div className="dashboard-section">
          <div className="dashboard-section-title"><div><SectionEyebrow>CONTENT LIBRARY</SectionEyebrow><h2>Imported Posts</h2></div><span className="muted">{posts.data?.items?.length ?? 0} total</span></div>
          {posts.isLoading && <p>Loading imported posts…</p>}
          {posts.isError && <p className="dashboard-error" role="alert">Couldn't load creator data. Try again.</p>}
          {posts.data?.items?.length ? posts.data.items.map((post: any) => (
            <article className="imported-post-card" key={post.id}>
              {post.media?.[0]?.readUrl ? <img src={mediaUrl(post.media[0].readUrl)} alt="" /> : <div className="post-placeholder"><FileText size={20} /></div>}
              <div><p>{post.caption || 'Imported Telegram post'}</p><DesignStatusBadge status={post.safetyClassification === 'UNCERTAIN' || post.ingestStatus === 'PENDING_MODERATION' ? 'Pending review' : post.status === 'PUBLISHED' ? 'Published' : post.status === 'REJECTED' ? 'Rejected' : 'Pending review'} tone={post.status === 'REJECTED' ? 'danger' : post.status === 'PUBLISHED' ? 'success' : 'warm'} /></div><ChevronRight size={17} />
            </article>
          )) : !posts.isLoading && <div className="dashboard-empty-card"><FileText size={19} /><p>No imported posts yet.</p></div>}
        </div>
      )}
      {tab === 'Stats' && (
        <div className="dashboard-section">
          <SectionEyebrow>YOUR MOMENTUM</SectionEyebrow><h2>Stats</h2><p className="dashboard-copy">A simple view of how your profile is being discovered.</p>
          <div className="stat-grid">{[["Profile views", stats.data?.profileViews ?? 0], ["Followers", stats.data?.followers ?? 0], ["Post views", stats.data?.postViews ?? 0], ["Reel views", stats.data?.reelViews ?? 0]].map(([label, value]) => <div className="stat-card" key={String(label)}><strong>{value}</strong><span>{label}</span></div>)}</div>
        </div>
      )}
    </section>
  );
}
