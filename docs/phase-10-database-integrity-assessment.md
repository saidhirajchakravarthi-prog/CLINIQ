# CLINIQ Phase 10 — Database Relationship Integrity Assessment

**Assessment date:** 2026-12-08  
**Scope:** Read-only source review of the schema, migration implementation, API relationship checks, and isolated test sources. No database was opened, queried, or changed, and no tests or migrations were run.

## 1. Executive summary

The current schema has a limited set of declared foreign keys. They protect several user/account relationships, document versions, and direct participant/form parent references, but they do not establish a canonical study entity or enforce most study ownership relationships. Many study IDs are plain `TEXT` values. Consequently, the database cannot itself prove that a study exists, that a participant/event/visit belongs to that study, or that a user’s study grant refers to a real study.

The clearest source-confirmed integrity weaknesses are:

1. **Study identity is not modeled as a first-class relational table.** ClinicalTrials.gov (`clinical_trials.nct_id`) and CTRI (`ctri_trials.ctri_id`) are separate source tables. Operational study references (`study_id`) have no FK to either, and API access checks establish permission, not existence.
2. **Participant study changes can desynchronize dependent records.** The participant POST route is an upsert that changes `study_id`; it does not check or migrate existing visits, adverse events, or EDC submissions. Visits and adverse events duplicate `study_id` without a database constraint that it matches the participant.
3. **EDC submission integrity is incomplete at the database layer.** A submission has an FK to its form, but not to its participant; the API compares study IDs when creating submissions, while the schema cannot enforce that invariant.
4. **Some optional study associations are not validated consistently.** Site, document, and regulatory-submission creation check access only when `studyId` is truthy. A missing or null study ID is accepted by these routes for any principal with `write`; whether this is intended for organization-level records needs a product policy decision.
5. **Imaging series can reference a missing collection.** `imaging_series.collection_id` is nullable and has no FK. An API test deliberately inserts and exposes a series whose collection is absent.
6. **FHIR Observation-to-lab mapping has a source-level defect.** The second loop in the importer uses `resourceKey`, but that variable is declared only inside the preceding loop’s body. An eligible Observation therefore reaches an unbound identifier rather than a stable FHIR resource ID.
7. **Migration application is not a versioned, transactional, rollback-capable framework.** DDL and inline migration blocks run during `initDatabase()`. Existing migration blocks are not wrapped in a transaction and have no down-migrations.

These are source-level findings, not a finding that any particular production row is orphaned or incorrect. Actual orphan counts, duplicate keys, existing schema drift, and the practical impact of adding constraints **cannot be determined without inspecting a database**, which was explicitly out of scope.

### Evidence labels used below

- **Confirmed source finding:** directly visible in schema, migration, API, or test source.
- **Potential data risk:** a row-level condition the schema permits; whether it exists is unverified.
- **Policy decision:** a modeling rule that must be agreed before adding constraints.

### Source anchors

