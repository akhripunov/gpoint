import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flower2, Gem, Gift, Heart, Star } from "lucide-react";
import { GPointDrawer } from "./ui/components";
import { cancelGiftPayment, createGiftOrder, giftCatalog as loadGiftCatalog, giftOrder, openGiftInvoice } from "./api/client";

type GiftId = "heart" | "rose" | "teddy" | "diamond" | "custom" | "pilot";
type GiftOption = { id: GiftId; name: string; price: number };
const giftIcons = { heart: Heart, rose: Flower2, diamond: Gem };
const maxFixtureStars = 100_000;

export function GiftGlyph({ id, size }: { id: string; size: number }) {
  if (!(id in giftIcons) && id !== "custom" && id !== "teddy") return <Gift size={size} aria-hidden="true" />;
  if (id === "custom") return <Star size={size} strokeWidth={1.7} aria-hidden="true" />;
  if (id === "teddy") return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 8a3.1 3.1 0 1 1 3-4.1M17 8a3.1 3.1 0 1 0-3-4.1" />
    <ellipse cx="12" cy="8" rx="5.5" ry="4.8" /><path d="M8 12c-2 1-3.5 3-3.5 5.5M16 12c2 1 3.5 3 3.5 5.5M8.5 20c1.8 1.4 5.2 1.4 7 0" />
    <ellipse cx="6.8" cy="18.5" rx="3" ry="3.4" /><ellipse cx="17.2" cy="18.5" rx="3" ry="3.4" />
    <path d="M10 9.5q2 2 4 0M10 7.5h.01M14 7.5h.01" />
  </svg>;
  const Icon = giftIcons[id as keyof typeof giftIcons];
  return <Icon size={size} strokeWidth={1.7} aria-hidden="true" />;
}
const giftCatalog: readonly GiftOption[] = import.meta.env.DEV ? [
  { id: "heart", name: "Heart", price: 50 },
  { id: "rose", name: "Rose", price: 100 },
  { id: "teddy", name: "Teddy", price: 500 },
  { id: "diamond", name: "Diamond", price: 1_000 },
] : [];

export const isGiftVisualFixture = import.meta.env.DEV && new URLSearchParams(window.location.search).get("giftFixture") === "1";
export const isGiftEventVisualFixture = import.meta.env.DEV && new URLSearchParams(window.location.search).get("giftEventFixture") === "1";

type GiftStatus = "loading" | "confirmed" | "refunded" | "pending" | "cancelled" | "failed";

export function GiftEventCard({ giftId, giftName, amount, occurredAt, status, fixture = false }: {
  giftId: GiftId;
  giftName: string;
  amount: number;
  occurredAt: string;
  status: GiftStatus;
  fixture?: boolean;
}) {
  const statusLabel = status === "loading" ? "Loading" : status === "confirmed" ? "Confirmed" : status === "refunded" ? "Refunded" : status === "pending" ? "Payment pending" : status === "cancelled" ? "Cancelled" : "Payment failed";
  const title = status === "loading" ? "Preparing gift" : status === "confirmed" ? "Gift sent" : status === "refunded" ? "Gift refunded" : status === "pending" ? "Payment pending" : status === "cancelled" ? "Payment cancelled" : "Payment failed";
  return <article className={`gift-event-card${status === "refunded" ? " is-refunded" : ""}`} aria-label={`${giftName} gift, ${amount} Stars, ${statusLabel}${fixture ? ", test fixture, not a payment" : ""}`}>
    <span className="gift-event-icon" aria-hidden="true"><GiftGlyph id={giftId} size={22} /></span>
    <span className="gift-event-copy"><strong>{title}</strong><span>{giftName}</span><small>{fixture ? `${statusLabel} fixture · not a real payment` : statusLabel}</small></span>
    <span className="gift-event-meta"><strong>{amount.toLocaleString(getLanguage())} <Star size={15} fill="currentColor" aria-hidden="true" /></strong><time dateTime={occurredAt}>{new Intl.DateTimeFormat(getLanguage(), { hour: "numeric", minute: "2-digit" }).format(new Date(occurredAt))}</time></span>
  </article>;
}

