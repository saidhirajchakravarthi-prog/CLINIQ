# CLINIQ

## Hackathon Phase 5 demo

- Prepare: `npm run demo:prepare`
- Reset the disposable TEST ONLY dataset: `npm run demo:reset`
- Demo sequence: [phase5-demo-guide.md](./docs/phase5-demo-guide.md)
- Submission package: [hackathon-submission.md](./docs/hackathon-submission.md)

Never run the demo setup or reset against `data/cliniq.db`. The scripts verify the selected staging database path and refuse live/protected locations.

## Production readiness

- Deployment configuration: [production-deployment.md](./docs/production-deployment.md)
- Environment template: [.env.example](./.env.example)
- Backup and restore commands are available through `db:backup`, `db:backup:verify`, and `db:restore`.
- Production must use explicit trusted origins and protected database/key/backup storage.

## Phase 10 backup drill

- Run `npm run backup:phase10-drill`.
- The drill creates temporary disposable SQLCipher source and restored databases.
- It verifies backup encryption, tamper rejection, wrong-key rejection, integrity and relationships.
- The temporary directory is removed automatically.

## Phase 7 handover

- Handover package: [phase7-handover.md](./docs/phase7-handover.md)
- Presentation: [presentation-12-slides.md](./docs/presentation-12-slides.md)
- Project report: [project-report.md](./docs/project-report.md)
- Team handover: [team-handover.md](./docs/team-handover.md)

CLINIQ is a clinical research intelligence workspace. Public registry, literature, and imaging metadata are stored locally; participant records are only available through an authorized import.

## Run locally

Use Node.js 24 or newer (the backend uses the built-in `node:sqlite` module).

```powershell
npm install
npm run server
```

In a second terminal:

```powershell
npm run dev
```

Vite serves the frontend and proxies `/api` requests to `http://127.0.0.1:3001`. The backend binds to loopback by default. `PORT` and `HOST` can be set for local deployment.

The existing SQLite database is [data/cliniq.db](./data/cliniq.db). Schema changes are additive; startup does not delete or recreate this file. No seed script runs automatically.

## Database and backup protection design

- Controlled migration preparation and key/retention/recovery requirements are documented in [database-migration-preparation.md](./docs/database-migration-preparation.md). An isolated migration preflight is available with `npm run db:migration:preflight -- --source <isolated-copy> --destination <isolated-encrypted-copy>`; it refuses the live `data/cliniq.db` path.
- Deployment environment variables and production startup requirements are summarized in [.env.example](./.env.example). The application does not migrate or replace the live database during startup.

- The backend uses Node.js `node:sqlite` with SQLite 3.53.4 at `data/cliniq.db`; the inspected database uses DELETE journal mode. The installed SQLite build has no SQLCipher or other encryption compile option; the live database is therefore plaintext at rest. Existing participant, visit, lab, adverse-event, EDC, FHIR, account, and audit records reside in SQLite.
- SQLite is not being replaced or migrated in this phase. SQLCipher requires a separately built/packaged SQLite binding and a controlled, verified conversion of the existing database; `PRAGMA key` is not supported by this build. Adopting it would change native deployment/ABI requirements and recovery procedures. Evaluate that migration separately against copies and backups before production use.
- Document APIs store document metadata, hashes, and caller-supplied `storage_uri` values only. There is no local upload/download or document-file storage implementation to encrypt. Any external document provider must independently enforce encryption, access controls, retention, and recovery.
- The selected backup design takes a SQLite serialized snapshot in memory and encrypts it with AES-256-GCM. It uses no plaintext backup intermediate file. Backup keys are 32 random bytes, Base64-encoded in `CLINIQ_BACKUP_KEY`; the key is never stored in SQLite or with the backup. Backup output is exclusive-create (never overwrite). Restore authenticates and validates the SQLite image, then writes only to a new destination; it never replaces the live database.
- On POSIX, startup restricts the database directory/file to 0700/0600; the backup utility creates private directories/files (0700/0600) and rejects group/world-accessible destination directories. Node's file mode does not enforce Windows ACLs. The inspected Windows database ACL is inherited and grants additional local principals modify access, so administrators must restrict the database, backup, temporary, and external document directories to the application identity, SYSTEM, and required administrators. This repository does not claim to have repaired those ACLs.
- Keep backup keys in a deployment secret manager or protected service environment, separate from the database and backup media. Generate with `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64') + '\n')"` and store the output securely; do not put it in source control, shell history, logs, or tickets. Preserve each key until every backup encrypted with it has expired. Rotation requires creating and verifying a new backup with the new key while retaining old keys for recovery.
- Recovery: configure the key, create a backup with `npm run db:backup -- --output <backup-path>`, and verify it with `npm run db:backup:verify -- --input <backup-path>`. Restore to a new, empty path with `npm run db:restore -- --input <backup-path> --output <new-db-path>`. Validate the restored database and application against that isolated copy before any separately approved production cutover. Retention, off-site replication, key escrow, restore drills, and protected destination ACLs must be set by the deployment operator.

