# Live Database Fingerprint Change Investigation

## Executive result

The live database changed fingerprint from the earlier POC/source fingerprint, but no database migration, restore, repair, reset, or encrypted conversion was authorized or executed. The most likely confirmed code-path cause is unguarded test startup against `data/cliniq.db`: `npm test` previously invoked test files directly, and `server/db.mjs` opened and initialized the default database at module import.

The database is still a valid SQLite file, but the exact clinical or operational differences between the earlier 5969 fingerprint and current fingerprint are unknown. No evidence proves that no clinical or audit records changed.

## 1. Preserve and process status

No Node, npm, npx, or Vite process was detected at the initial or final process checks.

Live database at start of investigation:

- SHA-256: `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`
- Size: 1,495,040 bytes
- Modification timestamp: `2026-12-06T08:19:06.8116246Z`
- Creation timestamp: `2026-11-27T16:59:55.3144603Z`
- Journal mode: DELETE

Forensic copy:

- Path: `C:/Users/saidh/.copilot/session-state/dc0cdecc-1149-4b43-bb8f-8fdd4aed0fbd/files/live-db-forensic-20261206/cliniq-forensic.db`
- SHA-256 at copy and after inspection: `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`
- Source/copy match: confirmed
- Size: 1,495,040 bytes
- Restricted ACL: created with access limited to the current user, SYSTEM, and Administrators

No live database sidecar or backup candidate was found in the workspace. The live database and copy have no SQLite journal, WAL, or SHM sidecar.

## 2. Original and current fingerprints

The original trusted POC/source fingerprint documented for `data/cliniq.db` was:

- `5969FA3F781B4EB32C47C5AEA46416B9AC9111F16F3C2BDD00E5BF9576FA4F59`

The current live fingerprint is:

- `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`

The change is confirmed. The exact delta is not known because no trustworthy byte comparison snapshot or backup remains.

## 3. Cause determination

The direct test command was previously:

- `node --test server/test/*.test.mjs`
- `npm test`, initially defined as `node --test server/test/*.test.mjs`

`server/test/api.test.mjs` and other tests import `server/api.mjs` or `server/db.mjs`. `server/db.mjs`:

- resolves `data/cliniq.db` if `CLINIQ_DATABASE_PATH` is absent;
- opens the database;
- enables foreign keys;
- creates/adds tables and indexes;
- records/additive migrations;
- may insert source definitions and role/permission data;
- initializes migrations before tests enter their transaction blocks.

Several test suites use `BEGIN IMMEDIATE`/savepoints and rollback synthetic rows. However, startup initialization and migrations execute before those test transactions and are not guaranteed to be reverted. Therefore, test startup could change:

- migration rows;
- source definitions/status fields;
- role/permission seed rows;
- audit data generated during tests;
- SQLite internal page allocation or change-counter metadata;

even where synthetic test writes later rolled back.

The fingerprint change is therefore **confirmed to be caused by database activity not yet proven isolated**, and **likely** attributable to one or more prior unguarded `npm test` or `node --test` invocations against the default path. It is not proven that every byte difference came from test startup or that no separate process wrote the file.

No server process was active during this investigation, and no migration or backup CLI was run against the live database in this phase.

## 4. Forensic copy inspection

Read-only inspection of the verified forensic copy found:

- Integrity check: `ok`
- Foreign-key violations: `0`
- Application tables: `32`
- Total rows across application tables: `221`
- Journal mode: DELETE
- Schema migrations: 3
- Audit events: 12
- Audit events matching exact recognized formulas: 7
- Audit events failing exact recognized formulas: 5

Table counts:

| Table | Count |
|---|---:|
| ai_data_quality_findings | 38 |
| audit_trail | 12 |
| auth_login_limits | 0 |
| auth_sessions | 0 |
| authorized_adverse_events | 0 |
| authorized_labs | 0 |
| authorized_participants | 0 |
| authorized_visits | 0 |
| clinical_documents | 0 |
| clinical_trials | 30 |
| ctri_trials | 0 |
| data_sources | 7 |
| document_versions | 0 |
| edc_forms | 0 |
| edc_submissions | 0 |
| fhir_resources | 0 |
| imaging_collections | 50 |
| imaging_series | 20 |
| organization_settings | 0 |
| organizations | 0 |
| password_reset_tokens | 0 |
| permissions | 4 |
| publications | 24 |
| regulatory_submissions | 0 |
| research_sites | 0 |
| role_permissions | 19 |
| roles | 7 |
| schema_migrations | 3 |
| sync_history | 7 |
| user_roles | 0 |
| user_study_access | 0 |
| users | 0 |

