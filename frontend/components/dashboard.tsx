"use client";

import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { bankName } from "@/components/cases";
import { Page, Protected } from "@/components/shell";
import { Button, buttonClass, ErrorMessage, errorCode, ErrorState, Notice, PageTitle, Skeleton, StatusPill } from "@/components/ui";
import { api } from "@/lib/api";
import { dateParts, day, money } from "@/lib/format";
import { useI18n } from "@/lib/i18n-client";
import { annexRow, issueKind, TAT_CIRCULAR } from "@/lib/rules";
import { useSession } from "@/lib/session";
import { fill, pathFor } from "@/lib/text";
import type { CaseState, CaseSummary, Finding, Notification, Statement } from "@/lib/types";
import { useLoad } from "@/lib/use-load";

type Summary = { findings: Finding[]; cases: CaseSummary[]; notifications: Notification[]; statements: Statement[] };
type Bucket = "found" | "filed" | "resolved" | "check";
type Filter = Bucket | "all";

const FILTERS: Filter[] = ["all", "found", "filed", "resolved", "check"];
const TRACK: Exclude<Bucket, "check">[] = ["found", "filed", "resolved"];
const FILED_STATES = new Set<CaseState>(["sent_to_bank", "awaiting_reply", "escalation_eligible", "escalated", "expired"]);
const RESOLVED_STATES = new Set<CaseState>(["resolved", "closed"]);
const SHOWN_LEVELS = new Set(["claim", "worth_checking", "needs_user_input"]);
const TRACK_COLORS: Record<Exclude<Bucket, "check">, string> = { found: "bg-gold", filed: "bg-on-vault-muted", resolved: "bg-on-vault" };

async function loadSummary(): Promise<Summary> {
  const [findings, cases, notifications, statements] = await Promise.all([
    api<Finding[]>("/findings"),
    api<CaseSummary[]>("/cases"),
    api<Notification[]>("/notifications?unread_only=true"),
    api<Statement[]>("/statements"),
  ]);
  return { findings, cases, notifications, statements };
}

export function impact(findings: Finding[], cases: CaseSummary[]) {
  const claims = findings.filter((item) => item.level === "claim" && item.status !== "dismissed");
  const owed = new Map(claims.map((item) => [item.id, item.amount_owed_paise ?? 0]));
  const sent = cases.filter((item) => item.state !== "draft");
  return {
    found: claims.reduce((sum, item) => sum + (item.amount_owed_paise ?? 0), 0),
    claimed: sent.flatMap((item) => item.finding_ids).reduce((sum, id) => sum + (owed.get(id) ?? 0), 0),
    recovered: cases.reduce((sum, item) => sum + (item.recovered_paise ?? 0), 0),
  };
}

function caseIndex(cases: CaseSummary[]): Map<string, CaseSummary> {
  return new Map(cases.flatMap((summary) => summary.finding_ids.map((id) => [id, summary] as const)));
}

function bucketOf(finding: Finding, summary: CaseSummary | undefined): Bucket {
  if (summary && RESOLVED_STATES.has(summary.state)) return "resolved";
  if (summary && FILED_STATES.has(summary.state)) return "filed";
  return finding.level === "claim" ? "found" : "check";
}

function onlyBank(statements: Statement[]): string | null {
  const codes = new Set(statements.map((item) => item.bank_code).filter((code): code is string => Boolean(code)));
  return codes.size === 1 ? [...codes][0] : null;
}

function caseTone(state: CaseState): "neutral" | "brand" | "warn" | "danger" {
  if (RESOLVED_STATES.has(state)) return "brand";
  if (state === "expired") return "danger";
  return state === "draft" ? "neutral" : "warn";
}

