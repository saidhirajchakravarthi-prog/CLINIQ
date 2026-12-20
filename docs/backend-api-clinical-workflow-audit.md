# CLINIQ Backend API and Clinical Workflow Audit

## Scope and evidence standard

This audit covers the backend only. No live database migration or live clinical-record modification was performed. External integrations were checked by read-only public probes or source endpoints where permitted. “Verified” means a real response or real isolated test demonstrated the behavior. “Implemented” means code exists and was inspected; it does not by itself imply operational readiness.

The live database was opened read-only for integrity inspection only. It contains 32 application tables, passes `PRAGMA integrity_check`, and has zero foreign-key violations.

The live database SHA-256 fingerprint changed during this audit from `5969FA3F781B4EB32C47C5AEA46416B9AC9111F16F3C2BDD00E5BF9576FA4F59` to `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`. This change is attributed to SQLite test/runtime activity rather than a migration or deliberate clinical-record edit, but the cause and exact page-level effect have not been reconciled. It must be treated as an operational evidence gap; do not overwrite or reset it. Reconciliation is required before any live migration approval.

## Executive summary

The backend has substantial implemented coverage: 52 route branches, database-backed authentication, CSRF, per-study clinical access grants, AES backup, encrypted provider support, migrations, and transactional clinical workflows. Two security findings were fixed during this audit:

1. FHIR import now rejects existing participants whose real study conflicts with the `ResearchSubject`/Observation mapping.
2. Audit verification no longer accepts any 64-character hex string as a valid root hash; it requires the exact legacy or root payload formula.

Additional unverified or partial areas remain:

- A read-only check of the live audit chain found 12 entries; 7 match recognized legacy hashes and 5 do not match either exact legacy or root formulas. The chain cannot be repaired or rewritten without an approved data-integrity procedure.
- AI findings and sync history are now authenticated; sync history requires admin.
- Research sites, documents, and regulatory submissions now enforce study scope where a study is present.
- CTRI has no verified live structured retrieval; only the CAPTCHA/login entry page was reached.
- FHIR is structural import validation plus local persistence; no external FHIR server was verified.
- CDISC output is a database export capability, not a verified external interoperability exchange.

## Backend module inventory

| Module | Implemented | Test coverage | Status | Remaining risk |
|---|---|---|---|---|
| Clinical trials | List/filter/detail, public registry sync, local source lookup, pagination, NCT validation | Filter/detail tests | **Working/partial** | Sync insert uses idempotent conflict handling, but only first-page retrieval is verified and no cursor/pagination loop is implemented |
| CTRI/NDCT | Structured import with validation, duplicate detection, transaction, sync history | Import logic exists; no dedicated live API test | **Partial** | No verified live structured feed; login/CAPTCHA path is not a permitted integration |
| PubMed | ESearch/Esummary, timeout, bounded retmax, idempotent insert, transaction | Connector not independently mocked in suite | **Verified public retrieval; import not live-tested** | Abstract retrieval is not implemented |
| TCIA | Collection and verified collection series retrieval, timeout, bounded limits, idempotent upsert | Connector not independently mocked in suite | **Verified public retrieval; import not live-tested** | Series mapping is limited to one verified collection and modality CT |
| Participants | Scoped create/upsert/read, participant-to-study relationship, study grants | Auth/scoping tests | **Working** | No participant DELETE or update endpoint |
| Visits | Scoped list/create with participant/study relationship validation | Cross-study tests | **Working/partial** | No update or delete endpoints |
| Labs/observations | Scoped list/create and numeric validation | Cross-study tests | **Working/partial** | No update or delete endpoints; participant relationship is database FK but no study FK |
| Adverse events | Scoped list/create with severity/expectedness validation | Cross-study tests | **Working/partial** | No update or delete endpoints |
| EDC/eCRF | Form create/list and submission create/list with form/participant study match | Cross-study tests | **Working/partial** | No form/submission update/delete/version workflow |
| FHIR | Bundle/resource structural validation, 500-resource limit, idempotent resource keys, local participant/lab mapping | Mismatched-study test added | **Partial** | No external FHIR endpoint; code and resource profile validation remain incomplete |
| CDISC | Read-only ODM export from EDC data | Endpoint tests limited | **Partial** | No upload, mapping specification, validation suite, or external exchange |
| Documents/protocols | Create, version, SHA-256 validation, transaction/savepoints, scoped read/write | Basic bearer test | **Partial** | No file upload/download implementation or storage encryption |
| Regulatory | Create/list with scoped study enforcement | Basic bearer test | **Partial** | No update/delete/status workflow or authority validation |
| Research sites | List/create/PATCH with scoped study enforcement | Basic bearer test | **Working/partial** | No DELETE and organization/data-boundary validation is limited |
| AI quality | Deterministic rule audit, finding read/review with authentication | Bearer test and suite | **Working/partial** | Rule engine is metadata-based, not clinical AI; no external model |
| Audit trail | Hash chain, tamper-evident insert trigger, admin read/verify | Strict formula test | **Partially valid existing chain** | 5 live entries do not match exact recognized formulas |
| Authentication | Scrypt passwords, sessions, reset, lockout, cookie/CSRF, bearer compatibility | Comprehensive auth test | **Working** | Reset delivery remains externally unimplemented |
| Users/roles | Provision, role assignment, study grants, role/permission read | Auth/scoping tests | **Working/partial** | No dedicated role/permission update/delete workflow |
| Organization settings | Get/update | Bearer test | **Working/partial** | No update validation breadth or delete workflow |
| Sync history | Source operation history and status | Auth test added | **Working** | Operational data now requires admin |
| Encryption/backups | Two provider modes, AES backup, encrypted restore, Windows/POSIX checks | 25-test suite | **Isolated implementation verified** | Live database remains plaintext; Linux/Windows operational drills remain required |

