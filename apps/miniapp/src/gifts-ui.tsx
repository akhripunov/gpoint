import { useState } from "react";
import { Flower2, Gem, Gift, Heart, Star, ToyBrick, type LucideIcon } from "lucide-react";
import { GPointDrawer } from "./ui/components";

type GiftId = "heart" | "rose" | "teddy" | "diamond";
type GiftOption = { id: GiftId; name: string; price: number };
const giftIcons: Record<GiftId, LucideIcon> = { heart: Heart, rose: Flower2, teddy: ToyBrick, diamond: Gem };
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
  const GiftIcon = giftIcons[giftId];
  return <article className={`gift-event-card${status === "refunded" ? " is-refunded" : ""}`} aria-label={`${giftName} gift, ${amount} Stars, ${statusLabel}${fixture ? ", test fixture, not a payment" : ""}`}>
    <span className="gift-event-icon" aria-hidden="true"><GiftIcon size={22} strokeWidth={1.7} /></span>
    <span className="gift-event-copy"><strong>{title}</strong><span>{giftName}</span><small>{fixture ? `${statusLabel} fixture · not a real payment` : statusLabel}</small></span>
    <span className="gift-event-meta"><strong>{amount.toLocaleString()} <Star size={15} fill="currentColor" aria-hidden="true" /></strong><time dateTime={occurredAt}>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(occurredAt))}</time></span>
  </article>;
}

export function GiftSheet({ creatorName, triggerLabel = "Send a gift", triggerClassName = "gift-entry-button" }: {
  creatorName: string;
  triggerLabel?: string;
  triggerClassName?: string;
}) {
  const fixture = isGiftVisualFixture;
  const [selectedId, setSelectedId] = useState<GiftOption["id"]>("rose");
  const [customAmount, setCustomAmount] = useState("");
  const selected = giftCatalog.find((gift) => gift.id === selectedId);
  const amount = customAmount ? Number(customAmount) : selected?.price ?? 0;

  return <GPointDrawer
    trigger={<button type="button" className={triggerClassName} aria-label={triggerLabel || "Send a gift"}><Gift size={18} aria-hidden="true" />{triggerLabel}</button>}
    title="Send a gift"
    description={`Show your appreciation to ${creatorName}`}
    className="gift-sheet"
  >
    {fixture ? <>
      <div className="gift-catalog" aria-label="Gift catalog">
        {giftCatalog.map((gift) => {
          const GiftIcon = giftIcons[gift.id];
          return <button type="button" className={`gift-catalog-item${!customAmount && selectedId === gift.id ? " selected" : ""}`} aria-pressed={!customAmount && selectedId === gift.id} key={gift.id} onClick={() => { setCustomAmount(""); setSelectedId(gift.id); }}>
            <span className="gift-catalog-icon" aria-hidden="true"><GiftIcon size={28} strokeWidth={1.7} /></span><strong>{gift.name}</strong><span>{gift.price.toLocaleString()} <Star size={13} fill="currentColor" aria-hidden="true" /> Stars</span>
          </button>;
        })}
      </div>
      <label className="gift-custom-amount">Custom amount <span>Stars</span><input type="number" min="1" inputMode="numeric" value={customAmount} onChange={(event) => setCustomAmount(event.target.value)} placeholder="Enter amount" aria-label="Custom amount in Stars" /></label>
    </> : <div className="gift-unavailable" role="status"><Gift size={25} aria-hidden="true" /><strong>Gift catalog unavailable</strong><span>Gift payments are not available yet.</span></div>}
    <button className="gift-payment-unavailable" type="button" disabled aria-disabled="true">{fixture && Number.isFinite(amount) && amount > 0 ? `Send gift · ${amount.toLocaleString()} Stars` : "Payments unavailable"}</button>
    <p className="gift-payment-note">Payments via Telegram Stars are not available yet.</p>
  </GPointDrawer>;
}
