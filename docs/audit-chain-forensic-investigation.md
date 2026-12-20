# Audit-Chain Forensic Investigation

## Scope and evidence boundaries

The only database used for this investigation was the preserved read-only forensic copy:

- `C:/Users/saidh/.copilot/session-state/dc0cdecc-1149-4b43-bb8f-8fdd4aed0fbd/files/live-db-forensic-20261206/cliniq-forensic.db`
- Copy SHA-256: `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`

The live database was not queried through application initialization and was not modified. The copy was opened in read-only mode.

No retained workspace Git metadata, historical database backup/snapshot, or backup verification artifact was available for independent comparison. The `database-encryption-poc.md` report records that a transient AES-256-GCM backup was created, verified, restored, and then removed; no backup file, file hash, manifest, key, or machine-readable verification record remains. That POC is evidence of a reported procedure, not an available historical comparison source. The only earlier fingerprint is the documented `5969FA3...` value.

## Canonical hash implementations

Current writer in `server/services/audit.mjs`:

```text
SHA256((previousHash || '') + '|' + eventId + '|' + timestamp + '|' + actorId +
       '|' + actorName + '|' + actorRole + '|' + action + '|' + entityType +
       '|' + entityId + '|' + detailsJson)
```

Legacy root formula:

```text
SHA256(eventId|timestamp|actorId|actorName|actorRole|action|entityType|entityId|detailsJson)
```

All 12 rows have `previous_hash = NULL`. The schema migration that added `previous_hash` occurred after the first two events, and none of the existing values were backfilled.

## Complete 12-event verification table

Independent calculated hashes below use the exact legacy formula and the forensic `details_json` text. The prior stored hash is only forensic row order; it is not a persisted `previous_hash`.

