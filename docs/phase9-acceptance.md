# CLINIQ Phase 9 Acceptance

## Phase 8 implementation audit

- Accrual, retention and protocol-compliance analytics exist and are study/consent scoped.
- Formulation comparison and Ayurveda traceability analytics exist.
- Expiry and recalled-batch administration enforcement exist.
- FHIR R4 Bundle export includes Patient, ResearchSubject and linked Observation resources.
- CDISC ODM 1.3.2 metadata import/export exists with malformed-payload checks.
- CTRI structured import exists.
- NDCT structured import/search exists; no live NDCT API is claimed.

## Data accuracy

- Accrual is calculated from authorized participant records.
- Retention is calculated from completed, missed and overdue visits.
- Compliance uses completed visits and open/resolved/critical protocol deviations.
- Trial phase distribution remains public source metadata and is not inferred from participant records.
- Ayurveda quality and expiring-batch queries are linked to formulation and batch records.
- Synthetic records are isolated and clearly labelled in demo workflows.

## Security acceptance

- Unsafe mutations require session CSRF and trusted origins.
- Study-scoped participant APIs use server-side scope checks.
- Active consent is required for configured visit, laboratory and clinical operations.
- Cross-study access tests are included in the isolated suite.
- Audit events are hash-linked and immutable event tables have update/delete protection.
- API and browser responses do not expose database keys or secret values.

## Interoperability

- FHIR export requires study consent and returns linked references.
- CDISC import validates version, standard, forms, schema and study scope.
- NDCT import rejects missing registry ID, title or status.
- CTRI and NDCT preserve source/import metadata; no live registry certification is claimed.

## Reliability

- The NDCT import initially used a database transaction inside an existing test transaction. It was corrected to use a savepoint and release/rollback safely.
- Two consecutive isolated suite runs passed after the correction.
- Missing backup key input correctly failed closed.
- Main application chunk is 291.96 KB; overview chunk is 457.23 KB.

## Final verification

- `npm test`: 36 passed, 2 platform-specific POSIX skips, 0 failed.
- Two consecutive isolated suite passes: passed.
- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm audit`: 0 vulnerabilities.
