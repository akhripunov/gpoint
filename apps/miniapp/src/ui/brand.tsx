import { GPointMonogram } from "../../../../packages/contracts/src/brand-monogram.js";
import type { ReactNode } from "react";

export function GPointLogo({ variant = "wordmark" }: { variant?: "wordmark" | "monogram" }) {
  return variant === "monogram"
    ? <GPointMonogram />
    : <span className="gpoint-logo" aria-label="GPoint">GPoint<span aria-hidden="true">•</span></span>;
}

export function GPointAppHeader({
  onHome,
  logo: logoOverride,
  subtitle,
  centered = false,
  className = "",
}: {
  onHome?: () => void;
  logo?: ReactNode;
  subtitle?: string;
  centered?: boolean;
  className?: string;
}) {
  const logo = logoOverride ?? <GPointLogo />;
  const brand = onHome
    ? <button type="button" className="gpoint-app-home" onClick={onHome} aria-label="GPoint home">{logo}{subtitle && <span className="gpoint-app-subtitle">{subtitle}</span>}</button>
    : <div className="gpoint-app-brand">{logo}{subtitle && <span className="gpoint-app-subtitle">{subtitle}</span>}</div>;

  if (centered) {
    return <header className={`gpoint-app-header gpoint-app-header-centered ${className}`}><div className="gpoint-header-center">{brand}</div></header>;
  }
  return <header className={`gpoint-app-header ${className}`}><div className="gpoint-header-brand">{brand}</div></header>;
}
