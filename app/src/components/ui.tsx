/**
 * Small design kit for the demo app: icons, cards, badges, buttons, stats.
 * Keeps spacing, radii, colours and type consistent across the manager and resident pages.
 */

import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// Icons (24px grid, 1.8 stroke, currentColor)
// ---------------------------------------------------------------------------

const PATHS = {
  vault: "M4 7h16v12H4zM4 7l2-3h12l2 3M12 11v4M10 13h4",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3",
  vote: "M9 12l2 2 4-4M4 5h16v14H4z",
  check: "M5 12l4.5 4.5L19 7",
  x: "M6 6l12 12M18 6L6 18",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM9 12l2 2 4-4",
  alert: "M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  arrowIn: "M12 4v12M6 10l6 6 6-6M5 20h14",
  arrowOut: "M12 20V8M6 14l6-6 6 6M5 4h14",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8",
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  sparkles: "M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9zM19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  reset: "M4 4v6h6M20 20v-6h-6M5.5 15A7 7 0 0 0 18 17.5M18.5 9A7 7 0 0 0 6 6.5",
  wallet: "M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zM16 14h.01",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  chevron: "M9 6l6 6-6 6",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

export function Card({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section
      id={id}
      className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.08)] ${className}`}
    >
      {children}
    </section>
  );
}

const TONE_ICON = {
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  violet: "bg-violet-50 text-violet-700 ring-violet-100",
  amber: "bg-amber-50 text-amber-700 ring-amber-100",
  red: "bg-red-50 text-red-700 ring-red-100",
  slate: "bg-slate-50 text-slate-600 ring-slate-200",
} as const;
export type Tone = keyof typeof TONE_ICON;

export function IconTile({ name, tone = "slate", size = "md" }: { name: IconName; tone?: Tone; size?: "sm" | "md" }) {
  const box = size === "sm" ? "h-8 w-8 rounded-lg" : "h-10 w-10 rounded-xl";
  const icon = size === "sm" ? "h-4 w-4" : "h-5 w-5";
  return (
    <span className={`grid shrink-0 place-items-center ring-1 ring-inset ${box} ${TONE_ICON[tone]}`}>
      <Icon name={name} className={icon} />
    </span>
  );
}

/** Card header: icon, title, optional subtitle and count, and actions on the right. */
export function CardHeader(props: {
  icon: IconName;
  tone?: Tone;
  title: string;
  subtitle?: ReactNode;
  count?: number;
  right?: ReactNode;
}) {
  const { icon, tone = "slate", title, subtitle, count, right } = props;
  return (
    <div className="flex flex-wrap items-start gap-3 border-b border-slate-100 px-5 py-4">
      <IconTile name={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
          {title}
          {count !== undefined && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-600">{count}</span>
          )}
        </h2>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function EmptyState({ icon, title, body }: { icon: IconName; title: string; body?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-50 text-slate-500 ring-1 ring-slate-200">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-800">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-slate-500">{body}</p>}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`block animate-pulse rounded-md bg-slate-100 ${className}`} />;
}

// ---------------------------------------------------------------------------
// Badges and buttons
// ---------------------------------------------------------------------------

const BADGE = {
  emerald: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  solidRed: "bg-red-600 text-white ring-red-600",
} as const;

export function Badge({ tone = "slate", children, dot }: { tone?: keyof typeof BADGE; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[tone]}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

const BUTTON = {
  primary: "bg-emerald-700 text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-emerald-700",
  violet: "bg-violet-700 text-white shadow-sm hover:bg-violet-800 focus-visible:outline-violet-700",
  secondary: "bg-white text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus-visible:outline-slate-500",
  soft: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100 focus-visible:outline-emerald-700",
  danger: "bg-red-600 text-white shadow-sm hover:bg-red-700 focus-visible:outline-red-600",
  dangerSoft: "bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50 focus-visible:outline-red-600",
  ghost: "text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-slate-500",
} as const;

export function Button(props: {
  variant?: keyof typeof BUTTON;
  size?: "sm" | "md" | "lg";
  icon?: IconName;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  const { variant = "primary", size = "md", icon, onClick, disabled, title, className = "", children } = props;
  const sizes = {
    sm: "h-8 gap-1.5 rounded-lg px-3 text-[13px]",
    md: "h-10 gap-2 rounded-xl px-4 text-sm",
    lg: "h-12 gap-2 rounded-xl px-5 text-[15px]",
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex shrink-0 items-center justify-center font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${sizes[size]} ${BUTTON[variant]} ${className}`}
    >
      {icon && <Icon name={icon} className={size === "sm" ? "h-4 w-4" : "h-[18px] w-[18px]"} />}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export function StatTile(props: {
  icon: IconName;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  const { icon, label, value, hint, tone = "slate", className = "" } = props;
  return (
    <Card className={`p-4 sm:p-5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <IconTile name={icon} tone={tone} size="sm" />
      </div>
      <p className="mt-3 text-lg font-semibold tracking-tight tabular-nums text-slate-900 sm:text-2xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Card>
  );
}
