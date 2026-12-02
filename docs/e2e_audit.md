# End-to-end audit (28 Nov 2026)

Method: each module was checked against CLAUDE.md v3 by reading the code paths that enforce a decision and the test that proves it. "Tests" names the suites that cover the module; results come from the runs listed at the bottom. All data is synthetic. Real-data checks (`docs/pending_real_data.md`) are still open.

| Module | Tests | Result | Decisions it must enforce | Enforced | Gap | Fix status |
|---|---|---|---|---|---|---|
| rules | `test_rules_schema.py`, `test_knowledge.py` | pass | every rule is data with instrument, clause, URL, dates, status; unverified rules never produce a claim (`RuleBook.rule` returns only `verified` and in force); quotes come from the source only; merged cells 2(c), 5(b), 7(b) | yes | none | - |
| config + private_path_guard | `test_config.py`, `test_private_path_guard.py`, `test_production_config.py` (new) | pass | PRIVATE_FIXTURES_DIR outside the repo; example secrets refused outside local; capture sender and outbox only local/test; MX check off only local/test | partly | LLM fallback and letter polishing were switched off only by leaving `OLLAMA_URL` empty; nothing proved production pins invite-only, Fly-Client-IP, fallback off, polishing off | fixed: `LLM_FALLBACK_ENABLED` (refused outside local/test), `LETTER_POLISH_ENABLED`, both default off; `fly.toml` pins them; `test_production_config.py` checks `fly.toml` |
| db + migrations + RLS | `test_rls_isolation.py`, `test_pilot.py` (app role cannot read invite codes) | pass | RLS on every user table; one user can never read or change another's rows; transactions partitioned | yes | none | - |
| auth | `test_passwords_and_tokens.py`, `test_auth_flow.py`, `test_ratelimit.py` | pass | Argon2id; refresh rotation with family revoke on reuse; per-IP login limit (deterministic, frozen refill); lockout | yes | none | - |
| email + signup | `test_smtp_sender.py`, `test_email_domains.py`, `test_refresh_disposable.py`, `test_signup_email_checks.py`, `test_unverified_sweep.py`, `test_config.py` | pass | STARTTLS SMTP; disposable list + MX check (2 s, DNS failure allows); override files with allowlist winning; unverified deleted after 48 h; capture impossible outside local/test | yes | none | - |
| security | `test_crypto.py`, `test_redact.py`, `test_upload_guard.py`, `test_http_hardening.py`, `test_client_ip.py`, `test_hardening.py` | pass | envelope encryption with per-user data keys and KEK rotation; redaction; upload guard; security headers; CORS to the app origin only; client IP from the trusted header only | yes | none | - |
| kill switch | `test_kill_switch.py` (integration, new), `test_config.py`, `kill-switch.spec.ts` (new) | pass | one env flag blocks signups and uploads instantly with a clear en/hi message | no (missing) | did not exist | built: `KILL_SWITCH=true` returns 503 `service_paused` on signup, presign, confirm and PDF password; login, findings and cases keep working; `GET /intake` reports `open`/`paused`; en/hi message |
| jobs | `test_worker.py`, `test_statement_pipeline.py`, `test_chaos.py` | pass | SKIP LOCKED queue, outbox, retries with backoff, dead letter, identical redo after crash, PDF password asked again after a crash | yes | none | - |
| storage | `test_object_store.py`, `test_statement_pipeline.py` | pass | presigned uploads with signed size; raw file deleted after parse; sweeper deletes stale raw files (max age 50 min, capped below 60); 1-day lifecycle backstop | yes | none | - |
| ingest | `test_ingest_documents.py`, `test_ingest_values.py`, `test_golden_layouts.py`, `test_llm_gateway.py` | pass | parsers, normalise, reconcile (only reconciled statements analysed); LLM fallback only through the gateway with redaction | partly | fallback OFF in production depended on an empty URL | fixed with the config row above |
| classify | `test_channel_rules.py`, `test_payee.py` | pass | channels; merchant refunds never reversals; P7 auto-classification | yes | card-to-card transfers (2(a)) had no route and were treated as card PoS/e-commerce | fixed in detect (next row) |
| detect | `test_detect_engine.py` (57), `tests/regression/` | pass | claims only on 1(a), 2(b), 2(c), 4(b), 5(a); credit-push rows never carry an amount; P8 uncertain match = needs_review; P9 failure words; P10 NACH grouping; lookback; relaxation windows = needs_review; compensation already paid subtracted | partly | (1) a card-to-card transfer with a POS/ECOM code was routed to 2(b)/2(c) and could become a claim; (2) the merchant question was asked even for findings older than the lookback or inside a relaxation window | fixed: POS/ECOM narrations with CARD TO CARD, C2C, VISA DIRECT or MONEYSEND route to `rbi.tat.card_to_card` (worth checking, reversal only, no amount); lookback and relaxation checks now run before the merchant question, with no potential amount shown while the question is open. 6 new tests |
| knowledge | `test_knowledge.py` (unit + integration) | pass | FTS citations over the clause table | yes | none | - |
| cases | `test_case_timeline.py`, `test_cases_flow.py` | pass | states incl. expired; wait = max(30, rule wait); 90-day window; clause 10(1)(h)-(k) hard block; no filing after the deadline | yes | none | - |
| letters | `test_letters.py` | pass | templates; guardrails check every amount and rule id; reversal_only never has an amount (also a DB constraint); customer-confirmed wording; not legal advice | yes | polishing could not be switched off on its own | fixed: request for polishing returns the template with note `polish disabled` when `LETTER_POLISH_ENABLED=false` |
| privacy | `test_account_and_recovery.py`, `test_delete_account.py`, `test_auth_flow.py` (export) | pass | consent versioning; export incl. findings, cases, letters; delete everything incl. object storage | yes | none | - |
| analytics + pilot | `test_pilot.py`, `test_pilot_units.py`, `test_pilot_feedback.py` | pass | invite-only; per-finding feedback; impact report without PII | yes | none | - |
| frontend | Playwright smoke, verify-email, kill-switch, full flow | pass | en/hi (key parity checked: no missing keys), full flow, phone width | yes | no message for a paused service | fixed with the kill switch |
| observability | `test_observability.py`, `test_redact.py` | pass | structured logs without PII; Sentry scrubbing | yes | none | - |

## Runs

| Check | Result |
|---|---|
| ruff / format / mypy strict | clean (169 files) |
| Backend unit + golden + regression | 443 passed, 1 skipped (Windows symlink test) |
| Backend integration (full suite, worker stopped) | 92 passed in 4 min 26 s (includes 2 new kill-switch tests) |
| Frontend lint / tsc / build | clean / clean / built |
| Playwright kill-switch spec | 2 passed (en, hi) |
| Playwright full stack (`E2E_FULL=1`, real API and worker) | 20 passed: full flow signup to approved letter, kill switch en/hi, smoke, verify-email |

## Not changed

- Card-to-card narration words (CARD TO CARD, C2C, VISA DIRECT, MONEYSEND) are a classification heuristic, not a legal rule. They must be re-checked on real statements (added to `docs/pending_real_data.md`).
- Local development: to keep using the Ollama layout fallback, set `LLM_FALLBACK_ENABLED=true` in the local `.env` (it is refused outside local/test).
