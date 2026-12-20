# CLINIQ Final Project Report

## Executive summary

CLINIQ is a clinical research intelligence workspace that keeps public research metadata separate from protected, study-scoped participant operations. It provides traceability across registry records, consent, visits, laboratories, safety events, formulations, batches and participant dose administration.

## Problem statement

Clinical research and Ayurveda trial teams need controlled access to participant operations while preserving the provenance of public evidence and manufactured interventions. Disconnected workflows make cross-system verification slow and increase the risk of unauthorized access or undocumented corrections.

## Proposed solution

The platform provides:

- Authenticated role and study-scoped access.
- Protected participant, visit, laboratory and safety workflows.
- Consent enforcement before clinical operations.
- Immutable amendment and audit history.
- Batch and formulation traceability.
- Public research source metadata and integration status.

## Backend modules

- HTTP API and route validation.
- Database provider and migration initialization.
- Authentication, sessions, password lifecycle and CSRF.
- Consent lifecycle and FHIR authorization services.
- Audit, sync history and deterministic quality checks.
- ClinicalTrials.gov, PubMed, TCIA and CTRI connectors.

## Frontend modules

- Landing, login and protected application shell.
- Dashboard and research source inventory.
- Clinical trials, publications and imaging.
- Participant dossier and consent workspace.
- Participant journey, visit and laboratory workflows.
- Safety and protocol deviation workspaces.
- Ayurveda formulation and batch traceability.
- Audit and data-source status.

## Security architecture

- Opaque database-backed sessions with HttpOnly cookies.
- CSRF tokens bound to authenticated sessions.
- Exact production trusted origins.
- Role permissions plus explicit study grants.
- Consent requirements for participant operations.
- Hash-linked audit entries and immutable event tables.
- Private staging database/key generation for demonstrations.

## Clinical workflow

1. Administrator provisions an account.
2. The account receives role and study scope.
3. Participant enrollment is imported.
4. Consent record is linked to an approved study document version.
5. Visits and laboratories require active consent.
6. Deviations and adverse events are recorded and followed up.
7. Corrections require reasons and become amendment history.

## Ayurveda traceability workflow

1. Create a formulation.
2. Add formulation ingredients.
3. Register a manufacturing batch/lot.
4. Record supplier/source/certificate provenance.
5. Record batch quality events.
6. Link the batch and visit to participant dose administration.
7. Review expiry alerts and audit trace.

## Testing evidence

- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm test`: 36 passed, 2 platform-specific skips, 0 failed.
- `npm audit`: zero vulnerabilities.
- Disposable staging database used for demo and browser/API workflows.

## Integration limitations

- FHIR R4 is structural only.
- CDISC ODM 1.3.2 export exists; no live EDC connector.
- CTRI is structured import only.
- NDCT has no verified live connector.
- TCIA provides metadata only.
- Live ClinicalTrials.gov and PubMed source availability remains external.

## Production constraints

- No live migration or cutover occurred.
- No regulatory certification is claimed.
- Production identity, database, key and backup controls require deployment approval.
