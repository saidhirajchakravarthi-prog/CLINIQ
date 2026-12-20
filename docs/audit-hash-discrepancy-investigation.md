# Audit Hash Discrepancy Investigation

## Scope and evidence controls

This investigation used only the preserved forensic copy:

- Path: `C:/Users/saidh/.copilot/session-state/dc0cdecc-1149-4b43-bb8f-8fdd4aed0fbd/files/live-db-forensic-20261206/cliniq-forensic.db`
- Expected and observed SHA-256 before inspection: `EE6BC5B6E53B08C9082D766F2130F25482F4FB252463CE754F74A0F3BA4C0B4B`
- SHA-256 after read-only inspection: unchanged
- `PRAGMA integrity_check`: `ok`
- `PRAGMA foreign_key_check`: zero violations
- Audit rows inspected: 12

The copy fingerprint matched the previously recorded forensic fingerprint and passed SQLite integrity before audit rows were read. The live database was not opened through SQLite, application initialization, or a CLI. No audit rows or hashes were changed.

The forensic copy has the ordinary `SQLite format 3` header and is a plaintext SQLite copy. It contains sensitive evidence and must remain protected under its existing restricted access controls.

## Formulas and verification rules

The current writer in `server/services/audit.mjs` calculates:

```text
H_current = SHA256((previousHash or "") + "|" + eventId + "|" + timestamp
                   + "|" + actorId + "|" + actorName + "|" + actorRole
                   + "|" + action + "|" + entityType + "|" + entityId
                   + "|" + detailsJson)
```

It reads the last stored audit hash, uses it as `previousHash`, and inserts it into `previous_hash`.

The current verifier in `server/services/audit.mjs` and `server/audit-integrity-cli.mjs` also recognizes these formats:

```text
H_legacy = SHA256(eventId|timestamp|actorId|actorName|actorRole|action
                  |entityType|entityId|detailsJson)

H_root = SHA256(|eventId|timestamp|actorId|actorName|actorRole|action
                |entityType|entityId|detailsJson)
```

For rows with non-NULL `previous_hash`, the verifier requires both the current chained formula and a matching previous-event reference. For rows with NULL `previous_hash`, it accepts `H_legacy` or `H_root`. All 12 forensic rows have `previous_hash = NULL`.

For the independent legacy calculation below, the exact stored `details_json` text was used; the verifier's `{}` fallback applies only to NULL or empty details. In this copy every `details_json` value is non-NULL, non-empty, valid JSON, and `JSON.stringify(JSON.parse(details_json))` is byte-for-byte identical to the stored text.

## All 12 audit events

The `Calculated H_legacy` column is the independent SHA-256 result using the documented legacy-compatible formula above. `previous_hash` is the stored column value, not an inferred link to the preceding row.

