import { tr, plural } from "../i18n";
import { isValidElement, useState, type ReactNode } from "react";
import { badgeText } from "../messages-unread-policy.js";
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Drawer as BaseDrawer } from "@base-ui/react/drawer";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { Toast as BaseToast } from "@base-ui/react/toast";
import { BarChart3, Check, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, Send, UserRound, X } from "lucide-react";
import { mediaUrl } from "../api/client";
import { avatarFallbackText, shouldShowAvatarImage } from "../avatar-display.js";

// Canonical Base UI primitives for new GPoint interactions. Screen-level
// components below apply the GPoint visual tokens and keep native behavior.
export { BaseAlertDialog, BaseDialog, BaseDrawer, BaseMenu, BaseSelect, BaseSwitch, BaseTabs, BaseToast };

export type StatusTone = "success" | "warm" | "danger" | "neutral";

export function BackButton({ onClick, label = "Back", className = "" }: { onClick?: () => void; label?: string; className?: string }) {
  return <button className={`gpoint-back-button ${className}`} type="button" aria-label={tr(label)} onClick={onClick}><ChevronLeft size={22} /></button>;
}

export function SubpageHeader({ title, subtitle, onBack, backLabel = "Back" }: { title: string; subtitle?: string; onBack: () => void; backLabel?: string }) {
  return <header className="gpoint-subpage-header">
    <BackButton onClick={onBack} label={backLabel} />
    <div><h1>{tr(title)}</h1>{subtitle && <p>{tr(subtitle)}</p>}</div>
  </header>;
}

export function Button({ children, variant = "primary", loading = false, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "destructive"; loading?: boolean }) {
  return <button {...props} type={props.type ?? "button"} className={`gpoint-button gpoint-button-${variant} ${props.className ?? ""}`} disabled={props.disabled || loading}><span>{loading && <LoaderCircle className="gpoint-button-spinner" size={16} />}{children}</span></button>;
}

export function StatusBadge({ status, tone = "neutral" }: { status: string; tone?: StatusTone }) {
  return <span className={`gpoint-status-badge gpoint-status-${tone}`}>{tr(status)}</span>;
}

