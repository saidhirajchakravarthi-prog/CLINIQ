# CLINIQ SQLCipher Compatibility Proof of Concept

## Scope and compatibility assessment

This assessment was recorded before installing any SQLCipher-related package. All experiments use a verified copy of `data/cliniq.db`; the live file is not a conversion target.

Environment inspected:

- Windows 11 Home Single Language, 64-bit AMD64.
- Node.js `v24.21.0`.
- Built-in `node:sqlite` reports SQLite `3.53.4`; `PRAGMA compile_options` has no cipher or crypto option.
- The current database is `data/cliniq.db`, uses DELETE journal mode, passes `PRAGMA integrity_check`, has no foreign-key violations, and contains 32 application tables.
- The application initializes schema and additive migrations in `server/db.mjs`; current data access uses the synchronous `DatabaseSync` prepared-statement API.

### Options compared

| Option | Compatibility evidence | Constraints and decision |
|---|---|---|
| `better-sqlite3-multiple-ciphers@13.2.0` | Its README says Node `>=22`, SQLCipher legacy-v4 cipher compatibility, and prebuilt binaries for major platforms. Its v13.2.0 release matrix lists Windows/Linux x64 and arm64 plus Node 22+. The release bundles SQLite3 Multiple Ciphers 2.7.1 and SQLite 3.54.1. | Selected for an isolated POC because it covers the current Node 24 / Windows x64 environment and Linux deployments. This uses SQLite3 Multiple Ciphers' SQLCipher-compatible mode, **not the upstream SQLCipher binary**. Explicitly select `cipher='sqlcipher'` and `legacy=4`; the library's default cipher is different. A native addon and the SQLite3MC upstream have concentrated maintainer risk. |
| `@journeyapps/sqlcipher@6.0.0` | Its project README documents SQLCipher 4.14.0, Node 24, and source builds. | Not suitable for the current Windows host: the project explicitly says Windows and prebuilt binaries are unsupported. Linux/macOS builds require native toolchains and OpenSSL development support. |
| `@signalapp/sqlcipher@4.1.0` | Its README describes a Node-API wrapper around upstream SQLCipher, and package metadata was published for Node 24. | Not selected: the package is `AGPL-3.0-only`, requiring a licensing decision for CLINIQ, and the reviewed material did not establish supported Windows prebuilds. |
| Built-in `node:sqlite` / loading a cipher extension | Current built-in SQLite has no cipher build options. SQLCipher documents itself as a specially compiled SQLite variant, not a loadable extension. | Cannot provide transparent database encryption without replacing/rebuilding the SQLite implementation. |

Sources reviewed:

