# CLINIQ Phase 13 Release Candidate Report

## Release status

The source is prepared as a controlled release candidate. It is not a production or regulatory certification.

## Route audit

- Frontend routes match the registered React application routes.
- Frontend API calls use relative `/api` helper paths; no `"/api/api"` duplicate prefix was found.
- Authentication, health, participant, consent, safety, formulation and registry routes are documented in `docs/api-documentation.md`.
- Lazy route loading preserves the forest-green, champagne and ivory design.

## Normal application content

- No synthetic TEST ONLY identifiers were found in normal frontend source.
- TEST ONLY demo users and records are created only through the separate demo/reset scripts.

## Verification
- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm test`: 37 passed, 2 platform-specific skips, 0 failed.
- `npm audit`: 0 vulnerabilities.

Independent package validation:
- `npm ci`: passed.
- Independent build: passed.
- Independent source lint: passed.
- Independent SQLCipher tests: not executed successfully because the native package was unavailable and Windows C++/SDK tools were missing.

## Package exclusions

The release package excludes:

- `data/cliniq.db`
- database journals and encrypted database key files
- `.env` and private environment files
- backup archives
- private credential state
- `node_modules`
- temporary files and build caches

It includes source, built frontend output, documentation, test runner and environment examples. Demo setup/reset scripts remain in the development workspace only.

## Outstanding blockers

- Real identity-provider integration.
- Independent FHIR profile/terminology validation.
- Live EDC/CDISC submission connector.
- Verified live CTRI/NDCT API connectors.
- Production KMS/HSM and backup key custody.
- Institutional ethics/privacy/security approvals.
- Production cutover approval and regulatory certification.
