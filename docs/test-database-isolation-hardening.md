# Test Database Isolation Hardening

## Scope and live-file safety

This phase hardens automated-test database selection and cleanup only. It does not initialize, migrate, open through SQLite, or modify the live database.

Filesystem-only baseline for `data/cliniq.db` before validation:

- SHA-256: `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`
- Size: `1,495,040` bytes
- Last write time (UTC): `2026-12-06T08:19:06.8116246Z`

## Safeguard review

Before this change:

- `server/database-path.mjs` used `path.resolve`, which normalized relative paths but did not resolve filesystem aliases.
- `server/test/test-isolation-guard.mjs` rejected an unset path and a string-equal live path, but did not detect symlink, junction, hard-link, or other canonical aliases.
- `server/test/run-tests.mjs` already created a unique temporary directory and random encryption key, but did not prove ownership before recursively cleaning the directory.
- The database provider defaults to plaintext SQLite outside production configuration. The test runner selected encryption, but direct test startup needed stricter enforcement.

## Implemented safeguards

- Database paths are canonicalized with `fs.realpathSync.native`, resolving existing symlinks, junctions and reparse-point redirections. For nonexistent database files, the nearest existing ancestor is canonicalized and missing path components are appended.
- Live-path comparisons are case-insensitive on Windows and also compare filesystem device/inode identity for existing files, protecting against hard links.
- The test guard requires explicit `CLINIQ_DATABASE_PATH`, `sqlcipher-v4`, a key file, a unique `cliniq-test-*` directory under the system temp root, and a matching runner ownership marker/token. The database and key must be the expected files inside that directory.
- `server/db.mjs` applies the same validation in Node test workers before creating or initializing a database, so missing configuration cannot fall back to `data/cliniq.db`.
- Each runner invocation creates its own `mkdtemp` directory, random 32-byte key, exclusive key file, and ownership marker. The database path is explicitly selected inside that directory.
- Cleanup verifies the canonical path, directory identity, regular-directory status, and marker token before removing the runner-owned directory. A mismatched or unrelated directory is refused.
- Focused regression cases cover absolute and relative live paths, file symlink aliases, Windows directory-junction aliases, missing configuration, default-path fallback, unrelated-directory cleanup refusal, and cleanup not following an outside directory alias.

## Validation

Validation is intentionally limited to syntax checks and the isolated regression cases; the full backend suite is not run in this phase.

- Syntax check: `node --check` on `server/database-path.mjs`, `server/test-isolation.mjs`, `server/test/test-isolation-guard.mjs`, `server/test/run-tests.mjs`, `server/test/test-isolation.test.mjs`, and `server/db.mjs` — passed.
- Isolated regression command: `node server/test/run-tests.mjs --isolation-only` — 8 passed, 0 failed, 0 skipped.
- Covered alias cases: direct absolute path, relative path, file symlink, and Windows directory junction; both symlink and junction cases executed successfully on this Windows host.
- Default fallback, missing configuration, unrelated temp-directory protection, and cleanup boundary cases — passed.
- Live database SHA-256 after validation (filesystem hashing only): `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`, matching the pre-validation hash.
- Live file size and last-write timestamp after validation: `1,495,040` bytes; `2026-12-06T08:19:06.8116246Z`, unchanged from baseline.
- Skipped cases: none.

The targeted runner creates and validates a new disposable encrypted test context before spawning tests. Alias regression cases invoke only the guard; they do not pass an alias to SQLite.

The full backend test suite, build, and lint were not run.

## Remaining boundaries

- A live filesystem can change concurrently outside this process; filesystem identity checks reduce accidental aliasing but do not replace operating-system access controls or protection against a privileged concurrent actor.
- Tests invoked outside the supported runner must provide the runner-owned temp context and are rejected otherwise. Do not execute arbitrary test commands against a persistent database path.
- No migration, restore, repair, recovery, or full test suite is authorized or performed here.
