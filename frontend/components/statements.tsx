"use client";

import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";

import { Page, Protected } from "@/components/shell";
import { Button, buttonClass, EmptyState, ErrorMessage, errorCode, ErrorState, Field, Loading, Notice, PageTitle, Spinner, StatusPill } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { day } from "@/lib/format";
import { useI18n } from "@/lib/i18n-client";
import { useSession } from "@/lib/session";
import { fill, pathFor } from "@/lib/text";
import type { FileKind, PresignOut, Statement } from "@/lib/types";
import { useLoad } from "@/lib/use-load";

const MAX_BYTES = 10 * 1024 * 1024;
const POLL_MS = 2500;
const SLOW_AFTER_MS = 45_000;
const BUSY_STATUSES = new Set(["queued", "parsing", "awaiting_upload"]);
const STOPPED_STATUSES = new Set(["needs_review", "failed"]);
const KINDS: Record<string, FileKind> = { pdf: "pdf", csv: "csv", txt: "csv", xls: "xls", xlsx: "xlsx" };
const MACRO_EXTENSIONS = new Set(["xlsm", "xltm", "xlam", "xla"]);
const ACCEPT = ".pdf,.csv,.txt,.xls,.xlsx";
const STEPS = ["check", "send", "read", "find"] as const;

type Step = (typeof STEPS)[number];
type StepState = "waiting" | "active" | "done" | "failed";
type Phase = "idle" | "check" | "send" | "processing" | "done" | "password" | "stopped";

function extensionOf(file: File): string {
  return file.name.includes(".") ? (file.name.split(".").pop()?.toLowerCase() ?? "") : "";
}

function kindOf(file: File): FileKind | null {
  return KINDS[extensionOf(file)] ?? null;
}

