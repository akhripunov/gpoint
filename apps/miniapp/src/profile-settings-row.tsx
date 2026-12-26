import React from "react";
import { ChevronRight, Headset, Megaphone, type LucideIcon } from "lucide-react";
import { tr } from "./i18n";

export function openProfileTelegramLink(event: React.MouseEvent<HTMLAnchorElement>, url: string) {
  const telegram = (window as Window & { Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } } }).Telegram?.WebApp;
  if (!telegram?.openTelegramLink || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  telegram.openTelegramLink(url);
}

export function ProfileSettingsRow({ icon: Icon, title, subtitle, onClick, telegramUrl }: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  onClick?: () => void;
  telegramUrl?: string;
}) {
  const content = <>
    <span className="setting-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.8} /></span>
    <span><strong>{tr(title)}</strong>{subtitle && <small>{tr(subtitle)}</small>}</span>
    <span className="setting-chevron" aria-hidden="true"><ChevronRight size={19} strokeWidth={1.8} /></span>
  </>;
  if (telegramUrl) return <a className="profile-setting-row" href={telegramUrl} target="_blank" rel="noopener noreferrer"
    onClick={event => openProfileTelegramLink(event, telegramUrl)}>{content}</a>;
  return <button className="profile-setting-row" type="button" onClick={onClick} disabled={!onClick}>{content}</button>;
}

export function ProfileGPointMenu() {
  return <div className="profile-space-block">
    <p className="eyebrow">{tr("GPOINT")}</p>
    <div className="profile-settings">
      <ProfileSettingsRow icon={Headset} title="Support" subtitle="We’re here to help" telegramUrl="https://t.me/gpointhelpbot" />
      <ProfileSettingsRow icon={Megaphone} title="News & Updates" subtitle="Stay up to date" telegramUrl="https://t.me/gpointnews" />
    </div>
  </div>;
}
