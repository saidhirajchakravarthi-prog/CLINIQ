# CLINIQ External Backup Discovery and Verification Report

## Status

The approved locations were searched for retained CLINIQ backups and related verification evidence. No encrypted backup candidate, manifest, checksum record, or backup verification log was found. Consequently, no candidate could be authenticated or restored for isolated integrity checks, and no recovery source is recommended.

No live database operation was performed. The live `data\cliniq.db` was excluded from candidate handling and was not opened through SQLite, read, hashed, or modified during this phase.

## Locations searched

Only the exact locations approved for this investigation were searched. Directory traversal did not follow Windows reparse-point directories; none were encountered under `data`.

| Approved location | Result |
|---|---|
| `C:\Users\saidh\OneDrive\Documents\CLINIQ\backups` | Directory not present |
| `C:\Users\saidh\OneDrive\Documents\CLINIQ\data\backups` | Directory not present |
| `C:\Users\saidh\OneDrive\Documents\CLINIQ\backup` | Directory not present |
| `C:\Users\saidh\OneDrive\Documents\CLINIQ\data` | Searched for backup-like names and database/archive/encrypted-backup formats. No candidate found; the exact live database path was excluded. |
| `C:\Users\saidh\.copilot\session-state\dc0cdecc-1149-4b43-bb8f-8fdd4aed0fbd\files\live-db-forensic-20261206` | Preserved forensic copy and investigation scripts found; no encrypted backup, manifest, checksum record, or verification log found. |

This was not a disk-wide search. No other personal folders, external drives, or cloud-synced locations were inspected.

## Files and candidate assessment

The only database image found in the approved evidence folder was:

| File | Size | Last write time (UTC) | SHA-256 | Assessment |
|---|---:|---|---|---|
| `cliniq-forensic.db` | 1,495,040 bytes | 2026-12-06 08:19:06 UTC | `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B` | Preserved plaintext forensic copy, not an encrypted backup or independent historical recovery candidate. Its hash matches the fingerprint recorded in the prior investigation. |

The hash above was obtained by filesystem hashing only. This phase did not open the forensic copy through SQLite or repeat database integrity checks. Investigation scripts in the same folder are not backup artifacts.

## Backup configuration and verification method

The inspected backup documentation states that encrypted backups use the `CLINIQ-ENC-BACKUP-v1` AES-256-GCM format and that deployments retain backups outside application data according to their own policy. The documentation does not name a configured retention directory. The backup CLI requires an explicit `--output` path to create a backup, an explicit `--input` path to verify one, and explicit input and new output paths to restore one.

The existing verifier in `server/services/backup.mjs` authenticates and decrypts the backup in memory, then checks the SQLite image's integrity and foreign-key consistency. It was not run because no candidate backup was found.

The environment variable used by the verifier is `CLINIQ_BACKUP_KEY`. It was not configured in the current process environment; its value was not read or displayed. Whether an authorized secret manager or escrow holds the key is unknown. No candidate was available for authentication regardless.

## Verification results

| Check | Result |
|---|---|
| Encrypted backup candidates discovered | None |
| Candidate SHA-256 and metadata | Not applicable; no candidate |
| Backup authentication using the existing verifier | Not run; no candidate and no key configured in this process |
| SQLite integrity and foreign-key checks on a restored candidate | Not run; there was no candidate to restore |
| Schema or migration comparison against a candidate | Not possible |
| Live database SQLite access or modification | None |
| Forensic-copy fingerprint | Filesystem SHA-256 matched the prior documented fingerprint; this does not establish historical completeness or clinical-record integrity |

## Confirmed findings, limitations, and unknowns

### Confirmed

- The three specifically named project backup directories do not exist.
- No matching backup-like artifact was found in the approved `data` directory, excluding the live database path.
- The approved session evidence directory contains the preserved forensic database copy and investigation scripts, but no retained encrypted backup or associated verification records.
- The forensic copy's current SHA-256 matches the fingerprint documented previously.
- The current process environment does not contain `CLINIQ_BACKUP_KEY`.

### Limitations

- Search was restricted to the approved paths and was based on directory contents and backup-related names/formats; arbitrary-named artifacts outside those paths were not searched.
- No encrypted candidate was available to test the verifier, key compatibility, SQLite integrity, foreign keys, schema, or migration versions.
- The forensic-copy hash is not a backup authentication record and does not prove that the copy is complete, historically trustworthy, or representative of all clinical data.
- The environment-variable check does not establish whether the key exists in an external secret manager, escrow, or another approved store.

### Unknown

- Whether any backup exists in another approved operational, external-drive, or cloud-retention location.
- Whether a corresponding backup key and independent verification record are held elsewhere.
- Whether any undiscovered candidate predates the database state represented by the forensic copy.
- Whether any candidate, if later found, would pass authentication and integrity checks.

## Recommended next action

Ask the backup owner or deployment administrator for the exact retention or escrow location and an authorized method to access the corresponding backup key without exposing it. After explicit path approval, inventory only that location. For any candidate, preserve it unchanged, record its metadata and SHA-256, authenticate it with the existing verifier using an authorized key, and—only if authentication succeeds and the destination is unambiguous—restore to a newly created disposable directory for integrity, foreign-key, schema, and migration comparison.

Do not select a recovery source, restore over any existing file, reconcile audit records, or perform a live database operation without separate explicit approval.