function fileProblem(file: File): string | null {
  if (MACRO_EXTENSIONS.has(extensionOf(file))) return "file_macros";
  if (!kindOf(file)) return "file_type";
  if (file.size > MAX_BYTES) return "file_too_large";
  return null;
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function putFile(url: string, file: File, contentType: string): Promise<void> {
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": contentType }, body: file }).catch(() => null);
  if (!response?.ok) throw new ApiError(409, "upload_incomplete", "upload failed");
}

function statusTone(status: string): "neutral" | "brand" | "warn" | "danger" {
  if (status === "parsed") return "brand";
  if (STOPPED_STATUSES.has(status)) return "danger";
  return status === "needs_password" ? "warn" : "neutral";
}

function stepStates(phase: Phase, statement: Statement | null): Record<Step, StepState> {
  const reading = statement?.status === "parsing" && statement.rows_parsed !== null;
  const order: Record<Phase, number> = { idle: -1, check: 0, send: 1, processing: reading ? 3 : 2, password: 2, stopped: 2, done: 4 };
  const current = order[phase];
  const failed = phase === "stopped" || phase === "password";
  return Object.fromEntries(
    STEPS.map((step, index) => [step, index < current ? "done" : index === current ? (failed ? "failed" : "active") : "waiting"]),
  ) as Record<Step, StepState>;
}

export function ProcessingGate({ children }: { children: React.ReactNode }) {
  const { me } = useSession();
  const { lang, t } = useI18n();
  if (me && !me.email_verified) return <Notice tone="warn">{t.errors.email_not_verified}</Notice>;
  if (me && !me.consent_active) {
    return (
      <Notice tone="warn">
        {t.errors.consent_withdrawn}{" "}
        <Link href={pathFor(lang, "/settings")} className="underline">
          {t.nav.settings}
        </Link>
      </Notice>
    );
  }
  return <>{children}</>;
}

function StepIcon({ state, index }: { state: StepState; index: number }) {
  const styles = {
    waiting: "border-line bg-surface text-muted",
    active: "border-brand bg-brand-soft text-brand",
    done: "border-brand bg-brand text-on-brand",
    failed: "border-danger bg-danger-soft text-danger",
  }[state];
  return (
    <span className={`grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-semibold transition-colors ${styles}`}>
      {state === "active" ? <Spinner /> : null}
      {state === "done" ? (
        <m.svg viewBox="0 0 20 20" aria-hidden="true" className="size-4" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          <path d="m4.5 10.5 3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </m.svg>
      ) : null}
      {state === "failed" ? "!" : null}
      {state === "waiting" ? index + 1 : null}
    </span>
  );
}

function Stepper({ phase, statement }: { phase: Phase; statement: Statement | null }) {
  const { t } = useI18n();
  const states = stepStates(phase, statement);
  const statuses = t.statements.status as Record<string, string>;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t.uploadFlow.progressLabel}</h2>
        {statement ? (
          <StatusPill tone={statusTone(statement.status)} testId="statement-status">
            {statuses[statement.status] ?? statement.status}
          </StatusPill>
        ) : null}
      </div>
      <ol aria-label={t.uploadFlow.progressLabel} className="flex flex-col">
        {STEPS.map((step, index) => (
          <li key={step} className="flex gap-3">
            <div className="flex flex-col items-center">
              <StepIcon state={states[step]} index={index} />
              {index < STEPS.length - 1 ? (
                <span aria-hidden="true" className="relative my-1 w-0.5 flex-1 overflow-hidden rounded bg-line">
                  <m.span
                    className="absolute inset-0 origin-top bg-brand"
                    initial={false}
                    animate={{ scaleY: states[step] === "done" ? 1 : 0 }}
                    transition={{ duration: 0.3 }}
                  />
                </span>
              ) : null}
            </div>
            <div className="flex min-h-12 flex-col pb-3">
              <span className={`font-medium ${states[step] === "waiting" ? "text-muted" : ""}`}>{t.uploadFlow.steps[step]}</span>
              <span className="text-sm text-muted">{t.uploadFlow.stepState[states[step]]}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PasswordRetry({ statement, onDone }: { statement: Statement; onDone: () => Promise<void> | void }) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api(`/statements/${statement.id}/password`, { method: "POST", body: { password: form.get("password") } });
      setError(null);
      await onDone();
    } catch (problem) {
      setError(errorCode(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label={t.upload.password} name="password" type="password" autoComplete="off" hint={t.upload.passwordNote} required />
      <ErrorMessage code={error} />
      <Button type="submit" tone="secondary" busy={busy} className="self-start">
        {t.statements.passwordButton}
      </Button>
    </form>
  );
}

function Dropzone({ file, detected, invalid, onFile }: { file: File | null; detected: FileKind | null; invalid: boolean; onFile: (file: File | null) => void }) {
  const { t } = useI18n();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    onFile(event.currentTarget.files?.[0] ?? null);
  }

  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setOver(false);
    const files = event.dataTransfer.files;
    if (!input.current || files.length === 0) return;
    input.current.files = files;
    onFile(files[0]);
  }

  return (
    <div className="flex flex-col gap-2">
      <input ref={input} id={id} name="file" type="file" accept={ACCEPT} onChange={choose} required className="peer sr-only" />
      <label
        htmlFor={id}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand ${
          over ? "border-brand bg-brand-soft" : invalid ? "border-danger bg-danger-soft" : file ? "border-brand/60 bg-surface" : "border-line bg-surface hover:border-brand"
        }`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-9 text-brand">
          <path d="M12 15V4m0 0-4 4m4-4 4 4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-lg font-semibold">{file ? file.name : t.uploadFlow.drop}</span>
        {file ? <span className="text-sm text-muted tabular-nums">{sizeLabel(file.size)}</span> : null}
        <span className="text-sm font-medium text-brand">{file ? t.uploadFlow.change : t.uploadFlow.dropHint}</span>
        <span className="text-sm text-muted">{t.upload.file}</span>
      </label>
      {detected ? (
        <p data-testid="detected-format" className="text-sm font-medium text-brand">
          {fill(t.upload.detected, { format: detected.toUpperCase() })}
        </p>
      ) : null}
    </div>
  );
}

function UploadForm() {
  const { lang, t } = useI18n();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [detected, setDetected] = useState<FileKind | null>(null);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [duplicate, setDuplicate] = useState(false);
  const [slow, setSlow] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [statementId, setStatementId] = useState<string | null>(null);

  const refresh = useCallback(async (id: string) => {
    const all = await api<Statement[]>("/statements");
    const current = all.find((item) => item.id === id) ?? null;
    if (!current) return;
    setStatement(current);
    if (current.status === "parsed") setPhase("done");
    else if (current.status === "needs_password") setPhase("password");
    else if (STOPPED_STATUSES.has(current.status)) setPhase("stopped");
    else setPhase("processing");
  }, []);

  useEffect(() => {
    if (phase !== "processing" || !statementId) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      setSlow(Date.now() - started > SLOW_AFTER_MS);
      refresh(statementId).catch(() => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [phase, statementId, refresh]);

  function pickFile(next: File | null) {
    setFile(next);
    setDetected(next ? kindOf(next) : null);
    setError(next ? fileProblem(next) : null);
  }

  function restart() {
    setPhase("idle");
    setError(null);
    setFile(null);
    setDetected(null);
    setStatement(null);
    setStatementId(null);
    setDuplicate(false);
    setSlow(false);
    setFormKey((key) => key + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const chosen = form.get("file");
    const password = String(form.get("password") ?? "");
    setError(null);
    if (!(chosen instanceof File) || chosen.size === 0) return;
    const problem = fileProblem(chosen);
    const kind = kindOf(chosen);
    if (problem || !kind) return setError(problem ?? "file_type");
    try {
      setPhase("check");
      const sha256 = await sha256Hex(chosen);
      const presign = await api<PresignOut>("/statements/presign", {
        method: "POST",
        body: { sha256, size_bytes: chosen.size, file_kind: kind, file_name: chosen.name },
      });
      setPhase("send");
      if (!presign.duplicate && presign.upload_url) {
        await putFile(presign.upload_url, chosen, presign.content_type);
        await api(`/statements/${presign.statement_id}/confirm`, {
          method: "POST",
          body: { password: password || null },
        });
      }
      setDuplicate(presign.duplicate);
      setStatementId(presign.statement_id);
      setPhase("processing");
      await refresh(presign.statement_id);
    } catch (problem) {
      setError(errorCode(problem));
      setPhase("idle");
    }
  }

  if (phase === "idle" || phase === "check" || phase === "send") {
    const working = phase !== "idle";
    return (
      <form key={formKey} onSubmit={submit} className="flex flex-col gap-5">
        <p data-testid="accepted-formats" className="text-sm text-muted">
          {t.upload.formats}
        </p>
        <Dropzone file={file} detected={detected} invalid={error !== null} onFile={pickFile} />
        {detected === "pdf" || detected === null ? (
          <Field label={t.upload.password} name="password" type="password" autoComplete="off" hint={t.upload.passwordNote} />
        ) : (
          <p className="text-sm text-muted">{t.upload.sheetNote}</p>
        )}
        <AnimatePresence initial={false}>
          {error ? (
            <m.div key={error} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <ErrorMessage code={error} />
            </m.div>
          ) : null}
        </AnimatePresence>
        {working ? (
          <div aria-live="polite" className="rounded-xl border border-line bg-surface p-5">
            <Stepper phase={phase} statement={null} />
          </div>
        ) : null}
        <Button type="submit" busy={working} className="w-full sm:w-auto sm:self-start">
          {phase === "check" ? t.upload.hashing : phase === "send" ? t.upload.uploading : t.upload.button}
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {duplicate ? <Notice>{t.upload.duplicate}</Notice> : null}
      <div aria-live="polite" className="rounded-xl border border-line bg-surface p-5">
        <Stepper phase={phase} statement={statement} />
      </div>
      {phase === "processing" && slow ? <Notice>{t.uploadFlow.slow}</Notice> : null}
      {phase === "done" && statement ? (
        <m.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-3 rounded-xl border border-brand bg-brand-soft p-5">
          <p className="text-lg font-semibold">{t.uploadFlow.doneTitle}</p>
          {statement.rows_parsed !== null ? <p>{fill(t.uploadFlow.doneBody, { rows: statement.rows_parsed })}</p> : null}
          {statement.analysis_note ? <p className="text-sm">{statement.analysis_note}</p> : null}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href={pathFor(lang, "/dashboard")} className={buttonClass("primary")}>
              {t.uploadFlow.doneCta}
            </Link>
            <Button type="button" tone="secondary" onClick={restart}>
              {t.uploadFlow.another}
            </Button>
          </div>
        </m.div>
      ) : null}
      {phase === "password" && statement ? (
        <div className="flex flex-col gap-3 rounded-xl border border-warn/50 bg-warn-soft p-5">
          <p className="text-lg font-semibold">{t.uploadFlow.passwordTitle}</p>
          <p className="text-sm">{t.uploadFlow.passwordBody}</p>
          <PasswordRetry
            statement={statement}
            onDone={() => {
              setPhase("processing");
            }}
          />
        </div>
      ) : null}
      {phase === "stopped" && statement ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger-soft p-5">
          <p className="text-lg font-semibold">{t.uploadFlow.failedTitle}</p>
          <p>{statement.analysis_note ?? t.uploadFlow.unsupported}</p>
          {statement.analysis_note && lang === "hi" ? <p className="text-xs">{t.common.englishOnly}</p> : null}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="button" onClick={restart}>
              {t.uploadFlow.tryAgain}
            </Button>
            <Link href={pathFor(lang, "/guide")} className={buttonClass("secondary")}>
              {t.upload.guide}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Upload() {
  const { lang, t } = useI18n();
  return (
    <Page>
      <PageTitle>{t.upload.title}</PageTitle>
      <Protected>
        <ProcessingGate>
          <UploadForm />
        </ProcessingGate>
        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
          <ul className="flex flex-col gap-2 text-sm text-muted">
            {t.upload.what.map((line) => (
              <li key={line} className="flex gap-2">
                <svg viewBox="0 0 20 20" aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand">
                  <path d="M10 2 4 4.5v5c0 3.7 2.6 6.9 6 8 3.4-1.1 6-4.3 6-8v-5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
                {line}
              </li>
            ))}
          </ul>
          <Link href={pathFor(lang, "/guide")} className="text-sm font-medium text-brand underline-offset-4 hover:underline">
            {t.upload.guide}
          </Link>
        </section>
      </Protected>
    </Page>
  );
}

function StatementCard({ statement, reload }: { statement: Statement; reload: () => Promise<void> }) {
  const { lang, t } = useI18n();
  const statuses = t.statements.status as Record<string, string>;
  return (
    <li className="flex flex-col gap-2 border-b border-line px-4 py-4 last:border-b-0 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {statement.bank_code ?? statement.file_kind.toUpperCase()}, {day(statement.created_at)}
        </h2>
        <StatusPill tone={statusTone(statement.status)} testId="statement-status">
          {statuses[statement.status] ?? statement.status}
        </StatusPill>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        {statement.period_from && statement.period_to ? (
          <span className="tabular-nums">{fill(t.statements.period, { from: day(statement.period_from), to: day(statement.period_to) })}</span>
        ) : null}
        {statement.rows_parsed !== null ? <span>{fill(t.statements.rows, { rows: statement.rows_parsed })}</span> : null}
        {statement.reconciled ? <span className="font-medium text-brand">{t.statements.reconciled}</span> : null}
      </div>
      {statement.analysis_note ? (
        <Notice tone="warn">
          {statement.analysis_note}
          {lang === "hi" ? <span className="block text-xs">{t.common.englishOnly}</span> : null}
        </Notice>
      ) : null}
      {statement.status === "needs_password" ? <PasswordRetry statement={statement} onDone={reload} /> : null}
      {statement.status === "parsed" ? (
        <Link href={pathFor(lang, "/dashboard")} className="self-start text-sm font-medium text-brand underline-offset-4 hover:underline">
          {t.dashboard.findingsCta}
        </Link>
      ) : null}
    </li>
  );
}

function StatementList() {
  const { lang, t } = useI18n();
  const load = useCallback(() => api<Statement[]>("/statements"), []);
  const statements = useLoad(load);
  const [duplicate] = useState(() => typeof window !== "undefined" && window.location.search.includes("duplicate=1"));
  const busy = statements.data?.some((item) => BUSY_STATUSES.has(item.status)) ?? false;
  const { reload } = statements;

  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void reload(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy, reload]);

  if (statements.error && !statements.data) return <ErrorState code={statements.error} onRetry={reload} />;
  if (!statements.data) return <Loading />;
  if (statements.data.length === 0) {
    return <EmptyState title={t.statements.empty} body={t.home.nothingYetBody} action={{ href: pathFor(lang, "/upload"), label: t.dashboard.uploadCta }} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {duplicate ? <Notice>{t.upload.duplicate}</Notice> : null}
      <ul className="overflow-hidden rounded-xl border border-line bg-surface">
        {statements.data.map((statement) => (
          <StatementCard key={statement.id} statement={statement} reload={reload} />
        ))}
      </ul>
      <Link href={pathFor(lang, "/upload")} className={buttonClass("primary", "self-start")}>
        {t.dashboard.uploadCta}
      </Link>
    </div>
  );
}

export function Statements() {
  const { t } = useI18n();
  return (
    <Page>
      <PageTitle>{t.statements.title}</PageTitle>
      <Protected>
        <StatementList />
      </Protected>
    </Page>
  );
}
