# Final pipeline check (1-2 Dec 2026)

Local machine, synthetic data only. Integration suite run with the compose worker stopped.

## Tool runs

| Check | Result |
|---|---|
| ruff check / format | PASS (207 files) |
| mypy strict | PASS (205 files) |
| Unit + golden + regression | PASS: 530 passed, 1 skipped (Windows symlink test) |
| Integration, full suite (108 tests) | PASS after a fix: first run 91 passed, 17 failed/errored. Re-run of the 4 affected files: rls_isolation, ratelimit, signup_email_checks 31 passed (environmental, no code change); `test_sweeper_deletes_stale_raw_files_and_expires_unconfirmed_uploads` failed for real (see Fixes); after the fix statement_pipeline + upload_formats + hardening 26 passed |
| Frontend lint / tsc / build | PASS / PASS / PASS |
| Playwright full stack (real API + worker) | PASS: 20 passed (API on port 8010 via `E2E_API_PORT`, since 8000 is used by another local project). First run failed in the new `.xlsm` step: the error text also appears in the accepted-formats line (strict-mode match on 2 elements); the step now checks the error alert |

## Modules

| Module | Result | Evidence |
|---|---|---|
| auth (signup, verify, login, refresh, reset, lockout, rate limit) | PASS | `test_auth_flow.py`, `test_ratelimit.py` |
| email domain checks + unverified sweep | PASS | `test_signup_email_checks.py`, `test_unverified_sweep.py` |
| consent | PASS | `test_auth_flow.py::test_consent_can_be_withdrawn`, `test_old_consent_version_is_refused` |
| upload_guard (magic bytes, extension, macros, encodings, limits) | PASS | `test_upload_guard.py`, `test_tabular_formats.py` |
| ingest PDF | PASS | golden 5 banks, `test_ingest_documents.py` |
| ingest CSV / XLS / XLSX | PASS | golden 5 banks x 3 formats, `test_tabular_formats.py`, `test_upload_formats.py` |
| reconcile | PASS | `test_ingest_values.py`, pipeline tests |
| classify (channel, payee) | PASS | `test_channel_rules.py`, `test_payee.py` |
| detect (late reversal, unreversed, duplicates, mandates) | PASS | `test_detect_engine.py`, regression harness |
| findings + user questions + feedback | PASS | `test_findings_flow.py`, `test_pilot.py` |
| cases, letters, guardrails | PASS | `test_cases_flow.py`, `test_letters.py` |
| reminders + case expiry | PASS | `test_cases_flow.py::test_worker_ticks_cases_and_sends_reminders`, `test_missed_window_expires_the_case` |
| export | PASS | `test_auth_flow.py::test_export_contains_my_data_and_no_secrets`, `test_pilot.py` |
| delete account | PASS | `test_delete_account.py` |
| RLS isolation | PASS | `test_rls_isolation.py` |
| job queue, outbox, worker crash recovery | PASS | `test_worker.py`, `test_mail_outbox.py`, `test_chaos.py` |
| kill switch, Vercel proxy guard | PASS | `test_kill_switch.py`, `test_vercel_proxy.py` |
| raw-file sweeper | PASS after fix | `test_statement_pipeline.py` |

## Integration points (the chain)

| Step | Result | Evidence |
|---|---|---|
| signup -> email verify | PASS | integration auth flow |
| verify -> consent | PASS | integration auth flow |
| consent -> presign upload (extension check) | PASS | `test_upload_formats.py` presign tests |
| upload -> worker parse (PDF, CSV, XLS, XLSX, UTF-16) | PASS | `test_statement_pipeline.py`, `test_upload_formats.py` |
| parse -> reconcile -> classify -> detect -> findings | PASS | `test_findings_flow.py::test_detection_after_upload_and_answering_a_question` |
| findings -> user question answered | PASS | same test |
| findings -> case -> letter -> approve | PASS | `test_cases_flow.py::test_case_lifecycle_letters_and_escalation` |
| case -> reminders | PASS | `test_worker_ticks_cases_and_sends_reminders` |
| account -> export | PASS | export tests |
| account -> delete | PASS | `test_delete_account.py` |
| whole chain in a browser (signup -> verify -> consent -> upload -> parse -> findings -> question -> case -> letter -> approve -> export -> delete) | PASS | `frontend/tests/flow.spec.ts` |

## Fixes in this check

- Test isolation: `clean_state` emptied Postgres and Redis but not the local raw bucket. Files left by an interrupted earlier run were older than 1 hour, so the sweeper (correctly) deleted 10 of them and the test that expected 0 failed. `clean_state` now empties the local bucket too. No production code changed.
- Stale compose `migrate` image (`Can't locate revision '0011'`): migrated from the host. Rebuild with `docker compose build migrate`.