| # | Event ID | Timestamp | Actor ID / name / role | Action / entity type / entity ID | Stored hash | `previous_hash` | Calculated `H_legacy` | Classification |
|---:|---|---|---|---|---|---|---|---|
| 1 | `EVT-1795798811037-51383557` | `2026-11-27T17:00:11.037Z` | `USER-SYSTEM` / `System Bootstrap` / `System Architect` | `PLATFORM_INITIALIZATION` / `RESEARCH_GATEWAY` / `GENESIS` | `934c84fc1668dd0c85055fc44225c9649e1611e7254733c79187969334b3159e` | NULL | `6baf7db1c68b65bd8b9b185d9b7bea780eb4a63ae8472e9f8dedf4f916e346f3` | **Failed** recognized formulas; cause inconclusive |
| 2 | `EVT-1795798951045-18f2176b` | `2026-11-27T17:02:31.045Z` | `USER-SYSTEM` / `System Bootstrap` / `System Architect` | `PLATFORM_INITIALIZATION` / `RESEARCH_GATEWAY` / `GENESIS` | `88ce0f8e3699f074cf71f0842a1b664ed99309456f32168eac7e96d422ce57fa` | NULL | `296c18fd5f0e34f06f38adbf893fc66cb3474d46ab6087d5094595bb52e05066` | **Failed** recognized formulas; cause inconclusive |
| 3 | `EVT-1795854560581-030b6bde` | `2026-11-28T08:29:20.581Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `clinicaltrials_gov` | `2e6e9a7c94614028f59bf1d3c008f7801900234e1022d694c3544760df3f8cad` | NULL | `58e921bfb13739c27af595b14f6845bd4bd6d45689e83c4a91239086cd9a7f95` | **Failed** recognized formulas; cause inconclusive |
| 4 | `EVT-1795854562437-9a1d71d9` | `2026-11-28T08:29:22.437Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `pubmed_ncbi` | `e5927147013a10a787897ba2d7af5687fe4a54b417bd53a8c30aaf95f127e1ec` | NULL | `88a1444e7dbf6613a83bf8b8e7c1e5c861bb2c909da8cfd8d660492d11d684ad` | **Failed** recognized formulas; cause inconclusive |
| 5 | `EVT-1795854576408-c7b57c3b` | `2026-11-28T08:29:36.408Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `tcia_imaging` | `ac3022fe4a94fc40e38205a0f9e1354c3fc075e1ac914406d4d95d79a6cd1f29` | NULL | `f2d25fe0c529e772f1553d449a7cc1bbc10838b4fac8261c87336e0abd55f492` | **Failed** recognized formulas; cause inconclusive |
| 6 | `EVT-1795854910481-cb280fc3` | `2026-11-28T08:35:10.481Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `tcia_imaging` | `865f328b4898f2bb65b46aab6d200e8f751b7edca52edd609eaffa7f6c7a4a74` | NULL | `865f328b4898f2bb65b46aab6d200e8f751b7edca52edd609eaffa7f6c7a4a74` | **Verified** under documented legacy-compatible formula |
| 7 | `EVT-1795854911018-48675008` | `2026-11-28T08:35:11.018Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `clinicaltrials_gov` | `d1b42c2f2962dadf75c8e4783084c8b16056eca741df2d224506f339a1014838` | NULL | `d1b42c2f2962dadf75c8e4783084c8b16056eca741df2d224506f339a1014838` | **Verified** under documented legacy-compatible formula |
| 8 | `EVT-1795854912070-9f856c87` | `2026-11-28T08:35:12.070Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `pubmed_ncbi` | `0feadbc32fc21f985fc165fe74cdd681c7be557a4cfcf6b1faa1bbd82c2316c6` | NULL | `0feadbc32fc21f985fc165fe74cdd681c7be557a4cfcf6b1faa1bbd82c2316c6` | **Verified** under documented legacy-compatible formula |
| 9 | `EVT-1795854912115-fa0e2218` | `2026-11-28T08:35:12.115Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `EXECUTE_DATA_QUALITY_AUDIT` / `QUALITY_RULES` / `ENGINE_V2` | `72eebaf3fc52a2c404297a2a866011178791447e038e0e33af854abfe1f33470` | NULL | `72eebaf3fc52a2c404297a2a866011178791447e038e0e33af854abfe1f33470` | **Verified** under documented legacy-compatible formula |
| 10 | `EVT-1795855018752-95f853bb` | `2026-11-28T08:36:58.752Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `RESOLVE_AI_QUALITY_FINDING` / `DATA_QUALITY_FINDING` / `DQ-NCT06807606-NO-SEC-OUTCOMES` | `49c5e0d57930e1c6c92afc93920d822df752a39b6c7d10559e93774e990df80b` | NULL | `49c5e0d57930e1c6c92afc93920d822df752a39b6c7d10559e93774e990df80b` | **Verified** under documented legacy-compatible formula |
| 11 | `EVT-1795855261763-9405c085` | `2026-11-28T08:41:01.763Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `EXECUTE_DATA_QUALITY_AUDIT` / `QUALITY_RULES` / `ENGINE_V2` | `df8c1e20ec14f13824f576d02c723d0902dee49db90f2efd32f45155e45b64c2` | NULL | `df8c1e20ec14f13824f576d02c723d0902dee49db90f2efd32f45155e45b64c2` | **Verified** under documented legacy-compatible formula |
| 12 | `EVT-1796018143833-bd120ea3` | `2026-11-30T05:55:43.833Z` | `USER-SYSTEM` / `CLINIQ API` / `System` | `SYNCHRONIZE_DATA_SOURCE` / `DATA_SOURCE` / `clinicaltrials_gov` | `de76a7f560c98ef666665e0ba31c253535b9cb91346e29084e6838aa4208b98f` | NULL | `de76a7f560c98ef666665e0ba31c253535b9cb91346e29084e6838aa4208b98f` | **Verified** under documented legacy-compatible formula |

“Verified” means the stored hash equals the listed formula for the values in this forensic copy. It does not authenticate the actor, establish event provenance, or prove that clinical records are accurate or complete. Events 1–5 failed every recognized formula tested; absent historical implementation evidence, their cause remains inconclusive rather than proof of tampering.

## Candidate explanation assessment

### Historical hash format and previous-hash conventions

The seven events numbered 6–12 match `H_legacy`. None of the 12 matches `H_root`. None matches a prefix using the preceding row's stored hash, and none has a non-NULL stored `previous_hash` that could establish a persisted link. The five failed events do not match `H_legacy`, `H_root`, or the current chained formula using the preceding stored hash.

The current verifier's compatibility rules are the only formula set supported by the current source and reports. The available workspace has no Git history or prior source snapshot that establishes which writer version created these rows. The event ordering shows five failures followed by seven legacy-compatible hashes, but this temporal grouping alone does not identify a code version or explain the transition.

### JSON serialization and field ordering

All 12 `details_json` fields parse as JSON and re-stringify identically to their stored text. This rules out whitespace/compactness changes introduced by a basic parse/stringify cycle for these particular rows. A recursively key-sorted JSON diagnostic matched three events that already match the legacy formula and no additional events among the five failures. No evidence supports treating sorted-key JSON as a historical format.

The preserved `audit-candidates.cjs` diagnostic examined selected subsets of fields, five separators, and array/object encodings; the prior forensic report records no alternative matches. This was a bounded exploratory check, not an exhaustive search of all field permutations. No historical source supports inventing or accepting another field order or encoding solely to force a match.

### NULL versus empty string

The event actor/action/entity columns are defined `NOT NULL`; none of the 12 `details_json` values is NULL or empty. The verifier's `{}` fallback and ordinary string handling therefore do not account for these five failures. The nullable `previous_hash` column is NULL for every row, but testing the documented empty-prefix and prior-hash-prefix conventions does not make the failed rows match.

## Why `previous_hash` is NULL; chain status

The initial `audit_trail` table definition in `server/db.mjs` has no `previous_hash` column. Initialization later checks for that column and adds it with `ALTER TABLE audit_trail ADD COLUMN previous_hash TEXT`. This is a nullable additive change; the code shown does not backfill old rows or record this column addition under a dedicated migration ID. Existing rows would therefore read as NULL after the column is added.

The current writer explicitly inserts `previous_hash`, so a sequence written by that implementation would normally contain the prior stored hash after its first event. The fact that all 12 rows are NULL—including events after the three recorded schema migration timestamps—does not establish why those rows lack links. Plausible explanations include that the rows predate the writer version that populated the column or were written by another historical implementation. The available schema/migration history is insufficient to determine which explanation applies; no evidence here establishes a later edit to the column.

There is **no verifiable continuous audit hash chain** in this copy. The NULL `previous_hash` values provide no links between events. Seven individually matching legacy hashes are not a persisted chain, and the five failed hashes remain unresolved.

## Findings and limitations

**Confirmed**

- The forensic copy matched its recorded SHA-256 and passed SQLite integrity before audit inspection.
- All 12 audit events and their requested identifying/hash fields are recorded above.
- Events 6–12 match the documented legacy-compatible formula; events 1–5 do not match the recognized legacy, root-prefixed, or chained formulas.
- Every `previous_hash` is NULL.
- The stored JSON is valid and unchanged by parse/stringify; none of the relevant fields is NULL/empty in a way that explains the five failures.
- The schema change that adds `previous_hash` is nullable and has no backfill in the inspected code.

**Plausible but unproven**

- A historical writer or canonicalization change could explain the event grouping and the five different digests.
- The nullable column addition could explain why rows that existed before that change have NULL values.
- Different historical code may have continued to omit `previous_hash` for later events.

**Unknown**

- Which exact application version or function wrote events 1–5.
- Whether another historical formula or field serialization was used.
- Whether these hashes were already inconsistent when written or whether event fields/hashes changed later.
- Why later events 6–12 also have NULL `previous_hash`.
- Whether any underlying clinical or operational record changed.

SHA-256 agreement is an unkeyed consistency check, not a signature or external timestamp. A matching digest does not prove clinical-record integrity, provenance, completeness, or correctness. A mismatch alone does not prove malicious tampering.

## Recommended next actions

1. Preserve the forensic copy and this report unchanged; retain its fingerprint and custody/access records.
2. If available, obtain read-only historical source snapshots or package artifacts from an authorized source-control/archive owner. Do not infer a formula without source evidence.
3. If an independently dated backup is located, verify it on a separate copy and compare event fields/formulas without modifying either source.
4. Ask the audit/data owner to assess the five inconclusive events against external operational records and trusted logs; record conclusions separately from hash verification.
5. Do not regenerate hashes, populate `previous_hash`, or reconcile audit entries without explicit approval and an evidence-preserving change plan.

No live database operation, backup restore, audit repair, hash regeneration, migration, or reconciliation was performed. Stop here pending approval for any subsequent action.