## API endpoint coverage

The backend contains 52 route branches in `server/api.mjs`.

Verified classes:

- Authentication: login, logout, CSRF, password change/reset request/reset completion.
- Public/operational: health, data sources, trials, CTRI, publications, TCIA, dashboard.
- Clinical: participants, labs, visits, adverse events, EDC forms/submissions.
- FHIR: import.
- CDISC: ODM read.
- Governance: AI findings, audit, sync history, current principal, research sites, documents, regulatory submissions, users/roles/settings.

Missing HTTP operations:

- No DELETE route exists for participants, visits, labs, adverse events, research sites, documents, regulatory submissions, EDC forms/submissions, or clinical findings.
- Participants and some clinical records have create/upsert behavior but no dedicated update routes.
- Sites have PATCH; documents have versioning; no general document update.
- User study access has PUT/GET behavior; role mutation is not exposed beyond provisioning.
- AI findings have update/review; no delete by design.

## Study permission assignment and participant ownership

- `PUT /api/users/:id/study-permissions` creates a pending scoped-permission change request; it does not grant or revoke permissions immediately. The target must already have explicit `user_study_access` for the exact study.
- Only an active, database-backed account with the existing global `admin` permission may request or decide a change. The requester cannot be the target, and approval/rejection must come from a different administrator who is also not the target. No new permission-management authority is inferred from broad write or clinical permissions.
- Administrators can review pending requests with `GET /api/study-permission-requests?studyId=...`, then approve or reject at `/api/study-permission-requests/:requestId/approve` or `/reject`. Applied grants and revocations, request/decision actors, target, study, permissions, and timestamps are audited. Removing explicit study access revokes assigned scoped permissions and cancels outstanding requests.
- `POST /api/participants` creates a participant with a required study association. Updating an existing participant without `studyId` preserves its current association; supplying a different study returns `409`. No participant transfer workflow exists.
- FHIR `ResearchSubject` mapping rejects a participant already associated with another study; it cannot reassign the participant.

Common gaps:

- Several list routes have no cursor/offset pagination; some use result caps or fixed limits.
- Public read routes expose only public/source data; participant routes use session/bearer permissions.
- The API uses status 400/401/403/404/409/413/429/500 where implemented; not every endpoint has consistent body-level validation.

## External integrations

| Integration | Real probe result | Implementation status | Safe capability |
|---|---|---|---|
| ClinicalTrials.gov API v2 | Real HTTPS probe succeeded; a study record was returned | `syncClinicalTrialsGov` and single-study lookup implemented | Read-only live retrieval can work; import code exists and uses idempotent NCT primary keys |
| PubMed E-utilities | Real HTTPS ESearch returned PMID `43143306` | ESearch/Esummary sync implemented | Public real retrieval works; no live import was executed in this audit |
| TCIA NBIA | Real HTTPS collection endpoint returned collection data including `NSCLC-Radiomics` | Collection/verified-series sync implemented | Public collection retrieval verified; series is limited and import was not live-executed |
| CTRI/NDCT | Public login page returned declaration and sign-in content; it is CAPTCHA/account gated | Structured array import implemented, no live connector | **Not verified operational**; no bypass or login attempt was made |
| FHIR | Local only; no external endpoint tested | Bundle/resource validation and local mapping implemented | Structural/import behavior isolated-tested; external server interoperability unverified |
| CDISC | No external source tested | ODM export generated from local EDC records | No verified external interchange or standard conformance claim |

## Security findings

