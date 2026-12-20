# Encrypted Database Provider Integration

## Architecture

The application keeps `node:sqlite` as its default provider and adds an explicit `sqlcipher-v4` provider backed by the optional, exact-pinned `better-sqlite3-multiple-ciphers@13.2.0` package. Both expose the synchronous database methods used by `server/db.mjs` and the API/services; existing queries and migrations are unchanged. `CLINIQ_DATABASE_ENCRYPTION=sqlite` (the default) selects the existing provider. `CLINIQ_DATABASE_ENCRYPTION=sqlcipher-v4` selects the encrypted provider. Unsupported values, missing keys, missing packages, native-load failures, and wrong keys fail closed; there is no fallback to plaintext.

A deployment-provided `CLINIQ_DATABASE_KEY_FILE` contains exactly 32 random key bytes encoded as 64 hexadecimal characters. The key loads before any schema read, is used only to configure the connection, and is cleared from the application-owned buffer after opening. It is not stored in the database or logged. POSIX key files must be owned by the service user and exclude group/other access. Windows ACLs are not verified in application code and must be restricted by deployment; mounted secret permissions and key backup/recovery remain operational requirements. The database and restore staging files use mode `0600` on POSIX. `CLINIQ_DATABASE_PATH` can select an explicit database path; the default remains `data/cliniq.db`.

The provider remains opt-in. The live `data/cliniq.db` was not opened as a database, converted, replaced, or written during this integration. Its read-only SHA-256 matched the fingerprint from the prior POC. The current SQLite provider remains available and is still the default. The API server closes its database connection on `SIGINT` and `SIGTERM`.

## Backup/restore boundary

The AES-256-GCM `CLINIQ-ENC-BACKUP-v1` envelope is unchanged and remains compatible with existing backups. Snapshot serialization and decryption happen in memory; backup creation writes only the encrypted backup. For encrypted restore, the authenticated SQLite image is opened in memory and copied transactionally into a new encrypted staging database. Tables, rows, indexes, views, triggers, autoincrement sequences, `user_version`, and `application_id` are copied and checked; integrity, foreign keys, table counts, and encrypted reopen are verified before publication. No plaintext staging database file is written. The encrypted staging file is published with an exclusive hard link; an existing destination is never overwritten. An interrupted restore can leave an encrypted `.partial` file, which must be reviewed and removed only after confirming no restore process is active. The existing plaintext restore mode remains available when the selected database provider is plaintext.

The AES backup key (`CLINIQ_BACKUP_KEY`) is separate from the database key. The encrypted restore destination must be on a private local filesystem that supports hard links. The current application schema was exercised; future virtual tables or custom SQLite extensions need restore-specific compatibility tests.

This is SQLite3 Multiple Ciphers' SQLCipher-v4-compatible mode. It passed an isolated database exchange with independently packaged `sqlcipher3-binary@0.6.0`; compatibility with every upstream build remains unverified.

## Validation results

### Windows 11 / Node.js 24.21.0

- The native package installed and loaded successfully.
- Full `npm test` ran with `CLINIQ_DATABASE_PATH` set to a new temporary database and encryption enabled: **21 tests, 19 passed, 0 failed, 2 skipped**. The skips are POSIX-only file-permission tests.
- Full `npm test` also ran through the preserved plaintext provider against a separate fresh temporary database: **21 tests, 19 passed, 0 failed, 2 skipped**.
- API, database authentication/sessions, role permissions, per-study isolation, CSRF, audit verification, migrations, backup and restore all ran through the encrypted application database.
- A separate server process started against an isolated encrypted database, returned a healthy API response, completed encrypted backup creation and verification, restored to a new encrypted database, reopened that database, passed `integrity_check`, and shut down on `SIGTERM`.
- The existing AES backup format was retained; wrong backup keys, authentication-tag corruption, wrong database keys, missing keys, existing destinations, and plaintext database files in encrypted mode were rejected. A plaintext DB test confirmed byte-for-byte non-modification when opened in encrypted mode.
- `npm run lint`: passed with one existing unused import warning in `review/inspect-anatomy-assets.mjs`.
- `npm run build`: passed; Vite reports the existing large-chunk warning.

