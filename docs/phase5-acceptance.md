# CLINIQ Phase 5 Final Acceptance

## Staging environment

- Database: disposable encrypted SQLCipher staging database under the system temp directory.
- Database path guard: `assertNotLiveDatabasePath()` verified before use.
- Protected `data/cliniq.db` and preserved forensic databases were not accessed or modified.
- Demo records are synthetic and labelled TEST ONLY.

## Accounts

Demo credentials were operator-supplied and are not published in this package.

The reset script recreates role-labeled demo users and synthetic records while preserving production database protection.

## Browser evidence

Desktop:

- [Dashboard](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-dashboard-desktop.png)
- [Clinical trials](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-clinical-trials-desktop.png)
- [Research sites](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-research-sites-desktop.png)
- [Participants](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-participants-desktop.png)
- [Participant journey](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-participant-journey-desktop.png)
- [Safety](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-safety-desktop.png)
- [Protocol deviations](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-protocol-deviations-desktop.png)
- [Ayurveda formulations](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-formulations-desktop.png)

Mobile:

- [Dashboard](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-dashboard-mobile.png)
- [Participants](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-participants-mobile.png)
- [Ayurveda formulations](/C:/Users/saidh/OneDrive/Documents/CLINIQ/review/phase5-formulations-mobile.png)

## Workflow verification

Verified through browser UI or API-backed browser workflows:

- Login and protected dashboard.
- Synthetic clinical-trial display.
- Synthetic research-site display.
- Synthetic participant dossier and consent access.
- Participant visit creation and visit timeline.
- Laboratory observation creation and laboratory timeline.
- Protocol deviation resolution workflow.
- Adverse-event display and follow-up workflow.
- Formulation, batch, provenance and participant traceability pages.
- Expiry alert endpoint.
- Mobile participant and formulation layouts.

## Security verification

- Separate Alpha/Beta users were assigned separate study scopes.
- Protected APIs reject Study A access from the Study B user.
- Consent-gated visits and laboratory operations use active participant consent.
- Session login uses HttpOnly cookies and CSRF mutation checks.
- Audit entries remain hash-linked and immutable event tables retain update/delete protections.
- Demo reset is staging-only and refuses protected database paths.

## Build evidence

`npm run build`

- Passed.
- 2790 modules transformed.
- Main application chunk: 291.96 KB.
- Overview/dashboard chunk: 456.16 KB.
- No 500 KB chunk warning.

`npm run lint`

- Passed with zero warnings and zero errors.

`npm test`

- 38 tests.
- 36 passed.
- 2 platform-specific POSIX permission skips.
- 0 failed.

## Implemented and tested

- React/TypeScript workspace.
- Authentication and study scope.
- Participant, visit and laboratory workflows.
- Consent lifecycle.
- Protocol deviation resolution.
- Adverse-event follow-up.
- Ayurveda formulation, batch, provenance, quality and dose traceability.
- Expiry alert API.
- Lazy-loaded route chunks.
- Isolated staging reset.

## Production blockers / future work

- No live EDC/CDISC submission connector.
- FHIR import is structural, not full-profile validated.
- CTRI is structured import only.
- No verified live NDCT connector.
- TCIA provides metadata only.
- No GCP or regulatory certification claim.