export function GiftSheet({ creatorName, creatorId, source, triggerLabel = "Send a gift", triggerClassName = "gift-entry-button" }: {
  creatorName: string;
  creatorId: string;
  source: "chat" | "profile";
  triggerLabel?: string;
  triggerClassName?: string;
}) {
  const fixture = isGiftVisualFixture;
  const client = useQueryClient();
  const storageKey = `gpoint.gift.pending.${creatorId}.${source}`;
  const [orderId, setOrderId] = useState<string | null>(() => localStorage.getItem(storageKey));
  const [notice, setNotice] = useState("");
  const [opened, setOpened] = useState(false);
  const requestId = useRef<string | null>(null);
  const catalog = useQuery({ queryKey: ["gift-catalog"], queryFn: loadGiftCatalog, enabled: opened && !fixture, retry: false });
  const order = useQuery({ queryKey: ["gift-order", orderId], queryFn: () => giftOrder(orderId!), enabled: Boolean(orderId && opened && !fixture),
    refetchInterval: query => ["PAID", "REFUNDED", "CANCELLED"].includes(query.state.data?.status ?? "") ? false : 2000, retry: false });
  useEffect(() => {
    if (!order.data) return;
    if (order.data.status === "PAID" || order.data.status === "REFUNDED") {
      setNotice((order.data.status === "PAID" ? "Gift confirmed" : "Gift refunded") + (order.data.environment === "TEST" ? " · test payment" : ""));
      localStorage.removeItem(storageKey);
      requestId.current = null;
      void client.invalidateQueries({ queryKey: ["gift-events", creatorId] });
      void client.invalidateQueries({ queryKey: ["gift-tips"] });
      void client.invalidateQueries({ queryKey: ["me", "stars", "transactions"] });
    } else if (order.data.status === "CANCELLED") {
      localStorage.removeItem(storageKey);
      requestId.current = null;
      setOrderId(null);
      setNotice("Payment cancelled");
    }
  }, [order.data, storageKey, client, creatorId]);
  const [selectedId, setSelectedId] = useState<GiftOption["id"]>("rose");
  const [customAmount, setCustomAmount] = useState("");
  const pilotCatalog = catalog.data?.items.length === 1 && catalog.data.items[0]?.id === "pilot";
  useEffect(() => {
    if (pilotCatalog) { setSelectedId("pilot"); setCustomAmount(""); }
  }, [pilotCatalog]);
  const selected = giftCatalog.find((gift) => gift.id === selectedId);
  const amount = customAmount ? Number(customAmount) : (fixture ? selected?.price : catalog.data?.items.find(g => g.id === selectedId)?.amountStars) ?? 0;
  const create = useMutation({ mutationFn: async () => {
    if (orderId && order.data && ["PENDING", "CHECKOUT_PENDING"].includes(order.data.status)) return order.data;
    requestId.current ??= crypto.randomUUID();
    return createGiftOrder({ requestId: requestId.current, recipientCreatorId: creatorId, source,
      giftId: customAmount ? "custom" : selectedId, ...(customAmount ? { customAmount: Number(customAmount) } : {}) });
  }, onSuccess: result => {
    localStorage.setItem(storageKey, result.id);
    setOrderId(result.id);
    client.setQueryData(["gift-order", result.id], result);
    if (!result.invoiceUrl) { setNotice("Invoice unavailable"); return; }
    try {
      if (!openGiftInvoice(result.invoiceUrl, status => {
        setNotice(status === "cancelled" ? "Payment cancelled" : status === "failed" ? "Payment failed" : "Checking payment confirmation…");
        if ((status === "cancelled" || status === "failed") && catalog.data?.environment === "TEST") {
          void cancelGiftPayment(result.paymentId).then(() => client.invalidateQueries({ queryKey: ["gift-order", result.id] })).catch(() => undefined);
        }
        void client.invalidateQueries({ queryKey: ["gift-order", result.id] });
      })) setNotice("Telegram invoice is unavailable in this client.");
    } catch { setNotice("Could not open Telegram invoice."); }
  }, onError: () => setNotice("Could not prepare the payment. Try again.") });
  const serverItems = catalog.data?.items.filter(g => g.id !== "custom" && g.available) ?? [];
  const options = fixture ? giftCatalog : serverItems.map(g => ({ id: g.id as GiftId, name: g.name, price: g.amountStars! }));
  const validCustom = !customAmount || (Number.isSafeInteger(Number(customAmount)) && Number(customAmount) >= 5 && Number(customAmount) <= (catalog.data?.maxStars ?? 10000) && Number(customAmount) % 5 === 0);
  const canPay = Boolean(catalog.data && typeof window !== "undefined" && (window as Window & { Telegram?: { WebApp?: { openInvoice?: unknown } } }).Telegram?.WebApp?.openInvoice && validCustom && (customAmount || options.some(g => g.id === selectedId)));

  return <GPointDrawer
    trigger={<button type="button" className={triggerClassName} aria-label={triggerLabel || "Send a gift"}><Gift size={18} aria-hidden="true" />{triggerLabel}</button>}
    title={tr("Send a gift")}
    description={`Show your appreciation to ${creatorName}`}
    className="gift-sheet"
    onOpenChange={setOpened}
  >
    {!fixture && catalog.isFetching && <p role="status">{tr("Loading test catalog…")}</p>}
    {(fixture || catalog.data) ? <>
      <div className="gift-catalog" aria-label={tr("Gift catalog")}>
        {options.map((gift) => {
          return <button type="button" className={`gift-catalog-item${!customAmount && selectedId === gift.id ? " selected" : ""}`} aria-pressed={!customAmount && selectedId === gift.id} key={gift.id} onClick={() => { setCustomAmount(""); setSelectedId(gift.id); }}>
            <span className="gift-catalog-icon" aria-hidden="true"><GiftGlyph id={gift.id} size={28} /></span><strong>{tr(gift.name)}</strong><span>{gift.price.toLocaleString(getLanguage())} <Star size={13} fill="currentColor" aria-hidden="true" />{tr("Stars")}</span>
          </button>;
        })}
      </div>
      {!pilotCatalog && <label className="gift-custom-amount">{tr("Custom amount")} <span>{tr("Stars")}</span><input type="text" inputMode="numeric" pattern="[0-9]*" value={customAmount} onChange={(event) => { const value = event.target.value; if (value === "" || (/^[0-9]+$/.test(value) && Number(value) >= (fixture ? 1 : 0) && Number(value) <= (fixture ? maxFixtureStars : catalog.data?.maxStars ?? 10000))) setCustomAmount(value); }} placeholder={tr("Enter amount")} aria-label={tr("Custom amount in Stars")} /></label>}
      {!fixture && !validCustom && <small role="alert">{tr("Use multiples of 5 Stars, from 5 to 10,000.")}</small>}
    </> : !catalog.isFetching && <div className="gift-unavailable" role="status"><Gift size={25} aria-hidden="true" /><strong>{tr("Gift catalog unavailable")}</strong><span>{tr("Gift payments are not available yet.")}</span></div>}
    <button className="gift-payment-unavailable" type="button" disabled={fixture || !canPay || create.isPending} onClick={() => create.mutate()}>{create.isPending ? tr("Opening invoice…") : canPay || fixture ? tr("Send gift · {amount} Stars", { amount: amount.toLocaleString(getLanguage()) }) : tr("Payments unavailable")}</button>
    <p className="gift-payment-note">{fixture || catalog.data?.environment === "TEST" ? tr("Test environment · no real earnings") : catalog.data?.environment === "PRODUCTION" ? tr("Payment via Telegram Stars") : tr("Payments via Telegram Stars are not available yet.")}</p>
    {catalog.data?.termsUrl && <p><a href={catalog.data.termsUrl} target="_blank" rel="noopener noreferrer">{tr("Purchase and refund terms")}</a></p>}
    {catalog.data?.supportUrl && <p><a href={catalog.data.supportUrl}>{tr("Payment support")}</a></p>}
    {notice && <p role="status">{notice}</p>}
  </GPointDrawer>;
}
