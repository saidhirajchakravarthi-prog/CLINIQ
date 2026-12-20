# Database Security and Controlled Migration Preparation

## Windows filesystem controls

No workspace or shared-directory ACL is changed automatically. In Windows deployments, provision private ACLs outside the repository and set `CLINIQ_DATABASE_REQUIRE_PRIVATE_ACL=1` or `NODE_ENV=production`.

The application validates the key file and, when strict Windows validation is enabled, uses `icacls.exe` to reject broad principals such as Everyone, Built-in Users, and Authenticated Users. The validation is fail closed. It must be supplemented by deployment checks for the owning account and backup process identity. Administrators and SYSTEM may remain separate break-glass principals.

Production encrypted startup also requires:

- `CLINIQ_DATABASE_ENCRYPTION=sqlcipher-v4`.
- `CLINIQ_DATABASE_PATH` as an absolute path.
- `CLINIQ_DATABASE_KEY_FILE` as a readable 64-character hexadecimal file.
- A private key file owned by or explicitly trusted for the service account.
- The native provider package installed and loadable.
- Separate `CLINIQ_BACKUP_KEY` configuration for backup operations.

Plaintext mode is the default and is only for explicitly authorized deployments. Encrypted mode never silently returns to plaintext. Invalid or missing configuration throws before database initialization.

## Key lifecycle

Generate separate 32-byte random database and backup keys using an approved secret manager or cryptographic generator. Encode database keys as 64 hexadecimal characters in a protected key file and encode backup keys as Base64 for `CLINIQ_BACKUP_KEY`.

- **Storage:** store keys outside source control, the database, ordinary environment files, application logs, and backup payloads.
- **Escrow:** maintain at least two authorized escrow copies using separate trust boundaries. Record key version, creation date, owner, deployment, and expiration/retention metadata.
- **Backup key:** do not use it to open or rekey the live database.
- **Recovery:** restore the correct key file and database key together, verify the key against a disposable copy, and verify integrity before service restoration.
- **Rotation:** create a verified encrypted copy, rekey only that copy, test application and backup interoperability, then publish the copy after approval. Never overwrite the original during rekeying.
- **Lost database key:** no cryptographic recovery is possible. Restore only from an authenticated backup if the corresponding database/backup key escrow exists.
- **Lost backup key:** existing backups cannot be authenticated or decrypted. Generate a new backup key and create new verified backups; preserve the old key only if recoverable and until old backups expire.
- **Key deletion:** revoke current access only after every database and backup requiring that key has been migrated, recovered, or safely expired.

## Backup and disaster recovery

Backups remain `CLINIQ-ENC-BACKUP-v1` AES-256-GCM payloads. Creation uses exclusive file creation and no plaintext backup intermediate. Verification authenticates the tag and validates SQLite integrity and foreign keys. Restore writes only to a new destination and refuses existing destinations. The encrypted restore path builds a private staging database, verifies integrity, foreign keys, table counts, migration IDs, audit events, and separate-process reopening, then publishes the staging file without replacing the original.

Retain backup copies by deployment policy outside the application data directory, with separate access control and monitoring. Document backup count, retention duration, encryption-key version, verification schedule, and restoration owner in the deployment runbook; this repository does not choose operational retention.

Repeatable recovery:

1. Stop application writers and isolate the failed database.
2. Choose a known verified backup and recover the separate backup key from escrow.
3. Verify the backup and SQLite image; reject wrong-key, tampered, or non-SQLite payloads.
4. Restore to a private, new destination on a filesystem with sufficient capacity.
5. Restore or select the database key; open the restored database separately and verify integrity and foreign keys.
6. Run migration preflight, audit-chain verification, authentication smoke tests, and representative authorized clinical reads/writes against isolated synthetic or approved recovery data.
7. Switch the application only after written operational approval and preserve the failed original for rollback until reconciliation completes.

## Controlled migration design

Migration is not performed by these scripts. The approved operator will follow this sequence:

1. Put the application into maintenance mode and stop writers.
2. Verify the source using `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
3. Create, verify, and escrow an AES-256-GCM backup of the source.
4. Record table names, migration IDs, per-table row counts, audit-event count/hash validity, schema hash, and source fingerprint.
5. Restore the backup to a private, nonexistent staging destination.
6. Open the staged destination with `sqlcipher-v4`, run `integrity_check`, foreign-key checks, table/migration/row/audit comparison, and separate-process reopen.
7. Run authentication, role, study-scope, CSRF, audit, and representative clinical/API smoke tests.
8. Compare source and destination reconciliation records and require any approved exception to be documented.
9. Atomically switch configuration to the staged database path only after explicit approval.
10. Preserve the original and verified backup until rollback/reconciliation expiration.

Rollback:

- Stop writers if post-cutover verification fails.
- Restore the original provider/configuration and original database path, or restore the verified source backup to a new destination.
- Run integrity, foreign-key, migration, audit, auth, and reconciliation checks before reopening service.
- Never overwrite the live path or an existing destination.

Recovery after an interrupted migration: discard only the incomplete staging file after verifying that the original, source backup, and destination key remain independently recoverable. Do not rename or delete the live source.

`npm run db:migration:preflight -- --source <isolated-copy> --destination <isolated-encrypted-copy>` performs source/destination table, row, migration-ID, integrity, foreign-key, and audit comparison. It refuses the live `data/cliniq.db` path and refuses destinations that do not exist.

## Isolated validation results

Windows 11 / Node 24.21.0:

- Encrypted suite: 25 tests, 23 passed, 0 failed, 2 skipped (POSIX-only tests).
- Plaintext preservation suite: 25 tests, 23 passed, 0 failed, 2 skipped.
- Restricted Windows ACL test passed.
- Broad-principal ACL test passed.
- Missing native provider, missing/incorrect keys, plaintext fallback, corruption, existing destinations, and migration mismatch tests passed.
- Migration CLI live-path refusal passed.
- `npm run lint` passed with the existing `review/inspect-anatomy-assets.mjs` unused-import warning.
- `npm run build` passed with the existing Vite large-chunk warning.

Ubuntu 24.04.5 / WSL2 / Node 24.21.0:

- Encrypted suite: 25 tests, 24 passed, 0 failed, 1 skipped (Windows-only ACL test).
- `npm run lint` passed with the existing unused-import warning.
- `npm run build` passed with the existing large-chunk warning.

No live database migration or overwrite was performed. The live database was not opened by any migration test.

## Historical backup evidence limitation

The investigation inventory found no retained historical encrypted backup or associated verification artifact in the inspected project or session evidence directories. `docs/database-encryption-poc.md` reports creation and verification of a transient AES-256-GCM backup, followed by removal of temporary copies; the backup itself, its hash, and a machine-readable verification record are not retained here. The isolated backup tests and platform results in this document verify implementation behavior on test data, not the availability or integrity of a historical production backup. No backup is selected or restored by this preparation document.
