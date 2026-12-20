# CLINIQ API Documentation

The API uses JSON and database-backed authentication. Browser mutations require a session cookie, `X-CSRF-Token`, and a trusted Origin or Referer.

## Authentication

- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/csrf`
- `POST /api/auth/password/change`
- `POST /api/auth/password-reset/request`
- `POST /api/auth/password-reset/complete`
- `GET /api/me`

## Health and readiness

- `GET /api/health`
- `GET /api/health/readiness`

Readiness requires `read` permission and reports database integrity, foreign-key status and audit-chain validity.

## Research sources

- `GET /api/data-sources`
- `POST /api/data-sources/{sourceId}/sync`
- `GET /api/trials`
- `GET /api/trials/{nctId}`
- `GET /api/ctri-trials`
- `POST /api/trials/import-ctri`
- `GET /api/ndct-trials`
- `POST /api/trials/import-ndct`
- `GET /api/publications`
- `GET /api/imaging/collections`
- `GET /api/imaging/series`

## Participant and consent operations

- `GET|POST /api/participants`
- `GET|PATCH /api/participants/{participantId}`
- `GET|POST /api/participants/visits`
- `GET|PATCH|DELETE /api/participants/visits/{visitId}`
- `GET|POST /api/participants/labs`
- `GET|PATCH|DELETE /api/participants/labs/{labId}`
- `POST /api/participants/import-fhir`
- `GET /api/fhir/Patient/{participantId}`
- `GET|POST /api/consent/types`
- `GET|POST /api/consent/requirements`
- `GET|POST /api/consent/versions`
- `GET|POST|PATCH /api/participants/{participantId}/consents`
- `GET|POST|PATCH /api/consents/{consentId}/{history|record|withdraw|metadata}`

## Safety and study operations

- `GET|POST /api/protocol-deviations`
- `GET|PATCH /api/protocol-deviations/{deviationId}`
- `GET|POST /api/safety/adverse-events`
- `GET|PATCH /api/safety/adverse-events/{aeId}`
- `GET|POST /api/safety/adverse-events/{aeId}/followups`
- `GET|POST /api/sites`
- `GET|PATCH|DELETE /api/sites/{siteId}`
- `GET|POST /api/edc/forms`
- `GET|PATCH /api/edc/forms/{formId}`
- `GET|POST /api/edc/submissions`
- `GET|PATCH /api/edc/submissions/{submissionId}`
- `GET|POST /api/documents`
- `GET|PATCH|DELETE /api/documents/{documentId}`
- `POST /api/documents/{documentId}/versions`
- `GET|POST /api/regulatory/submissions`
- `GET|PATCH /api/regulatory/submissions/{submissionId}`

## Ayurveda and analytics

- `GET|POST /api/formulations`
- `GET|PATCH /api/formulations/{formulationId}`
- `GET /api/formulations/compare`
- `GET|POST /api/batch-lots`
- `GET|PATCH /api/batch-lots/{batchId}`
- `GET /api/batch-lots/expiry`
- `POST /api/batch-lots/provenance`
- `GET|POST /api/formulation-batch-traceability`
- `GET|PATCH|DELETE /api/formulation-batch-traceability/{administrationId}`
- `GET /api/accrual-summary`
- `GET /api/analytics/retention`
- `GET /api/analytics/protocol-compliance`
- `GET /api/analytics/ayurveda-traceability`

## Standards and audit

- `GET /api/cdisc/odm`
- `POST /api/cdisc/odm/import`
- `GET /api/audit-trail`
- `GET /api/audit-trail/verify`
- `GET /api/sync-history`
- `GET|POST /api/ai/findings`
- `POST /api/ai/run-audit`

## Administration

- `GET|POST /api/users`
- `GET|PUT /api/users/{userId}/studies`
- `GET|PUT /api/users/{userId}/study-permissions`
- `GET /api/roles`
- `GET|PUT /api/organization/settings`

## Scope and validation

Protected routes require authentication and server-side role/study permissions. Participant operations require approved consent where configured. Mutation payloads are bounded and invalid identifiers/pagination/JSON are rejected.
