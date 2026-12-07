"use client";

import Link from "next/link";
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n-client";

type Tone = "primary" | "secondary" | "danger" | "quiet";

const TONES: Record<Tone, string> = {
  primary: "bg-brand text-on-brand shadow-[0_1px_0_rgba(0,0,0,0.12)] hover:bg-brand-strong active:translate-y-px",
  secondary: "border border-line bg-surface text-foreground hover:border-brand hover:text-brand active:translate-y-px",
  danger: "bg-danger text-on-brand hover:opacity-90 active:translate-y-px",
  quiet: "text-brand underline-offset-4 hover:underline",
};

const BUTTON_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-base font-medium transition-[background-color,border-color,color,transform] duration-150 disabled:cursor-not-allowed disabled:opacity-50";

export function buttonClass(tone: Tone = "primary", className = ""): string {
  return `${BUTTON_BASE} ${TONES[tone]} ${className}`;
}

export function Button({
  tone = "primary",
  busy = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; busy?: boolean }) {
  return (
    <button className={buttonClass(tone, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`size-4 motion-safe:animate-spin ${className}`}>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-h-12 rounded-lg border border-line bg-surface px-3 py-2 text-base transition-colors focus:border-brand"
        {...props}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Check({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" className="mt-0.5 size-5 shrink-0 accent-brand" {...props} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

export function YesNo({ legend, name, value, onChange }: { legend: string; name: string; value: boolean | null; onChange: (value: boolean) => void }) {
  const { t } = useI18n();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{legend}</legend>
      <div className="flex gap-4">
        {[true, false].map((option) => (
          <label key={String(option)} className="flex min-h-11 items-center gap-2">
            <input type="radio" name={name} className="size-5 accent-brand" checked={value === option} onChange={() => onChange(option)} />
            {option ? t.common.yes : t.common.no}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className}`}>{children}</section>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  const styles = {
    info: "border-line bg-surface",
    warn: "border-warn bg-warn-soft",
    error: "border-danger bg-danger-soft",
    ok: "border-brand bg-brand-soft",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border-l-4 px-4 py-3 ${styles}`}>
      {children}
    </div>
  );
}

export function StatusPill({ tone, children, testId }: { tone: "neutral" | "brand" | "warn" | "danger"; children: ReactNode; testId?: string }) {
  const styles = {
    neutral: "bg-surface-strong text-foreground",
    brand: "bg-brand-soft text-brand",
    warn: "bg-warn-soft text-warn",
    danger: "bg-danger-soft text-danger",
  }[tone];
  return (
    <span data-testid={testId} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium whitespace-nowrap ${styles}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

export function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : "generic";
}

export function ErrorMessage({ code }: { code: string | null }) {
  const { t } = useI18n();
  if (!code) return null;
  const messages = t.errors as Record<string, string>;
  return <Notice tone="error">{messages[code] ?? t.errors.generic}</Notice>;
}

export function ErrorState({ code, onRetry }: { code: string; onRetry: () => void | Promise<void> }) {
  const { t } = useI18n();
  const messages = t.errors as Record<string, string>;
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-danger/40 bg-danger-soft p-5">
      <p className="font-semibold">{t.states.errorTitle}</p>
      <p>{messages[code] ?? t.errors.generic}</p>
      <Button type="button" tone="secondary" onClick={() => void onRetry()}>
        {t.common.retry}
      </Button>
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line bg-surface p-6">
      <LedgerMark />
      <p className="text-lg font-semibold">{title}</p>
      <p className="max-w-prose text-muted">{body}</p>
      {action ? (
        <Link href={action.href} className={buttonClass("primary")}>
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}

function LedgerMark() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className="size-10 text-brand">
      <rect x="6" y="5" width="28" height="30" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12 14h16M12 20h16M12 26h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{children}</h1>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-md bg-surface-strong motion-safe:animate-pulse ${className}`} />;
}

export function Loading({ rows = 3 }: { rows?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{t.common.loading}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}
