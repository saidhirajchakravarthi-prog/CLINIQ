# CLINIQ: Clinical Research Intelligence

## Project overview

CLINIQ is a study operations and research intelligence workspace. It combines public research-source metadata with protected, study-scoped participant, consent, visit, laboratory, safety, regulatory and Ayurveda traceability workflows.

## Problem statement

Clinical research teams need source traceability, operational evidence and controlled access across public research registries and protected participant operations. Existing tools often separate registries, participant systems, safety records and manufacturing traceability.

## Proposed solution

CLINIQ provides one authenticated workspace for:

- Public study and literature metadata.
- Study-scoped participant and consent records.
- Visit and laboratory workflows.
- Protocol deviation and adverse-event follow-up.
- Ayurveda formulation, ingredient, batch and participant-exposure traceability.
- Hash-linked audit history and role/study authorization.

## System architecture

- Frontend: React, TypeScript, Vite and Tailwind CSS.
- Backend: Node.js HTTP API.
- Database: SQLite/SQLCipher-compatible provider with isolated migration and test support.
- Authentication: database-backed sessions, HttpOnly cookies, CSRF validation and study-scoped permissions.
- Integrations: connector modules for ClinicalTrials.gov, PubMed, TCIA, CTRI import and structural FHIR import.
- Security boundary: protected APIs enforce authentication, role, study scope and consent.

## Technology stack

- React 19
- TypeScript
- Vite 8
- Tailwind CSS 4
- Node.js 24
- SQLite / SQLCipher-v4-compatible provider
- OXLint
- Node test runner
- Playwright browser automation

## Main features

- Dashboard and public-source inventory.
- ClinicalTrials.gov, PubMed and TCIA browsing.
- Participant dossier and consent lifecycle.
- Visits and laboratory observations.
- Protocol deviation resolution.
- Adverse-event reporting and immutable follow-up records.
- Audit trail.
- CTRI structured import.
- CDISC ODM 1.3.2 export.
- FHIR R4 structural import.
- Research-site directory.
- Ayurveda formulation and ingredient provenance.
- Batch/lot quality events.
- Participant dose/exposure history.
- Batch expiry alerts.

## Unique Ayurveda capability

CLINIQ links a formulation to its ingredients and manufacturing batch, records supplier/source and certificate evidence, then associates each batch lot with a participant visit and dose administration. This is a traceability capability, not a clinical recommendation or safety determination.

## Workflow

```mermaid
flowchart LR
  A[Public research sources] --> B[Stored source metadata]
  C[Authenticated user] --> D[Study-scoped authorization]
  D --> E[Participant and consent]
  E --> F[Visit and laboratory record]
  F --> G[Safety / protocol event]
  E --> H[Formulation]
  H --> I[Batch and ingredient provenance]
  I --> J[Quality and expiry]
  J --> K[Participant dose administration]
  K --> L[Traceability and audit report]
```

1. Authenticate.
2. Confirm user role and study access.
3. Verify participant consent.
4. Create visits or laboratory observations.
5. Record safety or deviation events.
6. Link formulation and batch lot to participant administration.
7. Record provenance and quality evidence.
8. Review expiry alerts and audit history.

## Testing evidence

- Production build: passed.
- OXLint: passed with no warnings or errors.
- Isolated Node test suite: 36 passed, 2 platform-specific skips, 0 failed.
- Disposable SQLCipher staging workflows tested through browser and backend calls.
- Cross-study Beta user access returned HTTP 404 for Study A content.

## Integration limitations

- FHIR R4 import is structural and is not full-profile or terminology conformance validation.
- CDISC support is ODM 1.3.2 metadata/export, not a live EDC or submission connector.
- CTRI is a structured import workflow; live CAPTCHA-protected retrieval is not claimed.
- NDCT has no verified live connector.
- TCIA provides collection and series metadata, not diagnostic image rendering.
- ClinicalTrials.gov and PubMed are connector-backed source workflows, subject to source availability.

## Future scope

- Verified EDC/CDISC submission connector.
- Profile-aware FHIR validation and terminology services.
- Verified CTRI/NDCT automation if authorized APIs become available.
- Production identity-provider integration.
- External document repository and encrypted document storage.
- Formal quality-management and regulatory workflows.
- GCP/Part 11 certification only after independent validation and organizational controls.

## Presentation script

**Opening (20 seconds)**
"CLINIQ is a traceable clinical research workspace. It is designed to keep public research evidence separate from protected, study-scoped participant operations."

**Problem (25 seconds)**
"Research teams often manage registries, participants, safety events and manufacturing records in disconnected systems."

**Demo (90 seconds)**
"We will login with a clearly labelled TEST ONLY account, review the dashboard and synthetic trial record, open the participant dossier, verify consent, create a visit and lab record, record a deviation and adverse event, then link an Ayurveda formulation to a batch lot and participant dose."

**Differentiator (25 seconds)**
"The unique capability is end-to-end batch traceability: formulation, ingredient provenance, batch quality, expiry and participant exposure."

**Close (20 seconds)**
"CLINIQ demonstrates traceability and access controls now; full standards certification and external integrations remain explicitly future work."

## Likely judge questions

**Is this real clinical data?**
No. Every demo record is synthetic and labelled TEST ONLY.

**Is it GCP/21 CFR Part 11 certified?**
No. The platform has audit and access controls, but no certification claim is made.

**Is FHIR fully conformant?**
No. FHIR R4 JSON is structurally validated and authorization-gated.

**Is CDISC fully operational?**
No. ODM 1.3.2 export and stored EDC structures exist; no live EDC connector is implemented.

**Can it query CTRI or NDCT live?**
No. CTRI accepts structured imports because public search is CAPTCHA-protected. NDCT has no verified live connector.

**How is cross-study access protected?**
Study grants and server-side permissions are checked for each protected operation.