- [SQLCipher design and packaging](https://www.zetetic.net/sqlcipher/design/)
- [SQLCipher API, keying, integrity checks, and export](https://www.zetetic.net/sqlcipher/sqlcipher-api/)
- [better-sqlite3-multiple-ciphers README](https://github.com/m4heshd/better-sqlite3-multiple-ciphers)
- [v13.2.0 release and platform matrix](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/releases/tag/v13.2.0)
- [SQLite3 Multiple Ciphers license](https://github.com/utelle/SQLite3MultipleCiphers/blob/master/LICENSE)
- [JourneyApps SQLCipher README](https://github.com/journeyapps/node-sqlcipher)
- [Signal SQLCipher wrapper README](https://github.com/signalapp/node-sqlcipher)

The POC dependency will be installed only in a temporary directory, not into this repository or its lockfile. No backend database provider or application dependency is being replaced in this phase.

## Isolated POC procedure

1. Open the live SQLite database read-only and use the application's authenticated AES-256-GCM backup path to make a transient, verified copy. Generate the backup key in process memory; never print or persist it.
2. Restore that encrypted backup to a temporary plaintext working copy, then record schema, migration IDs, and row counts per table without printing row contents.
3. Convert a second copy using the candidate binding's explicit SQLCipher-compatible v4 mode and a process-memory-only random key.
4. Test correct-key reads, a transaction with a synthetic write, wrong-key rejection, missing-key rejection, integrity and foreign-key checks, close/reopen in a separate process, and unchanged schema/table counts.
5. Test backup/restore on an isolated encrypted copy. Remove all temporary database copies and package files after collecting non-sensitive results.

The live database, source migrations, application API, and dependency manifests remain unchanged.

## POC results

The candidate was installed in a temporary directory on Windows 11 / Node.js 24.21.0. No dependency was added to `package.json` or `package-lock.json`. The installed binding reported SQLite 3.54.1 and returned `cipher='sqlcipher'`, `legacy=4`.

The POC opened the live database read-only, created and verified an AES-256-GCM backup, and restored it to a separate ACL-restricted temporary copy before conversion. The conversion and all writes were limited to copies.

| Check | Result |
|---|---|
| Encrypted database creation with SQLCipher-compatible v4 mode | Passed; encrypted file did not have the ordinary SQLite header |
| Correct-key open and reads | Passed |
| Synthetic write in a transaction | Passed; the probe table was removed before comparing final state |
| Wrong key and missing key | Both rejected on read |
| Separate-process reopen | Passed |
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA foreign_key_check` | Zero violations |
| Schema, migration IDs, and row counts | Matched across all 32 application tables before and after conversion |
| Existing AES backup from the keyed candidate connection | Passed; backup verified, restored to an isolated copy, and re-encrypted with SQLCipher-compatible mode |
| Live database modification | None; live connection was opened read-only |

This proves the candidate binding's SQLCipher-v4 compatibility mode can encrypt and reopen a copy of the current database on the inspected Windows/Node runtime. It does **not** prove byte-level interoperability with the upstream SQLCipher binary; an independent SQLCipher CLI/library was not available on this Windows host. It also does not test the CLINIQ API against the replacement binding or Linux deployment.

The existing AES backup path can serialize a keyed candidate connection and produce an authenticated backup. Its restore operation writes a plaintext SQLite destination; an eventual encrypted deployment must restore only into a tightly protected staging location and re-encrypt before use, or implement a SQLCipher-aware direct restore. The POC used a restricted temporary ACL and removed its working copies afterward.

### Decision

**Technically possible but operationally risky; do not enable for production yet.**

The candidate was installed and exercised successfully on Windows 11 / Node 24.21.0, and the project's published matrix includes Node 24 on Windows and Linux. This is meaningful compatibility evidence for the SQLite3MC implementation's SQLCipher-v4 mode, but it is not an independent interoperability check against upstream SQLCipher. Linux was not exercised locally.

The native binding's synchronous prepared-statement API overlaps substantially with the current `DatabaseSync` interface, but the CLINIQ server was not switched to it and the full API/auth/CSRF/study-scope suite was not run against it. The application opens SQLite in `server/db.mjs`; that provider must set the key and cipher parameters before initialization or any schema query. The current backup CLI constructs the built-in Node `DatabaseSync`, so it cannot open an encrypted database as-is. The backup service can serialize a keyed candidate connection, but restore currently materializes a plaintext SQLite file; SQLCipher-aware restore/cutover integration is still needed.

Use the candidate only after cross-checking a converted copy with an independent upstream SQLCipher build, resolving the dependency/cryptographic review, validating Linux and Windows deployment artifacts, adapting the database provider and backup CLI, and running all backend regressions through the replacement provider. Pin the exact dependency and cipher parameters; do not rely on its different default cipher.

## Final validation

- The existing backend test suite was run from a temporary copy of the backend against a fresh isolated database so it could not write to the live database: **14 passed, 1 skipped, 0 failed**. The skipped case is POSIX-only file-mode validation on this Windows host.
- `npm run lint`: passed with the existing unused-import warning in `review/inspect-anatomy-assets.mjs`.
- `npm run build`: passed with the existing large-chunk warning.
- The temporary candidate package and database copies are removed after recording the results. The root dependency manifest and lockfile are not changed.
- Final read-only live-database check: integrity `ok`, zero foreign-key violations, 32 application tables, and no SQLite sidecars. Its SHA-256 matched the verified POC source copy. The live file's modification time was later than the earlier recorded observation (12:53:02 PM vs. 12:47:17 PM on Dec 4, 2026); the content hash matches, but the timestamp change cannot be attributed from available evidence, so metadata immutability is not claimed.

## Migration and recovery plan for a future approved change

1. **Preflight:** stop application writers, obtain an AES-256-GCM backup, verify its authentication tag and SQLite integrity, and preserve the original database and its permissions unchanged. Record schema hash, migration IDs, per-table counts, and foreign-key results.
2. **Stage:** restore to a protected staging volume. Convert only that copy using the explicitly selected cipher/version and a key loaded from a secret manager. Do not pass keys in command-line arguments, logs, or SQL diagnostics.
3. **Verify:** open the converted file with the key set before the first database read; verify SQLCipher cipher status/integrity where supported, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, schema/migration IDs, and all table counts. Exercise authentication, role checks, study scope, CSRF, transactions, and representative CRUD APIs against the encrypted copy.
4. **Backups:** implement SQLCipher-aware backup/restore before cutover. Encrypted database files must be backed up without making persistent plaintext staging copies. Verify restoration using the correct key and reject wrong keys/tampered files.
5. **Cutover:** only after separate approval, enter maintenance mode and stop all writers. Keep the original file under a separately secured, immutable rollback name; atomically switch the application to the verified encrypted copy and required SQLCipher provider/key configuration. Never overwrite the original during conversion.
6. **Interrupted conversion/rollback:** discard only the incomplete staging output after confirming the preserved original and verified backup remain intact. If post-cutover verification fails, stop writers and restore the original path from the preserved original or verified backup; then rerun the recorded integrity/count checks.
7. **Key lifecycle:** generate high-entropy keys outside the database, store them in a managed secret store, restrict access to the application identity, test recovery from escrow, and retain old keys until every database backup encrypted under them expires. Rekeying requires another verified copy and backup/restore drill.
8. **Platform rollout:** pin the exact native package, SQLite, cipher mode, and build artifacts for Windows and Linux. Test installation, ABI/runtime compatibility, ACLs or POSIX modes, journal/temp-file behavior, and recovery separately on each target platform. SQLCipher's documentation calls out temporary-file configuration as a separate exposure to assess.

No live migration is authorized or performed by this POC.

The later provider and backup integration is documented in [encrypted-database-provider.md](./encrypted-database-provider.md). It adds an opt-in SQLite3 Multiple Ciphers-compatible provider and encrypted restore flow, but does not migrate or replace the live database. Linux provider validation and upstream SQLCipher interoperability remain outstanding.

Linux validation is now complete: the pinned package loaded through its shipped Linux x64 prebuild on Ubuntu 24.04 / Node 24, 21 tests passed without skips, and a separate server/backup/restore/reopen process passed. Independent `sqlcipher3-binary@0.6.0` exchange also passed in SQLCipher-v4-compatible mode. These results support future controlled migration staging, not a live migration.