### Ubuntu 24.04 / WSL2 / Node.js 24.21.0

Linux native compatibility is **verified** using the package's shipped Linux `prebuilds/linux-x64` binary and `npm ci --include=optional --ignore-scripts`.

- Ubuntu 24.04.5 LTS, x86_64, Node.js 24.21.0.
- The default WSL image has no `make`, GCC, G++, Clang, CMake, or Ninja and has no passwordless `sudo`. No system packages or administrator credentials were used.
- The provider was installed from the isolated copy and loaded normally. This proves the user-space prebuilt route is sufficient on this Linux runtime.
- Full `npm test` on an isolated encrypted database: **21 passed, 0 failed, 0 skipped**.
- `npm run lint`: passed with the existing unused-import warning in `review/inspect-anatomy-assets.mjs`.
- `npm run build`: passed with the existing Vite large-chunk warning.
- Separate server process: `health` returned 200/healthy.
- Backup creation: passed, 364593 encrypted bytes.
- Backup verification: passed with the existing AES-256-GCM format.
- Restore to a new encrypted database: passed; no plaintext intermediate database remained.
- Separate-process reopen: `integrity_check=ok`, foreign-key violations `0`, 32 application tables.
- Graceful `SIGTERM` shutdown: passed.

### Upstream SQLCipher interoperability

An isolated real database exchange passed using `better-sqlite3-multiple-ciphers@13.2.0` and independently packaged `sqlcipher3-binary@0.6.0` under a temporary Python user environment:

- The Node candidate created a SQLCipher-v4-compatible database with synthetic rows.
- The independent Python SQLCipher binary opened it, read a Node-created row, wrote a Python-created row, committed, and passed `integrity_check`.
- The Node candidate reopened the same file and read both rows.
- Both database files used an encrypted header and were isolated temporary files.
- Wrong-key and missing-key rejection remains covered by the provider tests.

This proves encrypted-file interoperability with one independently packaged SQLCipher implementation in this Linux environment. It does not prove compatibility with every upstream SQLCipher release, build flag combination, platform, or deployment. The provider is suitable for future controlled migration staging, but the candidate/native package and key/backup recovery procedures still require a deployment approval and Linux/Windows recovery drill.

### Limitations and future controlled migration

- Upstream interoperability was verified with one independently packaged implementation, `sqlcipher3-binary@0.6.0`; other releases/builds remain unverified.
- Linux native prebuild installation and operational backup/restore are verified only on Ubuntu 24.04 / x64 / Node 24.
- The application has not been switched from the plaintext database, and no existing database was migrated.
- Windows key-file ACL enforcement is external; secret-manager access controls, escrow/recovery, key rotation, backups of the key, and filesystem protection require deployment procedures.
- The candidate's native dependency and SQLite3MC maintenance/licensing posture require ongoing review. This is not a production-readiness or compliance claim.

For a future approved migration:

1. Provision and test the pinned native package, key file, filesystem permissions, and backup recovery on each deployment platform. Cross-check a test copy with upstream SQLCipher if interoperability is required.
2. Stop writers and create/verify an AES-256-GCM backup using the existing plaintext provider and a separate backup key. Record integrity, schema/migration IDs, foreign-key results, and row counts.
3. Keep the original file untouched. Select `sqlcipher-v4` with a new managed database key and restore the AES backup to a new, private staging path using `server/backup-cli.mjs restore --input <backup> --output <new-path>`. Restore refuses an existing output and does not create a plaintext staging file.
4. Open the staged database with the encrypted provider and run integrity, foreign-key, schema/count, auth, role, study-scope, CSRF, audit, CRUD, and backup/restore checks. Run the application regression suite against the encrypted staging database.
5. After separate approval, point the deployment at the verified encrypted database path and restart in maintenance mode. Preserve the original and a verified backup for rollback; do not overwrite or delete the original as part of conversion.
6. Document protected key escrow and recovery before cutover. A lost database key makes the encrypted database and its backups unrecoverable; key rotation requires a separately tested copy-and-restore procedure.

The current integration stops before any live database migration.
