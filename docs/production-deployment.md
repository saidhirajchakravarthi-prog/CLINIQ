# CLINIQ Production Deployment Guide

This document describes the configuration boundary only. It is not a live deployment or regulatory certification.

## Required environment

- `CLINIQ_DATABASE_ENCRYPTION=sqlite` or `sqlcipher-v4`.
- `CLINIQ_DATABASE_PATH=/absolute/private/path/cliniq.db`.
- `CLINIQ_DATABASE_KEY_FILE=/absolute/private/path/database.key` for SQLCipher-v4.
- `CLINIQ_BACKUP_KEY=<32-byte Base64 key>` for encrypted backups.
- `CLINIQ_TRUSTED_ORIGINS=https://cliniq.example.org`.
- `CLINIQ_ADMIN_TOKEN`, `CLINIQ_CLINICAL_DATA_TOKEN`, `CLINIQ_SAFETY_TOKEN`, or `CLINIQ_VIEWER_TOKEN` only when legacy server service principals are required.
- `HOST=127.0.0.1` by default; expose through a separately managed reverse proxy.
- `PORT=3001` or an approved alternate loopback port.

Do not place database keys, backup keys or bearer tokens in frontend variables, source control or browser code.

## Database safety

- The live `data/cliniq.db` path must not be used for test or migration experiments.
- Production cutover requires an independently approved copy and migration preflight.
- SQLCipher conversion is not an automatic startup migration.
- Backups must use `npm run db:backup -- --output <private-path>`.
- Restore only to a new database path with `npm run db:restore -- --input <backup> --output <new-db>`.
- Verify with `npm run db:backup:verify -- --input <backup>`.

## Authentication and network controls

- Use HTTPS and exact trusted origins in production.
- Keep session cookies HttpOnly, SameSite=Strict and Secure.
- Do not expose the backend directly to the internet.
- Restrict database, key and backup directories to the service identity and required administrators.
- Review Windows ACLs or POSIX ownership/modes on every deployment host.

## External integrations

- FHIR R4: structural JSON import only; profile, terminology and EHR conformance are deployment dependencies.
- CDISC: ODM 1.3.2 export only; live EDC/submission integration is not configured.
- ClinicalTrials.gov: live API connector; network and source-availability dependencies remain.
- PubMed: live E-utilities connector; PubMed terms and rate limits remain operational dependencies.
- CTRI: structured import only; no verified live CAPTCHA-bypassing connector.
- NDCT: no verified live connector.
- TCIA: collection/series metadata only; diagnostic rendering and licensing review remain source responsibilities.

## Recovery checklist

1. Stop application writes.
2. Confirm backup key availability and destination permissions.
3. Create and verify an encrypted backup.
4. Restore to a new isolated database.
5. Run integrity and migration preflight checks.
6. Start the application against the restored isolated copy.
7. Validate authentication, study scope and audit integrity.
8. Obtain a separate production cutover approval before replacing any live database.

## Backup key lifecycle

- Generate: `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64') + '\n')"`
- Store `CLINIQ_BACKUP_KEY` only in an approved secret manager.
- Do not store the key beside the database or backup file.
- Preserve old backup keys until every associated backup expires.
- Rotate only after a new backup is created and verified.