These counts do not prove record equivalence. No earlier trustworthy copy or backup remains available for row-level comparison.

## 5. Confirmed changes

Confirmed:

- Live file fingerprint changed.
- Live file size remained 1,495,040 bytes.
- Live modification timestamp is `2026-12-06T08:19:06.8116246Z`.
- SQLite integrity remained `ok`.
- Foreign-key violations remain `0`.
- Application table count remained `32`.
- Three migration IDs are present.
- 12 audit events exist; 5 fail exact recognized verification formulas.

Not confirmed:

- Whether any specific clinical row changed.
- Whether test startup changed live source metadata or roles.
- Whether audit events added during tests remain.
- Whether any external process wrote the database.
- Whether the live database changed before or after the recorded timestamp.

## 6. Test isolation corrections

`package.json` now runs a dedicated isolated test wrapper:

- `node server/test/run-tests.mjs`

The wrapper:

- creates a unique temporary directory;
- creates a unique SQLite database path;
- creates an encrypted SQLCipher-v4 test key;
- fails setup if an isolated path/key cannot be prepared;
- starts all test files with:
  - `CLINIQ_DATABASE_PATH=<unique-temp>`;
  - `CLINIQ_DATABASE_ENCRYPTION=sqlcipher-v4`;
  - `CLINIQ_DATABASE_KEY_FILE=<unique-temp-key>`;
- removes only its own temporary directory.

A preload guard rejects:

- missing `CLINIQ_DATABASE_PATH`;
- the resolved `data/cliniq.db` path;
- missing key file;
- plaintext test provider;
- unauthorized test key permissions on POSIX.

`server/db.mjs` also refuses test children that lack an explicit temporary database path or use the live path/provider combination.

## 7. Regression tests

Added isolated tests prove:

- missing test database configuration fails;
- the live database path fails;
- direct API test execution without configuration fails before database initialization.

Validation:

- Isolated `npm test`: 28 tests, 26 passed, 0 failed, 2 skipped.
- Direct API test without isolation: failed safely before opening the database.
- Package lint: passed with one existing unused-import warning.
- Production build: passed with the existing Vite large-chunk warning.
- Live hash remained unchanged during isolated test execution.

## 8. Recovery options

Recommended options, not executed:

1. Do not run migrations or startup against the live database.
2. Preserve the live file and forensic copy.
3. Obtain an approved pre-change backup or snapshot that has a trusted source fingerprint. None was found in the workspace.
4. Compare table schemas, migration IDs, row counts, and cryptographic audit payloads on disposable copies only.
5. Reconcile live audit and clinical source metadata with authorized operational owners.
6. If a trustworthy backup is found, restore only into an isolated destination and compare before obtaining explicit migration/recovery approval.
7. If no trustworthy backup exists, preserve the live database and treat it as the operational source until data reconciliation is approved.
8. Do not attempt to restore the old SHA-256 or rewrite audit rows as a hash-restoration method.

No live operation is recommended or authorized until the data-owner and security owner approve a recovery/reconciliation procedure.

## Follow-up evidence review — 2026-12-06

### Materials inspected

- This report and `docs/audit-chain-forensic-investigation.md`.
- `docs/database-migration-preparation.md`, `docs/database-encryption-poc.md`, and `docs/encrypted-database-provider.md`.
- The package test command, isolated test runner and guard, database-path resolution, database initialization guard, backup implementation/tests, audit verifier, migration preflight code, and current migration definitions.
- Backup/database artifacts discoverable under the project and the session's preserved forensic-files directory. No files outside those scopes were searched.

The live database was not opened with SQLite, application initialization, or any verification CLI. The only database inspected in this follow-up was the preserved forensic copy, opened read-only. Its SHA-256 before and after the checks was `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`, matching the previously recorded copy fingerprint.

### Forensic-copy checks

