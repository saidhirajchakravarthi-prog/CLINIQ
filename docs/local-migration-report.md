# CLINIQ Local Copy Verification Report

**Date:** 2026-12-08  
**Source:** `C:\Users\saidh\OneDrive\Documents\CLINIQ`  
**Destination:** `C:\Users\saidh\Documents\CLINIQ`

## Result

The project was copied to the local Documents path. The source OneDrive project was not deleted, renamed, moved, or otherwise modified by the copy operation. Both copies are retained pending explicit approval for any later source removal.

The destination did not exist before copying. The final path and its ancestors (`C:\Users`, `C:\Users\saidh`, and `C:\Users\saidh\Documents`) are ordinary directories, not Windows reparse points. The destination path is outside the OneDrive directory.

## Copy and verification method

The copy used Robocopy with `/E /COPY:DAT /DCOPY:DAT /XJ /R:0 /W:0`, preserving directory structure, file data, attributes, and timestamps where supported, while not following junctions. No reparse points were present in the source or destination. Robocopy returned exit code `1`, indicating files were copied without an error status.

The source and destination were independently inventoried, including hidden files and directories. Each file was SHA-256 hashed using filesystem reads; the database was not opened through SQLite. File modification timestamps were compared as metadata.

| Verification | Source | Destination | Result |
|---|---:|---:|---|
| Files | 15,529 | 15,529 | Exact inventory match |
| Directories | 794 | 794 | Exact inventory match |
| Total file bytes | 328,826,606 | 328,826,606 | Match |
| Missing / extra files | — | — | 0 / 0 |
| Content hash mismatches | — | — | 0 |
| File timestamp mismatches | — | — | 0 |
| Missing directories | — | — | 0 |
| Reparse points skipped / found | 0 | 0 | None |
| Enumeration or hash errors | 0 | 0 | None |

The report was then added to both project copies. It is an intentional identical addition and was not part of the preceding 15,529-file source inventory.

## Specific file checks

| File | Size | SHA-256 | Result |
|---|---:|---|---|
| `data\cliniq.db` | 1,495,040 bytes | `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B` | Source and destination match |
| `package.json` | 1,210 bytes | `2CA17836B837FDBA8B6026B539EC67A6887A4C647327EDB670C278C2862D6561` | Source and destination match |
| `package-lock.json` | 91,053 bytes | `10CEE732C3411272036F5A025FF92E87C5552F2FFDF3D194A010A4F8E98317A3` | Source and destination match |
| `docs\live-database-fingerprint-investigation.md` | 15,626 bytes | `66D81637A50A76B5E4F2C6C962D37C76A4DD260A813EA0633DD73824EA5B4699` | Source and destination match |
| `docs\audit-chain-forensic-investigation.md` | 11,478 bytes | `9BEE9E9EEC505B5200F539B173CCFED48C987778D08FAC72060593446FA6BE44` | Source and destination match |
| `docs\audit-hash-discrepancy-investigation.md` | 13,988 bytes | `31C54C4A372944CD81B3C1B76D9F3BE247C5034E56E8A5FF74329328402D98DF` | Source and destination match |
| `docs\external-backup-discovery-report.md` | 6,558 bytes | `06462D73A7E6268CCCD9C463F67AC71008802C7FF86D6DBD57F1A5522E011492` | Source and destination match |
| `docs\recovery-source-investigation.md` | 7,833 bytes | `F2255216F350CB5A564E8B84552E5421FA975E9C4BA1BCC2306473102DD79CCB` | Source and destination match |
| `docs\onedrive-version-history-investigation.md` | 4,773 bytes | `15A28E18E91AEBA0524306695075D75E67C8597B0C7EDDC029F1A064EF435133` | Source and destination match |
| `.env.example` | 430 bytes | `1A1E3D1D59EB8B4FA0A5E8DF2367BAF25F0AD6FA0D399636CD11F903A6881830` | Source and destination match; contents not printed |

All other files, including hidden files, server and frontend source, configuration, and installed project files, were included in the full inventory comparison. Their contents and names were not printed individually.

## Forensic evidence outside the project tree

The preserved forensic evidence directory is outside the source project and was not part of the project-tree copy. It remains at:

`C:\Users\saidh\.copilot\session-state\dc0cdecc-1149-4b43-bb8f-8fdd4aed0fbd\files\live-db-forensic-20261206`

The forensic database copy was separately checked using filesystem hashing only: 1,495,040 bytes, last modified `2026-12-06T08:19:06.8116246Z`, SHA-256 `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`. It was not opened through SQLite or modified. The session evidence directory was not moved or duplicated.

## Safety and limitations

- No application startup, test, migration, initialization, recovery, or database operation was run.
- No database was opened through SQLite.
- No `.env` contents, encryption keys, passwords, or tokens were printed.
- No source file or database was changed by the copy operation. The only intentional source-tree addition is this report, which is also copied to the destination.
- The project copy was verified at the time of this report; later changes to either tree are outside this verification.

## Approval boundary

The original OneDrive project remains in place. Do not remove or rename it until the user explicitly approves that separate action.