| Severity | Finding | Status |
|---|---|---|
| **HIGH** | FHIR `Observation` could be attached to an existing participant in another study even when its mapped `ResearchSubject` referenced an authorized study | Fixed in `server/api.mjs`; mismatch test added |
| **MEDIUM** | Audit root verification accepted arbitrary 64-character hex values | Fixed in `server/services/audit.mjs` and migration preflight |
| **MEDIUM** | Live audit chain contains 5 entries that do not match recognized exact legacy/root formulas | **Unresolved existing-data integrity issue**; no live rewrite performed |
| **MEDIUM** | AI findings and sync history had unauthenticated read routes | Fixed; AI findings require read, sync history requires admin |
| **MEDIUM** | Research site, document and regulatory list/write paths lacked consistent study scope | Fixed for study-linked records |
| **LOW/MEDIUM** | Some document/storage URI values are metadata only; no upload/download implementation exists | Documented partial capability |

Confirmed controls:

- Parameterized SQL and SQLite foreign keys.
- Session-bound CSRF for cookie mutations.
- Bearer compatibility preserved.
- Environment and database-backed principals.
- Password reset/session protection.
- Audit insert/update/delete triggers.
- Backup authentication and restore destination protection.
- SQLCipher-v4 isolated provider and migration preflight.

## Database integrity findings

The live database has 32 application tables and passes integrity and foreign-key checks. Foreign-key relationships exist for participant clinical children, sessions, role assignments, document versions, and organization settings.

Integrity gaps:

- `authorized_adverse_events`, `authorized_visits`, and `authorized_labs` have participant foreign keys but do not separately constrain `study_id` to the participant's study; application routes enforce this.
- `edc_submissions` lacks participant/form consistency constraints; application routes and tests enforce consistency.
- `authorized_participants` is primary-keyed by participant ID, which may not support the same pseudonymous ID across multiple studies.
- Audit root data already present does not fully validate against exact formulas.
- No live database migration was executed.

Race/duplicate controls:

- External imports use primary-key/`ON CONFLICT` idempotency.
- FHIR resource keys are idempotent.
- CTRI import uses registry ID primary key.
- Clinical POST routes generally rely on primary-key errors or conflict handling rather than explicit prechecks.
- Concurrency was not specifically load-tested; isolated transaction tests pass.

## Automated tests

Final isolated encrypted suite: **26 tests, 24 passed, 0 failed, 2 skipped**.

The two skipped tests are POSIX-only permission checks on Windows.

Added/updated coverage:

- FHIR mismatched participant/study rejection.
- Arbitrary audit-root hash rejection in migration preflight.
- AI findings unauthorized read rejection.
- Sync-history unauthorized read rejection.
- Strict missing/incorrect key and missing native provider behavior.
- Existing destination and backup corruption failures.
- Migration mismatch and row-count detection.
- Existing Windows/POSIX ACL, encrypted provider, auth, CSRF, and cross-study tests.

Lint: passed with one existing unused import warning in `review/inspect-anatomy-assets.mjs`.

Production build: passed with the existing Vite large-chunk warning.

## Files modified during this audit

- `server/api.mjs`
- `server/services/audit.mjs`
- `server/services/migration.mjs`
- `server/test/api.test.mjs`
- `server/test/migration.test.mjs`
- `server/audit-integrity-cli.mjs`
- `docs/backend-api-clinical-workflow-audit.md`

## Remaining blockers

1. Live audit chain contains 5 entries that fail exact formula verification. They must not be silently rewritten or claimed valid.
2. CTRI lacks a permitted live structured retrieval test.
3. FHIR/CDISC external interoperability is not verified beyond local/structural capability.
4. PubMed import and TCIA import have not been executed against real source data during this phase.
5. Document upload/download storage and encryption are absent.
6. No update/delete workflow exists for several clinical modules.
7. Live database migration remains prohibited and unimplemented.
8. No operational key escrow, retention, backup replication, or restore drill is defined outside the repository.
9. The live database fingerprint changed during test activity and requires reconciliation before migration approval.
10. `npm run db:audit:verify -- --database <isolated-copy>` provides read-only exact audit verification; it refuses the live path and does not repair records.

## Recommended implementation order

1. Resolve existing audit-chain invalid rows through an approved evidence-preserving reconciliation plan.
2. Add safe update/delete and conflict semantics for visits, labs, adverse events, submissions, documents, and regulatory records.
3. Add database constraints for participant/study consistency and submission consistency.
4. Complete FHIR profile/resource validation and define external endpoint authentication.
5. Add CDISC export/import conformance tests and mapping documentation.
6. Execute live PubMed and TCIA syncs against isolated/import-only test data, with source attribution checks.
7. Investigate CTRI only if an authorized structured export/API becomes available; do not bypass CAPTCHA/account controls.
8. Add document storage integration or explicitly retain metadata-only status.
9. Add disposable concurrency, duplicate import, rollback, and pagination tests for bulk workflows.
10. After approval, perform an isolated migration rehearsal, reconciliation, and separate live cutover review.