| # | Event ID | Timestamp | Action/entity | Stored hash | Independent calculated hash | Stored previous_hash | Prior stored hash | Result | Exact failure/success reason |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `EVT-1795798811037-51383557` | `2026-11-27T17:00:11.037Z` | `PLATFORM_INITIALIZATION` / `RESEARCH_GATEWAY/GENESIS` | `934c84fc1668dd0c85055fc44225c9649e1611e7254733c79187969334b3159e` | `6baf7db1c68b65bd8b9b185d9b7bea780eb4a63ae8472e9f8dedf4f916e346f3` | NULL | NULL | FAIL | Stored hash matches neither legacy nor root-chained formula |
| 2 | `EVT-1795798951045-18f2176b` | `2026-11-27T17:02:31.045Z` | `PLATFORM_INITIALIZATION` / `RESEARCH_GATEWAY/GENESIS` | `88ce0f8e3699f074cf71f0842a1b664ed99309456f32168eac7e96d422ce57fa` | `296c18fd5f0e34f06f38adbf893fc66cb3474d46ab6087d5094595bb52e05066` | NULL | `934c84fc1668dd0c85055fc44225c9649e1611e7254733c79187969334b3159e` | FAIL | Stored hash matches neither legacy nor root-chained formula |
| 3 | `EVT-1795854560581-030b6bde` | `2026-11-28T08:29:20.581Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/clinicaltrials_gov` | `2e6e9a7c94614028f59bf1d3c008f7801900234e1022d694c3544760df3f8cad` | `58e921bfb13739c27af595b14f6845bd4bd6d45689e83c4a91239086cd9a7f95` | NULL | `88ce0f8e3699f074cf71f0842a1b664ed99309456f32168eac7e96d422ce57fa` | FAIL | Stored hash matches neither legacy nor root-chained formula |
| 4 | `EVT-1795854562437-9a1d71d9` | `2026-11-28T08:29:22.437Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/pubmed_ncbi` | `e5927147013a10a787897ba2d7af5687fe4a54b417bd53a8c30aaf95f127e1ec` | `88a1444e7dbf6613a83bf8b8e7c1e5c861bb2c909da8cfd8d660492d11d684ad` | NULL | `2e6e9a7c94614028f59bf1d3c008f7801900234e1022d694c3544760df3f8cad` | FAIL | Stored hash matches neither legacy nor root-chained formula |
| 5 | `EVT-1795854576408-c7b57c3b` | `2026-11-28T08:29:36.408Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/tcia_imaging` | `ac3022fe4a94fc40e38205a0f9e1354c3fc075e1ac914406d4d95d79a6cd1f29` | `f2d25fe0c529e772f1553d449a7cc1bbc10838b4fac8261c87336e0abd55f492` | NULL | `e5927147013a10a787897ba2d7af5687fe4a54b417bd53a8c30aaf95f127e1ec` | FAIL | Stored hash matches neither legacy nor root-chained formula |
| 6 | `EVT-1795854910481-cb280fc3` | `2026-11-28T08:35:10.481Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/tcia_imaging` | `865f328b4898f2bb65b46aab6d200e8f751b7edca52edd609eaffa7f6c7a4a74` | `865f328b4898f2bb65b46aab6d200e8f751b7edca52edd609eaffa7f6c7a4a74` | NULL | `ac3022fe4a94fc40e38205a0f9e1354c3fc075e1ac914406d4d95d79a6cd1f29` | PASS | Exact legacy formula |
| 7 | `EVT-1795854911018-48675008` | `2026-11-28T08:35:11.018Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/clinicaltrials_gov` | `d1b42c2f2962dadf75c8e4783084c8b16056eca741df2d224506f339a1014838` | `d1b42c2f2962dadf75c8e4783084c8b16056eca741df2d224506f339a1014838` | NULL | `865f328b4898f2bb65b46aab6d200e8f751b7edca52edd609eaffa7f6c7a4a74` | PASS | Exact legacy formula |
| 8 | `EVT-1795854912070-9f856c87` | `2026-11-28T08:35:12.070Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/pubmed_ncbi` | `0feadbc32fc21f985fc165fe74cdd681c7be557a4cfcf6b1faa1bbd82c2316c6` | `0feadbc32fc21f985fc165fe74cdd681c7be557a4cfcf6b1faa1bbd82c2316c6` | NULL | `d1b42c2f2962dadf75c8e4783084c8b16056eca741df2d224506f339a1014838` | PASS | Exact legacy formula |
| 9 | `EVT-1795854912115-fa0e2218` | `2026-11-28T08:35:12.115Z` | `EXECUTE_DATA_QUALITY_AUDIT` / `QUALITY_RULES/ENGINE_V2` | `72eebaf3fc52a2c404297a2a866011178791447e038e0e33af854abfe1f33470` | `72eebaf3fc52a2c404297a2a866011178791447e038e0e33af854abfe1f33470` | NULL | `0feadbc32fc21f985fc165fe74cdd681c7be557a4cfcf6b1faa1bbd82c2316c6` | PASS | Exact legacy formula |
| 10 | `EVT-1795855018752-95f853bb` | `2026-11-28T08:36:58.752Z` | `RESOLVE_AI_QUALITY_FINDING` / `DATA_QUALITY_FINDING/DQ-NCT06807606-NO-SEC-OUTCOMES` | `49c5e0d57930e1c6c92afc93920d822df752a39b6c7d10559e93774e990df80b` | `49c5e0d57930e1c6c92afc93920d822df752a39b6c7d10559e93774e990df80b` | NULL | `72eebaf3fc52a2c404297a2a866011178791447e038e0e33af854abfe1f33470` | PASS | Exact legacy formula |
| 11 | `EVT-1795855261763-9405c085` | `2026-11-28T08:41:01.763Z` | `EXECUTE_DATA_QUALITY_AUDIT` / `QUALITY_RULES/ENGINE_V2` | `df8c1e20ec14f13824f576d02c723d0902dee49db90f2efd32f45155e45b64c2` | `df8c1e20ec14f13824f576d02c723d0902dee49db90f2efd32f45155e45b64c2` | NULL | `49c5e0d57930e1c6c92afc93920d822df752a39b6c7d10559e93774e990df80b` | PASS | Exact legacy formula |
| 12 | `EVT-1796018143833-bd120ea3` | `2026-11-30T05:55:43.833Z` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE/clinicaltrials_gov` | `de76a7f560c98ef666665e0ba31c253535b9cb91346e29084e6838aa4208b98f` | `de76a7f560c98ef666665e0ba31c253535b9cb91346e29084e6838aa4208b98f` | NULL | `df8c1e20ec14f13824f576d02c723d0902dee49db90f2efd32f45155e45b64c2` | PASS | Exact legacy formula |

## Seven successful events

Events 6–12 independently satisfy the exact legacy formula using the forensic `details_json` text. They do not form a cryptographic hash chain because every `previous_hash` is NULL. The adjacent stored hashes are visible only through forensic row order. They demonstrate that events 6–12 were serialized consistently under a root/legacy formula, not that the database has a complete chain.

## Confirmed facts

- The five failures are events 1–5.
- All stored `previous_hash` values are NULL.
- Events 6–12 match the legacy formula exactly.
- Events 1–5 match none of the recognized current, root-chained, or legacy formulas.
- The immutability triggers prevent normal application updates/deletes but do not prove historical origin.
- The migration that added `previous_hash` did not backfill or convert the earlier rows.
- No Git history or backup/snapshot was available.
- The live and preserved forensic copy currently have the same SHA-256.

## Plausible explanations

1. **Canonical serialization changed.** An earlier implementation may have serialized fields, details, separators, actor fields, or JSON differently. A search of common field subsets and separators found no match for events 1–5.
2. **Legacy implementation existed.** Events 1–5 may use an obsolete hash algorithm or payload not represented in current source. This is plausible but not proven.
3. **Hash chain was introduced after genesis.** Events 6–12 are consistent with a later root-only implementation. The transition is temporally plausible but no source snapshot proves it.
4. **Partial migration/state transition.** Events 3–5 occurred after migrations, while 1–2 preceded them. This could reflect database setup and code transitions rather than tampering.
5. **Genuine integrity violation.** Direct database content could have been changed, or an earlier writer could have stored invalid hashes. The update/delete triggers make ordinary application alteration unlikely, but SQLite triggers do not prove no direct or historical write occurred.

No direct cryptographic evidence distinguishes serialization-change explanations from genuine violations for events 1–5.

## Unresolved questions

- What implementation generated events 1–5?
- Did those events ever match a historical canonical formula that is absent from repository history?
- Was `previous_hash` migration additive rather than a backfill, and at what application revision did the legacy writer begin?
- Did test startup insert events 1–5 or alter any audit fields?
- Why did events 3–5 occur after migrations but still use a nonrecognized format?
- Can a trustworthy pre-change database backup be recovered outside the workspace?
- Did the live fingerprint change because of audit activity, migrations/seeds, page metadata, test rollback, or another external writer?

## Fingerprint explanation

The prior fingerprint difference is confirmed: `5969FA...` is documented, and current live/copy fingerprint is `EE6BC5...`. It is not established that the five audit hash failures caused the file-fingerprint change. No byte-level before/after snapshot or trustworthy backup is available.

The prior investigation identified unguarded test startup as a plausible contributor. The current evidence supports that test initialization/migration activity could alter SQLite metadata or seed/migration/audit rows, but it does not prove that the fingerprint change occurred that way.

## Remediation plan, requiring approval

1. Preserve the live database and the forensic copy read-only.
2. Search system backup/volume-shadow-copy/external backup sources for a trustworthy pre-change copy.
3. If a historical source copy is found, independently compare event fields and hash formulas before any live operation.
4. Identify the historical audit hash implementation from package snapshots or source-control history.
5. Recalculate a non-destructive audit report on disposable copies using an approved known-era mapping.
6. Do not regenerate or rewrite existing stored hashes until event provenance is approved.
7. In a future code change, make audit verification explicit for legacy, unknown-era, and current chain formats with no format-only acceptance.
8. Implement a migration that can only run in an approved maintenance copy and that preserves original hashes, previous hash values, and audit evidence.
9. Reconcile clinical/source data and audit events from an approved backup before any live cutover.
10. Treat the live file as evidence until an authorized recovery owner approves an isolated restore or migration.

No live repair, reconciliation, regeneration, migration, or recovery was performed.