function ResendVerification({ email }: { email: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<string | null>(null);
  async function resend() {
    try {
      await api("/auth/resend-verification", { method: "POST", auth: false, body: { email } });
      setState("sent");
    } catch (problem) {
      setState(errorCode(problem));
    }
  }
  return (
    <Notice tone="warn">
      <p>{fill(t.dashboard.verifyBanner, { email })}</p>
      {state === "sent" ? (
        <p className="mt-2">{t.auth.resent}</p>
      ) : (
        <button type="button" className="mt-2 font-medium underline" onClick={resend}>
          {t.auth.resend}
        </button>
      )}
      {state && state !== "sent" ? <ErrorMessage code={state} /> : null}
    </Notice>
  );
}

type Counts = Record<Exclude<Bucket, "check">, number>;

function Hero({ found, claimed, recovered, counts, onPick }: { found: number; claimed: number; recovered: number; counts: Counts; onPick: (filter: Filter) => void }) {
  const { lang, t } = useI18n();
  const total = counts.found + counts.filed + counts.resolved;
  return (
    <section data-testid="impact" aria-labelledby="claim-total" className="on-vault relative overflow-hidden rounded-2xl bg-vault text-on-vault">
      <div aria-hidden="true" className="h-1 bg-gold" />
      <div className="flex flex-col gap-6 p-5 sm:p-8">
        <div className="flex flex-col gap-1">
          <p id="claim-total" className="text-base text-on-vault-muted">
            {total > 0 ? t.home.canClaim : t.home.nothingYet}
          </p>
          <m.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="text-5xl leading-none font-semibold tracking-tight tabular-nums sm:text-6xl"
          >
            {money(found, lang)}
          </m.p>
          <p className="mt-2 text-on-vault-muted">
            {total === 0 ? t.home.nothingYetBody : total === 1 ? t.home.fromOneClaim : fill(t.home.fromClaims, { count: total })}
          </p>
        </div>
        {total > 0 ? (
          <div className="flex flex-col gap-3">
            <p className="sr-only">{t.home.progressLabel}</p>
            <div aria-hidden="true" className="flex h-2 gap-1 overflow-hidden rounded-full">
              {TRACK.filter((bucket) => counts[bucket] > 0).map((bucket, index) => (
                <m.span
                  key={bucket}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.5, delay: 0.15 + index * 0.08 }}
                  style={{ flexGrow: counts[bucket], originX: 0 }}
                  className={`block basis-0 rounded-full ${TRACK_COLORS[bucket]}`}
                />
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {TRACK.map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => onPick(bucket)}
                  className="flex min-h-14 flex-col items-start rounded-lg border border-vault-line px-3 py-2 text-left transition-colors hover:border-gold"
                >
                  <span className="text-2xl font-semibold tabular-nums">{counts[bucket]}</span>
                  <span className="flex items-center gap-1.5 text-sm text-on-vault-muted">
                    <span aria-hidden="true" className={`size-2 rounded-full ${TRACK_COLORS[bucket]}`} />
                    {t.home[bucket]}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Link href={pathFor(lang, "/upload")} className={buttonClass("secondary", "self-start border-gold bg-transparent text-on-vault hover:border-on-vault hover:text-on-vault")}>
            {t.dashboard.uploadCta}
          </Link>
        )}
        {claimed > 0 || recovered > 0 ? (
          <div className="flex flex-col gap-1 border-t border-vault-line pt-4 text-sm text-on-vault-muted sm:flex-row sm:gap-6">
            {recovered > 0 ? <p className="font-medium text-on-vault">{fill(t.home.recovered, { amount: money(recovered, lang) })}</p> : null}
            {claimed > 0 ? <p>{fill(t.home.inComplaints, { amount: money(claimed, lang) })}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function DateBlock({ iso }: { iso: string | null }) {
  const { lang } = useI18n();
  if (!iso) return <span className="w-12 shrink-0" />;
  const parts = dateParts(iso, lang);
  return (
    <span className="flex w-12 shrink-0 flex-col items-center rounded-lg border border-line py-1 leading-tight">
      <span className="text-lg font-semibold tabular-nums">{parts.day}</span>
      <span className="text-xs text-muted">{parts.month}</span>
      <span className="text-[0.7rem] text-muted tabular-nums">{parts.year}</span>
    </span>
  );
}

type RowProps = { finding: Finding; summary: CaseSummary | undefined; bank: string | null };

function IssueAction({ finding, summary }: { finding: Finding; summary: CaseSummary | undefined }) {
  const { lang, t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function claim() {
    setBusy(true);
    setError(null);
    try {
      const created = await api<CaseSummary>("/cases", { method: "POST", body: { finding_ids: [finding.id], language: lang } });
      router.push(pathFor(lang, `/cases/${created.id}`));
    } catch (problem) {
      setError(errorCode(problem));
      setBusy(false);
    }
  }

  if (summary) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <StatusPill tone={caseTone(summary.state)}>{t.cases.state[summary.state]}</StatusPill>
        <Link href={pathFor(lang, `/cases/${summary.id}`)} className={buttonClass("secondary", "min-h-10 py-1.5")}>
          {t.home.viewComplaint}
        </Link>
      </div>
    );
  }
  if (finding.question) {
    return (
      <Link href={pathFor(lang, "/findings")} className={buttonClass("secondary", "min-h-10 py-1.5")}>
        {t.home.answer}
      </Link>
    );
  }
  if (finding.level !== "claim") {
    return (
      <Link href={pathFor(lang, "/findings")} className={buttonClass("secondary", "min-h-10 py-1.5")}>
        {t.home.check}
      </Link>
    );
  }
  return (
    <div className="flex flex-col items-end gap-2">
      <Button type="button" onClick={claim} busy={busy} className="min-w-28">
        {busy ? t.home.claiming : t.home.claim}
      </Button>
      {error ? (
        <div className="w-full sm:max-w-sm">
          <ErrorMessage code={error} />
        </div>
      ) : null}
    </div>
  );
}

function IssueRow({ finding, summary, bank }: RowProps) {
  const { lang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const row = annexRow(finding);
  const amount = finding.level === "claim" ? finding.amount_owed_paise : null;
  const shownBank = summary ? bankName(summary.bank_code) : bank ? bankName(bank) : t.home.bankUnknown;
  const late = finding.delay_days ? (finding.delay_days === 1 ? t.home.lateByOne : fill(t.home.lateBy, { days: finding.delay_days })) : null;

  return (
    <li className="border-b border-line last:border-b-0">
      <div className="flex gap-3 px-4 pt-4 sm:px-5">
        <DateBlock iso={finding.t_date} />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((value) => !value)}
          className="group flex min-w-0 flex-1 items-start justify-between gap-3 rounded-md text-left"
        >
          <span className="flex min-w-0 flex-col gap-1">
            <span className="font-semibold text-pretty group-hover:text-brand">{t.home.kinds[issueKind(finding)]}</span>
            <span className="text-sm text-muted">
              {shownBank}
              {late ? `, ${late}` : ""}
            </span>
            {finding.accruing ? <span className="text-sm font-medium text-warn">{t.home.accruing}</span> : null}
          </span>
          <span className="flex shrink-0 items-start gap-2">
            <span className={`text-right text-lg font-semibold tabular-nums ${amount !== null ? "text-brand" : "text-muted"}`}>
              {amount !== null ? money(amount, lang) : <span className="text-sm font-normal">{t.home.noAmount}</span>}
            </span>
            <m.svg
              viewBox="0 0 20 20"
              aria-hidden="true"
              animate={{ rotate: open ? 180 : 0 }}
              className="mt-1.5 size-4 text-muted"
            >
              <path d="m5 8 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </m.svg>
          </span>
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open ? (
          <m.div
            id={detailsId}
            key="details"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="overflow-hidden"
          >
            <div className="ml-15 flex flex-col gap-3 px-4 pt-3 text-sm sm:px-5">
              <p className="text-pretty">
                {finding.why}
                {lang === "hi" ? <span className="block text-xs text-muted">{t.common.englishOnly}</span> : null}
              </p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                {finding.t_date ? (
                  <>
                    <dt className="text-muted">{t.home.txnDate}</dt>
                    <dd className="tabular-nums">{day(finding.t_date)}</dd>
                  </>
                ) : null}
                {finding.r_date ? (
                  <>
                    <dt className="text-muted">{t.home.reversalDate}</dt>
                    <dd className="tabular-nums">{day(finding.r_date)}</dd>
                  </>
                ) : null}
                <dt className="text-muted">{t.home.rule}</dt>
                <dd>{row ? fill(t.home.ruleRow, { circular: TAT_CIRCULAR, row }) : t.home.noRule}</dd>
                <dt className="text-muted">{t.home.confidence}</dt>
                <dd>{t.findings.confidence[finding.confidence]}</dd>
                {finding.already_paid_paise > 0 ? (
                  <>
                    <dt className="text-muted">{t.home.compensation}</dt>
                    <dd>{fill(t.findings.alreadyPaid, { amount: money(finding.already_paid_paise, lang) })}</dd>
                  </>
                ) : null}
              </dl>
              {finding.level === "claim" && !summary ? <p className="text-muted">{t.home.claimNote}</p> : null}
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
      <div className="flex justify-end px-4 pt-3 pb-4 sm:px-5">
        <IssueAction finding={finding} summary={summary} />
      </div>
    </li>
  );
}

function IssueList({ findings, cases, bank, filter, setFilter }: { findings: Finding[]; cases: Map<string, CaseSummary>; bank: string | null; filter: Filter; setFilter: (filter: Filter) => void }) {
  const { lang, t } = useI18n();
  const shown = findings.filter((finding) => filter === "all" || bucketOf(finding, cases.get(finding.id)) === filter);
  const counts = Object.fromEntries(
    FILTERS.map((item) => [item, item === "all" ? findings.length : findings.filter((finding) => bucketOf(finding, cases.get(finding.id)) === item).length]),
  ) as Record<Filter, number>;

  return (
    <section aria-labelledby="issues-title" className="flex flex-col gap-3" id="issues">
      <div className="flex flex-col gap-1">
        <h2 id="issues-title" className="text-xl font-semibold tracking-tight">
          {t.home.issues}
        </h2>
        {findings.length > 0 ? <p className="text-sm text-muted">{t.home.issuesHint}</p> : null}
      </div>
      {findings.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line bg-surface p-6">
          <p className="text-lg font-semibold">{t.home.noIssues}</p>
          <p className="max-w-prose text-muted">{t.home.noIssuesBody}</p>
          <Link href={pathFor(lang, "/upload")} className={buttonClass("primary")}>
            {t.dashboard.uploadCta}
          </Link>
        </div>
      ) : (
        <>
          <div role="group" aria-label={t.home.filterLabel} className="flex flex-wrap gap-2">
            {FILTERS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                onClick={() => setFilter(item)}
                className="flex min-h-10 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm transition-colors hover:border-brand aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
              >
                {t.home.filters[item]}
                <span className="tabular-nums opacity-75">{counts[item]}</span>
              </button>
            ))}
          </div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div aria-hidden="true" className="hidden border-b border-line bg-surface-strong px-5 py-2 text-sm text-muted sm:flex sm:justify-between">
              <span>{t.common.date}</span>
              <span>{t.home.compensation}</span>
            </div>
            <m.ul key={filter} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
              {shown.length === 0 ? <li className="px-5 py-8 text-center text-muted">{t.home.noneInFilter}</li> : null}
              {shown.map((finding) => (
                <IssueRow key={finding.id} finding={finding} summary={cases.get(finding.id)} bank={bank} />
              ))}
            </m.ul>
          </div>
        </>
      )}
    </section>
  );
}

function Updates({ items, onDismiss }: { items: Notification[]; onDismiss: (id: string) => void }) {
  const { lang, t } = useI18n();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="updates" className="flex flex-col gap-2">
      <h2 id="updates" className="text-lg font-semibold">
        {t.dashboard.notifications}
      </h2>
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <m.div key={item.id} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.16 }}>
            <Notice tone="warn">
              <p>{item.message}</p>
              <div className="mt-2 flex gap-4 text-sm font-medium">
                {item.case_id ? (
                  <Link href={pathFor(lang, `/cases/${item.case_id}`)} className="underline">
                    {t.cases.open}
                  </Link>
                ) : null}
                <button type="button" className="underline" onClick={() => onDismiss(item.id)}>
                  {t.dashboard.dismiss}
                </button>
              </div>
            </Notice>
          </m.div>
        ))}
      </AnimatePresence>
    </section>
  );
}

