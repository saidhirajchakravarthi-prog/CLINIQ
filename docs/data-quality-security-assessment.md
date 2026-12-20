# CLINIQ Data Quality and Security Assessment

## Data quality controls

- Required identifier, title and status validation for structured CTRI/NDCT imports.
- CDISC ODM metadata version and form schema validation.
- FHIR resource and reference structural validation.
- Numeric laboratory values and required timestamps.
- Batch recall/expiry blocking before participant administration.
- Duplicate imports use identifier conflict/skip behavior.
- Invalid rows are reported in import validation errors.

## Security controls

- Database-backed sessions.
- Password scrypt hashing.
- HttpOnly, SameSite=Strict cookies.
- CSRF tokens for unsafe session mutations.
- Exact trusted-origin validation.
- Study scope and role checks.
- Consent requirements for participant operations.
- Hash-linked audit entries.
- Immutable amendment and event records.
- Security headers for API responses.

## Remaining evidence gaps

- Production identity-provider integration.
- Independent cryptographic and key-management review.
- Independent FHIR profile and CDISC certification.
- Formal audit retention and monitoring.
- GCP and 21 CFR Part 11 certification not claimed.