- Schema and inline migrations: [`server/db.mjs`](../server/db.mjs#L40)
- Study authorization helpers: [`server/services/auth.mjs`](../server/services/auth.mjs#L385)
- Participant, visit, AE, EDC, site, document, and regulatory routes: [`server/api.mjs`](../server/api.mjs#L680)
- FHIR resource mapping: [`server/connectors/fhir.mjs`](../server/connectors/fhir.mjs#L109)
- TCIA collection/series persistence: [`server/connectors/tcia.mjs`](../server/connectors/tcia.mjs#L90)
- External trial, CTRI, and publication connectors: [`server/connectors/clinicaltrials.mjs`](../server/connectors/clinicaltrials.mjs#L1), [`server/connectors/ctri.mjs`](../server/connectors/ctri.mjs#L1), [`server/connectors/pubmed.mjs`](../server/connectors/pubmed.mjs#L1)
- Audit event storage and verification: [`server/services/audit.mjs`](../server/services/audit.mjs#L1)
- Read-only migration comparison: [`server/services/migration.mjs`](../server/services/migration.mjs#L1), [`server/migration-preflight-cli.mjs`](../server/migration-preflight-cli.mjs#L1)
- Isolated runner and tests: [`server/test/run-tests.mjs`](../server/test/run-tests.mjs#L1), [`server/test/migration.test.mjs`](../server/test/migration.test.mjs#L1), [`server/test/api.test.mjs`](../server/test/api.test.mjs#L1)

## 2. Existing table and relationship inventory

All declared FK columns reviewed are declared as `TEXT`, matching their referenced `TEXT` key columns. SQLite type affinity is not strict type enforcement; compatible declarations do not validate business meaning or study ownership. `PRAGMA foreign_keys` is enabled on the application database connection in `server/db.mjs`, but it only enforces constraints that are actually declared.

| Relationship | Source-level schema and FK | NULL / delete / uniqueness | API enforcement and integrity assessment |
|---|---|---|---|
| **1. Studies → participants** | `authorized_participants.study_id TEXT NOT NULL`; **no study FK**. Candidate external study keys are separately stored in `clinical_trials.nct_id` and `ctri_trials.ctri_id`; there is no canonical `studies` table. | Participant study association is required. `participant_id` is the PK; no composite unique key with `study_id`. No parent delete behavior exists because there is no study parent. | Participant POST requires `studyId` and checks `canAccessStudy`, but that helper checks access grants/global access, not whether the study exists. A permitted but nonexistent ID can be stored. A participant is globally keyed by `participant_id`, which may not represent a subject enrolled in more than one study; confirm identifier semantics before changing this. |
| **2. Studies → investigators/users** | No investigator-to-study domain table. `user_study_access` has an FK from `user_id` to `users`; `study_id` and `granted_by` are plain text. `research_sites.principal_investigator` is plain text, not a user FK. | `(user_id, study_id)` is the PK, so duplicate grants for the same exact strings are blocked. No study FK or investigator uniqueness rule. User deletion cascades user study grants. | Admin study-grant API validates string shape/uniqueness and user existence, but not study existence. Access grants are authorization metadata rather than proof of a study-investigator relationship. Principal-investigator spelling/name can drift from `users`. |
| **3. Studies → sites** | `research_sites.study_id TEXT` is nullable and has **no study FK**. `organization_id` does reference `organizations(organization_id)` with `ON DELETE SET NULL`. | Nullable association may be intentional for shared or organization-level sites. `site_id` is PK; no study/site-code uniqueness rule. Organization deletion preserves the site but clears its organization. | Create checks study access only for truthy `studyId`; it accepts absent/null study IDs. PATCH uses the association authorization helper, but neither path confirms an actual study row. A site may therefore be unscoped or refer to an unknown study. |
| **4. Studies → documents** | `clinical_documents.study_id TEXT` is nullable and has **no study FK**. | Null may be intentional for global SOPs or other non-study documents. `document_id` is PK; no document number or study-scoped identifier uniqueness rule. | Create conditionally checks access only when `studyId` is truthy; an absent/null ID is accepted. Version creation and site-style mutation checks treat a null association as admin-only, but create-time policy differs. No route verifies study existence. |
| **5. Documents → document versions** | `document_versions.document_id TEXT NOT NULL` references `clinical_documents.document_id` with `ON DELETE CASCADE`. Composite PK `(document_id, version)` prevents duplicate version numbers per document. | Parent ID and version are required. Cascading delete removes all versions with the document. No FK links `clinical_documents.current_version` to a matching version row; no check requires positive/contiguous version numbers. | Version API increments `current_version` and inserts the version in a savepoint. Document creation sets `current_version = 1`, but inserts version 1 only when a valid `contentHash` is supplied. A document can therefore claim version 1 without a corresponding version row. |
| **6. Participants → adverse events** | `authorized_adverse_events.participant_id TEXT NOT NULL` references `authorized_participants(participant_id)` with `ON DELETE CASCADE`; `study_id TEXT NOT NULL` has no FK/composite relationship to that participant. | Both IDs are required, but the schema permits them to disagree. `ae_id` is PK; no study-scoped event key. Deleting a participant cascades and deletes adverse-event rows. | The API checks that the supplied event `studyId` equals the participant’s `study_id` before create. Direct SQL/import paths and existing data are not protected from mismatch. Participant study reassignment can make previously valid events disagree afterward. |
| **7. Participants → consent** | Consent is represented only by nullable `authorized_participants.consent_version` and `consent_date`; there is no consent table, document FK, signer, status, withdrawal, or event history relationship. | Nullable metadata is appropriate for participants who have not yet consented or where consent is held externally. There are no paired-field checks or uniqueness rules. | Participant upsert accepts these fields as simple values. No API validation requires a version/date pair or links the values to an approved consent artifact. Whether that is adequate for the system’s intended regulated workflow requires clinical/compliance policy review. |
| **8. Studies → regulatory submissions** | `regulatory_submissions.study_id TEXT` is nullable and has **no study FK**. | Nullable may represent submissions not yet assigned to a study; `submission_id` is PK. No uniqueness for authority/reference number or study/type/version is defined. | Create checks access only when `studyId` is truthy, then stores null or the supplied string. It does not confirm the study exists. Orphan or unscoped regulatory records are structurally possible. |
| **9. Participants → visits** | `authorized_visits.participant_id TEXT NOT NULL` references the participant PK with `ON DELETE CASCADE`; required `study_id TEXT` has no composite FK to the participant. | Study is required but may disagree with the parent. `visit_id` is PK; no `(participant_id, visit_number)` uniqueness rule. Participant deletion cascades visits. | POST compares the supplied study ID to the participant’s study ID. The invariant is API-only and can be broken by participant reassignment or non-API writes. Whether visit number is unique per participant is a workflow decision. |
| **10. Participants → laboratory observations** | `authorized_labs.participant_id TEXT NOT NULL` references participant PK with `ON DELETE CASCADE`. Labs have no study column; study is derived by joining the participant. | No independent study association is required. `lab_id` is PK; repeated measurements are likely valid, so no additional uniqueness should be assumed without a source-observation identifier. Participant deletion cascades observations. | POST checks that the participant is accessible. GET joins observations to participants and scopes using the participant’s study. This is a sounder single-source-of-study pattern than duplicating `study_id`, but is still subject to the participant-transfer issue. FHIR lab mapping also has the `resourceKey` defect described above. |
| **11. Participants → EDC submissions** | `edc_submissions.participant_id TEXT NOT NULL` has **no FK** to `authorized_participants`. | Required at the column level, but orphan participant IDs can be stored by direct writes. `submission_id` is PK; repeated submissions may be valid. | Submission POST looks up both records and checks their study IDs match. GET inner-joins the participant, so an orphan submission disappears from that result rather than being reported. The database does not enforce the relationship. |
| **12. EDC forms → EDC submissions** | `edc_submissions.form_id TEXT NOT NULL` references `edc_forms.form_id` with `ON DELETE CASCADE`. `edc_forms.study_id` has no study FK. | Form is required; submission key is PK. Deleting a form cascades its submissions. No form-version uniqueness or submission/form version snapshot is modeled. | Create checks the form/participant study IDs match and checks access to the form’s study. This prevents a cross-study submission through this route, but not through direct writes or later form/participant study changes. Form deletion can remove submitted clinical data through cascade. |
| **13. Studies → imaging records** | Neither `imaging_collections` nor `imaging_series` has a CLINIQ clinical `study_id`. `imaging_series.study_uid` is a TCIA/DICOM source-study identifier, not a FK to ClinicalTrials.gov/CTRI. | No study relationship or study-side uniqueness rule exists. Imaging source keys (`collection_id`, `series_uid`) are separate identifiers. | Imaging routes are public catalogue reads and expose TCIA data. There is no API or schema mapping that identifies a clinical trial as the owner/parent of an imaging collection or series. Do not treat DICOM `study_uid` as a clinical trial relationship. |
| **14. External source records → source registry/internal mappings** | `data_sources.id` is a PK, but clinical trial, CTRI, publication, imaging, FHIR, and sync-history records do not FK to it. `sync_history.source_id` and `fhir_resources.source_system` are plain text. `imaging_series.collection_id` is nullable and has no FK to `imaging_collections`. There is no general source-identifier crosswalk table. | External source keys are independent PKs; there is no uniqueness rule for canonical identity across sources. A collection ID may be null or refer to no collection. | Connectors record source IDs/URLs in table fields and sync history, but those strings do not guarantee provenance or a persistent source-to-internal identity mapping. The API explicitly reports series-only collection IDs; an API test inserts such an orphan fixture, confirming this state is supported rather than rejected. FHIR mapping has the unbound `resourceKey` issue. |
| **15. Audit events → actors/resources** | `audit_trail.actor_id`, `entity_type`, and `entity_id` are scalar values with no FKs. `entity_id` is required in the base schema. Audit update/delete triggers reject changes. | Actor and resource references cannot be null in the base table for `entity_id` and `actor_id`, but there is no referential uniqueness or integrity. FKs would be unsuitable for polymorphic entity references without redesign. | `logAuditEvent` captures IDs and labels and chains hashes, but does not check that the actor/resource exists. Actors include system/automation/configured-token identities as well as users. The absence of actor/resource FKs may be intentional to preserve history after deletion; missing/inconsistent references cannot be identified without data inspection. Hash validity is separate from referential integrity. |

### Other declared parent relationships

The schema also declares organization/user/role relations: `users.organization_id → organizations` (`SET NULL`); role-permission and user-role junctions (`CASCADE`); auth sessions and password-reset tokens to users (`CASCADE`); and organization settings to organizations (`CASCADE`). These declared key types match. The organization and user cascades should be reviewed against retention requirements, although they are outside the 15 clinical relationships above.

## 3. Missing constraints and likely orphan/cross-study risks

### Confirmed source findings

- There is no canonical study table to reference from participant, site, document, form, regulatory, or access-grant records.
- `authorized_visits` and `authorized_adverse_events` duplicate a participant’s `study_id` without a composite FK or trigger enforcing equality.
- `edc_submissions` lacks a participant FK and a database-level same-study invariant between its form and participant.
- `research_sites.study_id`, `clinical_documents.study_id`, `regulatory_submissions.study_id`, and `edc_forms.study_id` are plain text; some are nullable.
- `imaging_series.collection_id` has no collection FK. The existing API fixture explicitly demonstrates this dangling state.
- `participant_id` is the sole participant PK. The model cannot represent multiple study enrollments for one underlying person unless each study uses a distinct participant identifier.
- Participant upsert updates `study_id` on conflict. It checks access to the old and requested studies, but does not block a transfer or reconcile child records. An actor allowed both studies (including an administrator) can therefore change the parent study while visits/adverse events retain their prior study ID and existing EDC associations remain untouched.
- For principals with limited study grants, the FHIR API checks imported patient/study associations against that scope; principals with global clinical access bypass this scope precheck. Neither path verifies the referenced study against a canonical internal study record. In the Observation-to-lab mapping loop, `resourceKey` is out of lexical scope; this is a confirmed code defect, not a database observation.
- `schema_migrations` migration identifiers are plain strings; the schema has no explicit sequence/version column or dependency model.

### Potential data risks — not verified against actual records

- Participants, grants, visits, AEs, forms, sites, documents, and regulatory records may contain study IDs that do not correspond to any known source record.
- Existing visits or AEs may name a different study from their participant. EDC submissions may reference missing participants or participants from a different study than their form.
- Imaging series may reference a collection that is missing, as the schema and tests permit.
- Documents may have `current_version` with no matching `document_versions` row; version numbers may be noncontiguous or otherwise inconsistent.
- FHIR resource rows may not map one-to-one to internal participant/lab rows; the current schema does not record explicit source-resource FK links for these mappings.
- Audit event actor/resource identifiers may be stale or inconsistent; hash-chain validity would not establish entity existence.
- Duplicate business identifiers (for example site codes, regulatory references, repeated consent metadata, or study-scoped versions) may exist. Whether each should be unique depends on domain rules and cannot be inferred solely from the current schema.

### API validation gaps and strengths

- `canAccessStudy` in `server/services/auth.mjs` checks a principal’s granted IDs/global access; it does not query for a study record. Treating its success as study existence is unsafe.
- Participant, visit, AE, and EDC submission create APIs do compare study ownership at write time. That is valuable, but the duplicated values and later participant study reassignment mean it is not a durable invariant.
- Site, document, and regulatory-submission creation check access only if `body.studyId` is truthy. Missing/null study IDs bypass that check and are stored as null. This may be intentional for non-study assets, but should be decided explicitly and made consistent with read/update authorization policy.
- Site/document/form/regulatory create APIs accept accessible but nonexistent study identifiers because no canonical study lookup is made.
- EDC submission GET inner-joins participant and form and filters to equal study IDs. This hides orphan/mismatched rows from that endpoint; it does not detect or repair them.
- Participant upsert has no explicit study-transfer workflow or dependent-record precondition.
- FHIR structural validation does not replace referential resolution. The API’s authorization check for an import is distinct from verifying a canonical study and persistent source mapping.

## 4. Migration architecture and safety assessment

### Registration and ordering

`server/db.mjs` defines the schema inline through `CREATE TABLE IF NOT EXISTS` statements in `initDatabase()`. It creates `schema_migrations(migration_id, applied_at)` and then runs inline conditional blocks identified by string IDs. The source contains these IDs:

- `tcia-source-provenance-v1`
- `clinical-trial-source-url-v1`
- `truthful-source-capabilities-v1`

Their order is their textual execution order inside `initDatabase()`. There is no separate migration directory, exported ordered registry, version comparator, dependency graph, or migration runner that applies discrete migration modules. Some compatibility changes (`ALTER TABLE ... ADD COLUMN`) are performed by checking `PRAGMA table_info` and are **not recorded as migration IDs**.

### Transaction and rollback behavior

The migration blocks in `initDatabase()` do not start an explicit transaction spanning each migration’s data changes and `schema_migrations` insert. An interruption can therefore leave some updates applied without the corresponding marker. The base schema initialization is also not wrapped in one explicit transaction. There are no down-migration or rollback functions.

Application workflows and connectors do use explicit transactions/savepoints for some data writes; that does not make schema migration execution transactional. `server/services/migration.mjs` is a read-only preflight/comparison utility, not an apply/rollback runner.

### Foreign-key enforcement and upgrade compatibility

The application enables `PRAGMA foreign_keys = ON` on the database connection before schema initialization. Declared FKs should therefore be enforced for writes on that connection. This does not imply a historical `foreign_key_check` has been run, and it does not cover undeclared relationships.

Adding an FK to an existing SQLite table commonly requires a table rebuild. A new constraint can fail if existing rows violate it; a new unique index can fail if duplicates exist. Neither condition can be evaluated from source. Before any schema migration, an approved copy must be scanned for:

- FK violations and anti-join orphans;
- unknown study identifiers and ambiguous cross-source study mappings;
- child/parent study mismatches;
- duplicate keys under each proposed uniqueness rule;
- document current-version/version-row mismatches;
- unscoped values whose nullability is intended versus accidental.

Existing records should not be auto-deleted or silently assigned to a guessed study. Require a reviewed mapping/quarantine plan, preserve original identifiers and row counts, record every approved remediation, and verify audit continuity. Prefer `RESTRICT`/soft-delete semantics for clinical records where retention requirements apply; current participant/document/form cascades can erase associated history if those parents are hard-deleted.

### Can constraints be added without destructive changes?

Potentially, through a staged copy-and-rebuild migration, but not safely by assumption. A non-destructive approach must preserve every original row, IDs, version numbers, source payloads, and audit entries; explicitly report unmatched rows; and avoid publishing a destination until integrity checks, FK checks, counts, migration IDs, and audit validation pass. For ambiguous legacy rows, quarantine or a signed-off mapping is safer than fabricated FK targets.

## 5. Recommended migration sequence

This sequence is a recommendation only; no migration is created or executed in this assessment.

1. **Approve domain rules first.** Define what constitutes a CLINIQ study, whether external registry studies and FHIR `ResearchStudy` references can be unified, whether sites/documents/regulatory submissions may be unscoped, participant identifier scope, participant transfers, retention, and deletion policy.
2. **Establish canonical study identity and source identifiers.** Add a canonical study record plus a source-identifier mapping keyed by source system and external ID. Preserve NCT, CTRI, FHIR, and other original IDs exactly; avoid treating display titles or TCIA DICOM `study_uid` as interchangeable with clinical study identity.
3. **Inventory legacy data on an authorized isolated copy.** Run integrity/FK checks and reviewed orphan, mismatch, duplicate, and version-pointer queries. Produce a row-level reconciliation plan; do not make silent repairs.
4. **Add nullable study FKs where null is valid.** For sites, documents, or regulatory submissions whose null association is approved, constrain non-null values without forcing `NOT NULL`. Add study FKs to forms and access grants once canonical mappings are approved. Prefer restricted study deletion.
5. **Stabilize participant identity and ownership.** Decide whether `participant_id` is a globally unique subject key or a study-local enrollment key. Add the corresponding unique parent key(s); prevent a study change that would invalidate visits/AEs/EDC data, or implement an explicit transfer/reconciliation workflow.
6. **Constrain child clinical relationships.** Use composite unique keys and composite FKs for visit/AEs’ `(participant_id, study_id)` where duplicated study columns remain. Add an EDC participant FK and a database-enforceable form/participant study match, using a shared `study_id` in the submission or an equivalent normalized enrollment key.
7. **Harden document version state.** Require version 1 at creation or model draft-without-version explicitly; keep `current_version` synchronized with an existing version. Add checks for positive version numbers and appropriate content metadata, without assuming content hashes must be globally unique.
8. **Add source and imaging provenance constraints.** Add collection FK if missing collections are not a supported state; otherwise represent unresolved collections explicitly. Add durable source-resource mappings for FHIR and other imports. Keep historical sync records when source definitions are retired.
9. **Preserve audit semantics.** Keep polymorphic entity references as immutable event snapshots or introduce a typed reference model; do not add a naïve FK that would prevent retention or invalidate events after resource deletion. Represent system actors explicitly if actor validation is required.
10. **Ship each step as a registered, transactional migration with recovery.** Use an ordered registry, explicit transaction boundaries where SQLite permits, a documented forward-recovery strategy, and no destructive down migration for clinical records. Build and verify a destination copy before an approved cutover.

## 6. Required regression tests for future changes

Add focused tests to the existing isolated API/database suites. Use temporary fixtures only; do not rely on production data.

1. A valid study key can be referenced; an unknown study key is rejected at the agreed API boundary.
2. User-study grants cannot be assigned to unknown studies after canonical study validation is introduced.
3. Nullable site/document/regulatory associations follow the approved policy for each role; missing/null and nonexistent non-null IDs are tested separately.
4. Visit and AE writes reject participant/study mismatches; direct SQL writes violating the future composite FK fail.
5. Participant study reassignment is rejected when dependent records exist, or the approved transfer flow atomically preserves/reconciles all dependents.
6. EDC submission rejects a missing participant, missing form, and cross-study participant/form pair through both API and FK enforcement.
7. Document creation/versioning maintains a real version row for the current version; duplicate, nonpositive, or invalid version state is rejected as specified.
8. Collection deletion/insertion behavior and series-to-collection FK behavior match the approved retention policy; unresolved series are tested without silently hiding them.
9. FHIR Patient/ResearchSubject/Observation import creates stable source mappings, maps an Observation to the intended participant, handles repeat imports idempotently, and rolls back atomically on invalid references. Include an Observation mapping regression for the current out-of-scope `resourceKey`.
10. Audit tests verify actor/resource snapshot behavior after user/resource deletion and separately verify hash-chain integrity.
11. Migration tests use an isolated source/destination pair containing valid rows, known orphans, duplicates, and mismatches; confirm explicit reconciliation output, transactional failure behavior, preservation of all rows, and refusal to publish an invalid destination.

Existing test sources demonstrate a runner-owned isolated test database and temporary fixtures. `server/test/api.test.mjs` includes an orphan imaging-series fixture; `server/test/database-provider.test.mjs` checks FK enforcement on a synthetic parent/child; `server/test/migration.test.mjs` checks migration preflight comparisons on temporary synthetic databases. These are useful patterns, but they do not provide full clinical relationship coverage. No tests were run for this assessment.

## 7. Data-preservation risks

- A table rebuild can drop or alter rows if the copy query omits a column, changes key normalization, or mishandles nulls. Compare every table’s row count and key set before publication.
- Adding `NOT NULL`, uniqueness, or FK constraints without a prior data profile can reject startup/migration or force unsafe blanket updates.
- Existing `ON DELETE CASCADE` relationships can remove visits, labs, AEs, document versions, EDC submissions, access grants, and auth records. Clinical retention and audit obligations may require restricted deletion, soft deletion, or archival instead.
- Study-ID normalization can accidentally merge unrelated sources or change access semantics. Retain the original value alongside any canonical mapping.
- Reassigning participants to “repair” a mismatch can create incorrect clinical ownership. Do not infer the correct study from a title, site, or adjacent record without approved evidence.
- Audit entity/actor FKs added naïvely can conflict with immutable historical records and system actors. Preserve event snapshots and hashes.
- The current migration pattern lacks atomicity and rollback, increasing risk of partially applied schema/data changes if interrupted.

## 8. Prioritized remediation roadmap

| Priority | Work | Rationale / exit criterion |
|---|---|---|
| **P0 — before integrity migration** | Approve study identity, participant identity/transfer, optional association, retention, and deletion semantics. Fix/test the FHIR `resourceKey` mapping defect separately. | Prevents incorrect canonical mappings and clinical ownership changes; guarantees FHIR Observation mapping uses a stable source ID. |
| **P1 — foundational** | Design canonical study/source-identifier model and an ordered, transactional migration registry with safe staged-copy validation. | Makes study references resolvable and migration failures recoverable. |
| **P1 — clinical ownership** | Add database-enforced participant/study matching for visits and AEs; add participant FK and same-study enforcement for EDC submissions; block unsafe participant study reassignment. | Addresses direct cross-study/orphan pathways beyond route-only checks. |
| **P2 — operational relationships** | Add approved study FKs to sites, documents, forms, regulatory submissions, and user-study grants while retaining valid null semantics. | Prevents dangling references without imposing an unapproved `NOT NULL` rule. |
| **P2 — versions and source mapping** | Enforce document current-version consistency and persist explicit external-resource mappings; decide and enforce collection-series policy. | Prevents ambiguous versions and source rows that cannot be reconciled. |
| **P3 — provenance and audit governance** | Define audit actor/resource snapshot semantics, source retirement behavior, and reviewed uniqueness constraints. | Strengthens traceability without breaking immutable history. |
| **P3 — operational controls** | Add reconciliation reports, migration failure drills, staged-copy verification, and documented approval/rollback ownership. | Makes data-preserving changes repeatable and auditable. |

## 9. Limitations and verification status

### Confirmed from source

- The schema’s declared FKs, nullability, primary keys, cascades, and indexes described above.
- The inline migration IDs and the absence of an explicit migration transaction/rollback registry.
- The API validations and the FHIR `resourceKey` lexical-scope defect.
- The test runner’s source-level use of a unique temporary directory and synthetic fixtures.

### Not verified in this assessment

- Whether any live or forensic database contains FK violations, orphans, mismatched study IDs, duplicate business keys, missing document versions, or invalid audit references.
- Whether a production schema has drifted from the current source definitions.
- Whether any nullable study association is intentionally populated in current operational data.
- Whether existing records can be mapped to a canonical study without clinical/operational review.
- Runtime behavior of the FHIR mapping defect, because tests were not run.

No database-specific integrity conclusion should be inferred from this report. Actual data verification requires a separately authorized, isolated-copy review; it must not use the protected live database or forensic copy.