function Aside() {
  const { lang, t } = useI18n();
  return (
    <aside className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">{t.home.uploadTitle}</h2>
        <p className="text-sm text-muted">{t.home.uploadBody}</p>
        <Link href={pathFor(lang, "/upload")} className={buttonClass("primary")}>
          {t.dashboard.uploadCta}
        </Link>
        <Link href={pathFor(lang, "/statements")} className="text-sm font-medium text-brand underline-offset-4 hover:underline">
          {t.home.statementsLink}
        </Link>
      </section>
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">{t.home.howTitle}</h2>
        <ol className="flex flex-col gap-3">
          {t.home.how.map((line, index) => (
            <li key={line} className="flex gap-3 text-sm">
              <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand">
                {index + 1}
              </span>
              <span className="pt-0.5">{line}</span>
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

function DashboardSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <span className="sr-only">{t.common.loading}</span>
      <div className="flex flex-col gap-6">
        <div className="flex h-64 flex-col gap-4 rounded-2xl bg-vault p-6 sm:p-8">
          <div className="h-4 w-28 rounded bg-vault-line motion-safe:animate-pulse" />
          <div className="h-12 w-48 rounded bg-vault-line motion-safe:animate-pulse" />
          <div className="mt-auto h-14 rounded-lg bg-vault-line motion-safe:animate-pulse" />
        </div>
        <div className="flex flex-col divide-y divide-line rounded-xl border border-line bg-surface">
          {[0, 1, 2].map((item) => (
            <div key={item} className="flex gap-3 p-4">
              <Skeleton className="h-14 w-12" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/3" />
              </div>
              <Skeleton className="h-5 w-16" />
            </div>
          ))}
        </div>
      </div>
      <Skeleton className="hidden h-48 rounded-xl lg:block" />
    </div>
  );
}

function DashboardBody() {
  const { lang, t } = useI18n();
  const { me } = useSession();
  const summary = useLoad(loadSummary);
  const [filter, setFilter] = useState<Filter>("all");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  async function dismiss(id: string) {
    setHidden((current) => new Set(current).add(id));
    await api(`/notifications/${id}/read`, { method: "POST" }).catch(() => undefined);
  }

  function pick(next: Filter) {
    setFilter(next);
    document.getElementById("issues")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (summary.error && !summary.data) return <ErrorState code={summary.error} onRetry={summary.reload} />;
  if (!summary.data || !me) return <DashboardSkeleton />;
  const { findings, cases, notifications, statements } = summary.data;
  const byFinding = caseIndex(cases);
  const totals = impact(findings, cases);
  const issues = findings.filter((finding) => (SHOWN_LEVELS.has(finding.level) && finding.status !== "dismissed") || byFinding.has(finding.id));
  const claims = issues.filter((finding) => finding.level === "claim");
  const counts: Counts = { found: 0, filed: 0, resolved: 0 };
  for (const finding of claims) {
    const bucket = bucketOf(finding, byFinding.get(finding.id));
    if (bucket !== "check") counts[bucket] += 1;
  }
  const questions = issues.filter((finding) => finding.question && !byFinding.has(finding.id)).length;
  const updates = notifications.filter((item) => !hidden.has(item.id));

  return (
    <div className="flex flex-col gap-6">
      {!me.email_verified ? <ResendVerification email={me.email} /> : null}
      {!me.consent_active ? <Notice tone="warn">{t.dashboard.consentBanner}</Notice> : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-6">
          <Hero found={totals.found} claimed={totals.claimed} recovered={totals.recovered} counts={counts} onPick={pick} />
          {questions > 0 ? (
            <div className="flex flex-col gap-3 rounded-xl border border-warn/40 bg-warn-soft p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="font-medium">{questions === 1 ? t.home.questionsWaitingOne : fill(t.home.questionsWaiting, { count: questions })}</p>
              <Link href={pathFor(lang, "/findings")} className={buttonClass("secondary", "shrink-0")}>
                {t.home.answerNow}
              </Link>
            </div>
          ) : null}
          <Updates items={updates} onDismiss={dismiss} />
          {statements.length === 0 && issues.length === 0 ? null : (
            <IssueList findings={issues} cases={byFinding} bank={onlyBank(statements)} filter={filter} setFilter={setFilter} />
          )}
        </div>
        <Aside />
      </div>
    </div>
  );
}

export function Dashboard() {
  const { t } = useI18n();
  return (
    <Page wide>
      <PageTitle>{t.home.greeting}</PageTitle>
      <Protected>
        <DashboardBody />
      </Protected>
    </Page>
  );
}
