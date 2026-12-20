# CLINIQ Phase 10 Backup and Recovery Acceptance

## Configuration blocker

Backup and restore operations require `CLINIQ_BACKUP_KEY`.

- It must be Base64 for exactly 32 random bytes.
- It is independent from `CLINIQ_DATABASE_KEY_FILE`.
- SQLCipher restore additionally requires `CLINIQ_DATABASE_ENCRYPTION=sqlcipher-v4` and a valid database key.
- `CLINIQ_DATABASE_PATH` must identify the source for create operations and must never be `data/cliniq.db` for tests.
- Backup output and restore destination must be private, new paths.

The missing key previously caused a closed-failure result; no fallback or plaintext backup was used.

## Disposable recovery drill

The `npm run backup:phase10-drill` command created a temporary SQLCipher database, inserted TEST ONLY participant, visit and audit rows, created an AES-256-GCM backup and restored it to a second encrypted database.

Verified:

- Source participant, visit and audit identifiers survived restore.
- Participant-to-visit and participant-to-audit relationships remained intact.
- SQLite integrity returned `ok`.
- Foreign-key violations: 0.
- Tampered backup authentication failed closed.
- Wrong database key failed closed.
- The temporary drill directory was removed automatically.
- No live or forensic database was used.

## Key management

- Generate database and backup keys in a protected secret manager or approved key service.
- Keep database and backup keys separate.
- Never place keys in source code, browser variables, logs or screenshots.
- Back up the key escrow independently from database/backup media.
- Preserve each backup key until every backup encrypted with it has expired.
- Rotate by creating and verifying a new backup with the new key, then update restore runbooks.

## Backup schedule

Set an approved schedule for:

- Encrypted database backups.
- Backup verification.
- Isolated restore drills.
- Key escrow verification.
- Retention and deletion approval.
- Monitoring and alerting for failed backup/restore operations.

No fixed schedule is enabled in this repository until the deployment owner approves it.

## Windows and deployment controls

- Database, key, backup and temporary directories require restrictive ACLs.
- The service identity, SYSTEM and required administrators should be the only principals with access.
- Review inherited ACLs; Windows inherited broad access is not evidence of a secure configuration.
- POSIX deployment directories/files must exclude group and other users.
- Production should bind loopback and use an approved HTTPS reverse proxy.

## Monitoring and incident response

- Log backup creation, verification and restore failures without key material.
- Alert on backup age, key access anomalies, restore failures and integrity violations.
- Preserve audit chain export and verify audit integrity before and after recovery.
- Stop writes, isolate affected systems and obtain authorization before live cutover.

## Final verification

- `npm test`: 36 passed, 2 platform-specific skips, 0 failed.
- `npm run build`: passed.
- `npm run lint`: passed.
- `npm audit`: 0 vulnerabilities.