export function AvatarImage({ src, name, imageClassName, fallbackClassName, fallbackLength = 1, alt = "" }: { src: string | null; name: string; imageClassName?: string; fallbackClassName?: string; fallbackLength?: number; alt?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (src && shouldShowAvatarImage(src, failedSrc)) {
    return <img className={imageClassName} src={mediaUrl(src)} alt={alt} aria-hidden={alt ? undefined : true} loading="lazy" decoding="async" style={{ objectFit: "cover", borderRadius: "inherit" }} onError={() => setFailedSrc(src)} />;
  }
  const text = avatarFallbackText(name, fallbackLength);
  return fallbackClassName ? <span className={fallbackClassName} aria-hidden="true">{text}</span> : <>{text}</>;
}

export function Tabs({ items, active, onChange, className = "", children }: { items: string[]; active: string; onChange: (item: string) => void; className?: string; children?: ReactNode }) {
  return <BaseTabs.Root className="gpoint-tabs-root" value={active} onValueChange={(value) => { if (typeof value === "string") onChange(value); }}>
    <BaseTabs.List className={`gpoint-tabs ${className}`}>
      {items.map((item) => <BaseTabs.Tab type="button" value={item} className={active === item ? "selected" : ""} key={item}>{tr(item)}</BaseTabs.Tab>)}
    </BaseTabs.List>
    <BaseTabs.Panel className="gpoint-tabs-panel" value={active}>{children}</BaseTabs.Panel>
  </BaseTabs.Root>;
}

export function ProfileModeSwitch({ active, onChange }: { active: "profile" | "creator"; onChange: (mode: "profile" | "creator") => void }) {
  return <BaseTabs.Root className="gpoint-profile-mode-switch" value={active} onValueChange={(value) => {
    if (value === "profile" || value === "creator") onChange(value);
  }}>
    <BaseTabs.List className="gpoint-profile-mode-switch-list" aria-label={tr("Profile mode")}>
      <BaseTabs.Tab type="button" value="profile" className={active === "profile" ? "selected" : ""}><UserRound size={20} strokeWidth={1.8} aria-hidden="true" /><span>{tr("My Profile")}</span></BaseTabs.Tab>
      <BaseTabs.Tab type="button" value="creator" className={active === "creator" ? "selected" : ""}><BarChart3 size={20} strokeWidth={1.8} aria-hidden="true" /><span>{tr("Creator Dashboard")}</span></BaseTabs.Tab>
    </BaseTabs.List>
  </BaseTabs.Root>;
}

export function SelectField({ label, value, options, onChange, className = "", triggerClassName = "", labelClassName = "", disabled = false }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void; className?: string; triggerClassName?: string; labelClassName?: string; disabled?: boolean }) {
  return <div className={`dashboard-field gpoint-select-field ${className}`}>
    <BaseSelect.Root<string> value={value} onValueChange={(next) => { if (typeof next === "string") onChange(next); }} items={options.map(option => ({ ...option, label: tr(option.label) }))} disabled={disabled}>
      <BaseSelect.Label className={labelClassName}>{tr(label)}</BaseSelect.Label>
      <BaseSelect.Trigger className={`gpoint-select-trigger ${triggerClassName}`} aria-label={tr(label)}>
        <BaseSelect.Value />
        <BaseSelect.Icon><ChevronDown size={16} aria-hidden="true" /></BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="gpoint-select-positioner" sideOffset={5}>
          <BaseSelect.Popup className="gpoint-select-popup">
            <BaseSelect.List>{options.map((option) => <BaseSelect.Item className="gpoint-select-item" value={option.value} key={option.value}>
              <BaseSelect.ItemText>{tr(option.label)}</BaseSelect.ItemText><BaseSelect.ItemIndicator><Check size={15} aria-hidden="true" /></BaseSelect.ItemIndicator>
            </BaseSelect.Item>)}</BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  </div>;
}

export function AlertConfirmation({ trigger, title, description, cancelLabel = "Cancel", confirmLabel, onConfirm, pending = false }: { trigger: ReactNode; title: string; description: string; cancelLabel?: string; confirmLabel: string; onConfirm: () => void; pending?: boolean }) {
  return <BaseAlertDialog.Root>
    {isValidElement(trigger)
      ? <BaseAlertDialog.Trigger render={trigger} />
      : <BaseAlertDialog.Trigger className="danger-link">{trigger}</BaseAlertDialog.Trigger>}
    <BaseAlertDialog.Portal>
      <BaseAlertDialog.Backdrop className="gpoint-dialog-backdrop" />
      <BaseAlertDialog.Viewport className="gpoint-dialog-viewport">
        <BaseAlertDialog.Popup className="gpoint-dialog-popup gpoint-alert-dialog">
          <BaseAlertDialog.Title className="gpoint-dialog-title">{tr(title)}</BaseAlertDialog.Title>
          <BaseAlertDialog.Description className="gpoint-dialog-description">{tr(description)}</BaseAlertDialog.Description>
          <div className="gpoint-dialog-actions">
            <BaseAlertDialog.Close className="gpoint-dialog-button">{tr(cancelLabel)}</BaseAlertDialog.Close>
            <BaseAlertDialog.Close className="gpoint-dialog-button danger-confirm" disabled={pending} onClick={onConfirm}>{tr(confirmLabel)}</BaseAlertDialog.Close>
          </div>
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Viewport>
    </BaseAlertDialog.Portal>
  </BaseAlertDialog.Root>;
}