## Sources and scope

- **ClinicalTrials.gov API v2** — live API tested; study IDs, titles, status, and source URLs are retained. The UI sync is capped at 25 records per request.
- **PubMed / NCBI E-utilities** — live API tested; citations retain PMID and PubMed URL. Abstract text is not currently retrieved.
- **TCIA NBIA API** — live collection and series endpoints tested. Collection-level modality and licensing details are not inferred; review each collection's terms at its source.
- **CTRI** — public search page is reachable but CAPTCHA-protected. Import is supported for structured records; there is no verified live CTRI connector.
- **Participant/FHIR data** — no hospital/EHR integration is configured. Participant reads and FHIR imports require a database-backed session with clinical permission or the legacy server-side `CLINIQ_CLINICAL_DATA_TOKEN`; never place this token in frontend/Vite configuration. Validation is structural and is not full FHIR profile validation.
- **EDC/CDISC** — not configured.
- **Data quality** — deterministic source-metadata checks only. No Gemini or clinical decision-support model is connected.

Source attempts and imports are recorded in the `sync_history` and `audit_trail` tables. Audit entries carry an event hash, but this application has not been validated or certified for 21 CFR Part 11 compliance.

## Backend authentication

- Users are provisioned by an administrator through `POST /api/users`; this requires a server-side `CLINIQ_ADMIN_TOKEN` or an administrator session. A minimum 12-character initial password and one or more valid role IDs are required. No public self-registration is enabled.
- Passwords are stored as salted scrypt hashes. Login creates a database-backed, eight-hour session; the opaque session identifier is sent only in an `HttpOnly`, `SameSite=Strict` cookie and only its SHA-256 digest is stored. Production cookies include `Secure`.
- Failed logins are rate-limited by account identifier and client IP. User status and role-permission assignments are checked server-side for each request. Seeded roles include Administrator, Researcher, Investigator, Data Manager, Clinical Data Manager, Safety Reviewer, and Viewer.
- Clinical roles have no study access by default. An administrator grants explicit study scope with `PUT /api/users/{userId}/studies` and `{ "studyIds": [...] }`; participant, visit, lab, safety, FHIR, and EDC APIs enforce that scope. Administrator and configured server-side clinical/safety service tokens retain their trusted global access.
- Endpoints include `POST /api/auth/login`, `/api/auth/logout`, `/api/auth/password/change`, `/api/auth/password-reset/request`, and `/api/auth/password-reset/complete`. Password-reset tokens are hashed in storage, expire after one hour, are single-use, and revoke existing sessions when consumed.
- Cookie-authenticated mutations (`POST`, `PUT`, `PATCH`, and `DELETE`) require the session-bound `X-CSRF-Token` returned by login or `GET /api/auth/csrf`, plus a trusted `Origin` or `Referer`. Configure exact origins in `CLINIQ_TRUSTED_ORIGINS` as a comma-separated list; production accepts HTTPS origins only and trusts none by default. Development defaults to localhost ports 5173 and 3001. Environment bearer-token requests remain compatible and do not use CSRF tokens.
- A reset-delivery adapter must register the server-side `cliniq:password-reset` process event. No email/SMS delivery provider is configured in this repository; reset requests return `503` until an adapter is installed. Reset tokens are never returned by the API.
- Legacy environment bearer tokens remain supported for existing integrations. This authentication work does not establish production security or regulatory compliance certification.

## Application workspaces

- Overview, clinical-trial search, PubMed citations, and TCIA browsing use records stored from the sources above and display source attribution and retrieval status.
- ClinicalTrials.gov and PubMed search operate on stored records. Their retrieve actions request small batches; they do not imply continuous synchronization.
- The imaging workspace displays collection and series metadata only. Series whose collection metadata is missing remain selectable with an explicit series-only label. It does not render diagnostic images or infer collection licensing.
- Participant data remains behind the protected API. With no authorized credential or import, the UI shows an access-required state and no participant details.
- CTRI and operational modules without a verified integration show import requirements or unavailable states rather than sample records or fabricated metrics.

## Checks

```powershell
npm test
npm run lint
npm run build
```

The production build builds the frontend; run `npm run server` separately to serve the API.