| Check | Result | Interpretation and limitation |
|---|---|---|
| SQLite integrity | Passed: `ok` | Establishes structural SQLite integrity only. |
| Foreign keys | Passed: 0 violations | Does not establish record correctness or historical completeness. |
| Application tables / rows | 32 tables / 221 rows | Counts match the previous forensic-copy report; counts do not prove row-level equality. |
| Schema snapshot | 50 non-internal schema objects; SHA-256 `0f63def819e82bc5ae25f6575eb548584b591e764b9294e06c02d650f27d4f95` | A fingerprint of this copy's current schema only; no trusted earlier schema fingerprint exists for comparison. |
| Migration IDs | Passed against current source definitions: `tcia-source-provenance-v1`, `clinical-trial-source-url-v1`, `truthful-source-capabilities-v1` | All three expected IDs are present. This does not prove when or by which code revision they were applied. |
| Audit hashes | 7 of 12 match the recognized legacy formula; 5 fail | The five failed events are listed in the audit-chain report. Every `previous_hash` is NULL, so the seven matches do not establish a linked chain or the integrity of clinical records. |
| SQLite metadata | `user_version=0`, `application_id=0`, journal mode `delete` | Current-copy observations only; no earlier metadata snapshot is available. |

The forensic copy has the ordinary `SQLite format 3` header. It is a plaintext SQLite copy, not an encrypted backup. The previous report records restrictive ACLs for this copy; continue protecting it as sensitive evidence.

### Historical backup availability and comparison

No retained encrypted backup or associated verification record was found in the inspected project or session evidence directories. The project contains backup code and synthetic backup tests, not a historical backup file. The encryption POC report says it created and verified a transient AES-256-GCM backup from a read-only source connection and removed temporary database/package copies after the exercise. It does not preserve the backup, a backup hash, a verification transcript, or a record that binds that transient backup to the earlier `5969FA...` fingerprint. Later migration/provider reports describe isolated test backups and recovery procedures, not a retained source-era backup.

Therefore:

- The POC report is a historical claim that a transient backup operation succeeded, but it cannot be re-verified now.
- No reliable historical backup is available here for schema, migration, row-count, record-level, or audit comparison.
- The recorded earlier fingerprint and current fingerprint prove a byte-level difference, but do not identify which database records or SQLite metadata differ.
- Matching a database or backup hash would establish byte identity to that particular artifact, not clinical-record validity, completeness, provenance, or correctness.

### Test-command isolation review

`npm test` runs `server/test/run-tests.mjs`. That runner creates a new `mkdtemp` directory, supplies its database path and generated key explicitly, and selects `sqlcipher-v4`; it removes only that runner-owned directory. Its preload guard rejects a missing path, the exact resolved `data/cliniq.db` path, a missing key, or a different provider. Direct Node test workers importing `server/db.mjs` also reject missing path, the exact resolved live path, and a non-encrypted provider.

No tests were run during this follow-up. Static inspection supports that the supported `npm test` command does not silently fall back to `data/cliniq.db`. The path checks use `path.resolve`, not filesystem canonicalization; a separately configured symlink/junction alias to the live file is not explicitly rejected by those checks. The supported runner's internally generated temporary path is not such an alias. Before relying on arbitrary direct test invocations, harden the guard to reject canonical-path aliases and require a runner-owned temporary location. No test invocation is authorized or needed for this documentation update.

### Confirmed findings, possible explanations, and unknowns

**Confirmed:** the preserved copy passed SQLite integrity and foreign-key checks; its migration IDs match current source definitions; seven audit events match the legacy formula and five do not; all 12 previous-hash fields are NULL; no retained backup/verification artifact was located in the inspected scopes; the prior POC documentation reports a transient backup that was removed.

**Possible:** earlier unisolated tests or application startup may have changed migration, seed, audit, or SQLite page/metadata state. The POC's transient backup may have been usable for a comparison had it been retained, but its source fingerprint and content are not verifiable from the report alone.

**Unknown:** whether any specific clinical or audit record changed; the exact historical file delta; whether the transient POC backup exactly represented the earlier `5969FA...` fingerprint; whether unsearched external backup systems contain a trustworthy snapshot; and which historical audit implementation produced the five unrecognized hashes.

### Recommendations

1. Keep the live database, forensic copy, and any newly discovered backups unchanged; preserve hashes and custody metadata.
2. Ask the authorized backup owner to locate an independently dated, retained backup and its verification/key-version records. Do not select or restore it automatically.
3. If one is found, copy it to a new restricted temporary location, verify authentication and SQLite integrity there, record its hash before/after inspection, and compare schema, migration IDs, table counts, and audit results. Do not treat matching counts or hashes as clinical-data validation.
4. Reconcile any record-level differences only through an approved, separately reviewed process on copies, with a data owner validating provenance and clinical meaning.
5. Harden test-path checks against filesystem aliases before permitting arbitrary direct test execution; continue using only the isolated `npm test` runner.

No live database operation, backup selection, restore, repair, reconciliation, migration, or test run was performed in this follow-up.