export function GPointSwitch({ label, checked, onCheckedChange, disabled = false, labelVisible = true }: { label: string; checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean; labelVisible?: boolean }) {
  return <label className="gpoint-switch-field">
    <span className={labelVisible ? undefined : "sr-only"}>{tr(label)}</span>
    <BaseSwitch.Root className="gpoint-switch" checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-label={tr(label)}>
      <BaseSwitch.Thumb className="gpoint-switch-thumb" />
    </BaseSwitch.Root>
  </label>;
}

export function GPointDialog({ trigger, title, description, children, className = "" }: { trigger: React.ReactElement; title: string; description?: string; children: ReactNode; className?: string }) {
  return <BaseDialog.Root>
    <BaseDialog.Trigger render={trigger} />
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="gpoint-dialog-backdrop" />
      <BaseDialog.Viewport className="gpoint-dialog-viewport">
        <BaseDialog.Popup className={`gpoint-dialog-popup ${className}`}>
          <BaseDialog.Title className="gpoint-dialog-title">{tr(title)}</BaseDialog.Title>
          {description && <BaseDialog.Description className="gpoint-dialog-description">{tr(description)}</BaseDialog.Description>}
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Viewport>
    </BaseDialog.Portal>
  </BaseDialog.Root>;
}

export function GPointDrawer({ trigger, title, description, children, className = "", open, onOpenChange }: { trigger?: React.ReactElement; title: string; description?: string; children: ReactNode; className?: string; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  return <BaseDrawer.Root open={open} onOpenChange={onOpenChange}>
    {trigger && <BaseDrawer.Trigger render={trigger} />}
    <BaseDrawer.Portal>
      <BaseDrawer.Backdrop className="gpoint-dialog-backdrop" />
      <BaseDrawer.Viewport className="gpoint-drawer-viewport">
        <BaseDrawer.Popup className={`gpoint-drawer-popup ${className}`}>
          <BaseDrawer.Content>
            <BaseDrawer.Title className="gpoint-dialog-title">{tr(title)}</BaseDrawer.Title>
            {description && <BaseDrawer.Description className="gpoint-dialog-description">{tr(description)}</BaseDrawer.Description>}
            {children}
          </BaseDrawer.Content>
          <BaseDrawer.Close className="gpoint-dialog-close" aria-label={tr("Close")}><X size={18} /></BaseDrawer.Close>
        </BaseDrawer.Popup>
      </BaseDrawer.Viewport>
    </BaseDrawer.Portal>
  </BaseDrawer.Root>;
}

export function GPointMenu({ trigger, items }: { trigger: React.ReactElement; items: Array<{ label: string; icon?: ReactNode; onSelect: () => void; destructive?: boolean; disabled?: boolean }> }) {
  return <BaseMenu.Root>
    <BaseMenu.Trigger render={trigger} />
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="gpoint-menu-positioner" sideOffset={5}>
        <BaseMenu.Popup className="gpoint-menu-popup">
          <BaseMenu.List>{items.map((item) => <BaseMenu.Item key={item.label} disabled={item.disabled} className={`gpoint-menu-item${item.destructive ? " is-destructive" : ""}`} onClick={item.onSelect}>{item.icon && <span className="gpoint-menu-item-icon" aria-hidden="true">{item.icon}</span>}{tr(item.label)}</BaseMenu.Item>)}</BaseMenu.List>
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  </BaseMenu.Root>;
}

export function GPointToastProvider({ children }: { children: ReactNode }) {
  return <BaseToast.Provider timeout={4000} limit={3}><GPointToastViewport />{children}</BaseToast.Provider>;
}

function GPointToastViewport() {
  const manager = BaseToast.useToastManager();
  return <BaseToast.Portal>
    <BaseToast.Viewport className="gpoint-toast-viewport" aria-label={tr("Notifications")}>
      {manager.toasts.map((toast) => <BaseToast.Root className="gpoint-toast" key={toast.id} toast={toast}>
        <BaseToast.Content><BaseToast.Title className="gpoint-toast-title" />{toast.description && <BaseToast.Description className="gpoint-toast-description" />}</BaseToast.Content>
        <BaseToast.Close className="gpoint-toast-close" aria-label={tr("Dismiss")}><X size={15} /></BaseToast.Close>
      </BaseToast.Root>)}
    </BaseToast.Viewport>
  </BaseToast.Portal>;
}

export function useGPointToast() {
  const manager = BaseToast.useToastManager();
  return { success: (title: string, description?: string) => manager.add({ title, description, type: "success" }), error: (title: string, description?: string) => manager.add({ title, description, type: "error", priority: "high" }) };
}

export function unreadMessages(count: number) {
  return plural(count, { one: "{count} unread message", few: "{count} unread messages (few)", many: "{count} unread messages (many)", other: "{count} unread messages" });
}

export function BottomNav({ items, active, onChange }: { items: Array<{ id: string; label: string; icon: ReactNode; badgeCount?: number }>; active: string; onChange: (id: string) => void }) {
  return <nav className="gpoint-bottom-nav bottom-nav" aria-label={tr("Primary navigation")}>{items.map((item) => <button type="button" className={`gpoint-nav-item${active === item.id ? " active" : ""}`} onClick={() => onChange(item.id)} key={item.id} aria-current={active === item.id ? "page" : undefined} aria-label={item.badgeCount ? `${tr(item.label)}, ${unreadMessages(item.badgeCount)}` : tr(item.label)}><span className="gpoint-nav-icon">{item.badgeCount ? <span className="nav-icon-with-badge">{item.icon}<UnreadBadge count={item.badgeCount} /></span> : item.icon}</span><span className="gpoint-nav-label">{tr(item.label)}</span></button>)}</nav>;
}

export function SectionEyebrow({ children }: { children: ReactNode }) { return <p className="gpoint-section-eyebrow">{children}</p>; }

export function WorkspaceStatusCard({ icon, title, body, status, tone = "warm" }: { icon: ReactNode; title: string; body: string; status: string; tone?: StatusTone }) {
  return <div className="gpoint-workspace-status"><span className="gpoint-status-icon">{icon}</span><div className="gpoint-workspace-copy"><h2>{title}</h2><p>{body}</p><StatusBadge status={`Public profile · ${status}`} tone={tone} /></div><ChevronRight className="gpoint-workspace-chevron" size={20} /></div>;
}

export function TelegramChannelCard({ title, subtitle = "Telegram channel", lastSync, status = "Connected", icon, avatarUrl, meta }: { title: string; subtitle?: string; lastSync?: string; status?: string; icon?: ReactNode; avatarUrl?: string | null; meta?: ReactNode }) {
  return <div className="gpoint-telegram-channel"><span className="gpoint-channel-avatar">{avatarUrl ? <AvatarImage src={avatarUrl} name={title} /> : icon ?? title.slice(0, 1).toUpperCase()}</span><div className="gpoint-channel-copy"><h2>{title}</h2><p>{subtitle}</p><StatusBadge status={status} tone="success" /></div><Send className="gpoint-channel-motif" size={42} strokeWidth={1.15} aria-hidden="true" /><ChevronRight className="gpoint-channel-chevron" size={20} />{(lastSync || meta) && <div className="gpoint-channel-meta"><span>Last sync</span><strong>{meta ?? lastSync}</strong></div>}</div>;
}

export function CreatorToolCard({ title, description, icon, onClick }: { title: string; description: string; icon: ReactNode; onClick?: () => void }) {
  return <button type="button" className="gpoint-tool-card" onClick={onClick}><span className="gpoint-tool-icon">{icon}</span><span className="gpoint-tool-copy"><strong>{title}</strong><small>{description}</small></span><ChevronRight className="gpoint-tool-chevron" size={18} /></button>;
}

export function ImportSettingsCard({ children }: { children: ReactNode }) { return <div className="gpoint-import-settings">{children}</div>; }

export function UnreadBadge({count}:{count:number}) { const text=badgeText(count); return text ? <span className="messages-unread-badge" aria-hidden="true">{text}</span> : null; }
