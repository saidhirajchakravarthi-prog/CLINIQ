# CLINIQ Phase 12 Institutional Pilot Rehearsal

## Rehearsal environment

- Disposable SQLCipher staging database under the system temp directory.
- TEST ONLY participants, users, visits, labs, safety events, deviations and formulation records.
- No live or forensic database used.
- Private credentials generated outside source documentation.

## Rehearsal results

| Workflow | Result |
|---|---|
| Participant list/read | HTTP 200 |
| Cross-study participant creation | HTTP 404 |
| Authenticated readiness | HTTP 200 |
| Participant visit creation | HTTP 201 |
| Laboratory observation creation | HTTP 201 |
| Protocol deviation creation | HTTP 201 |
| Adverse-event creation | HTTP 201 |
| Ayurveda dose/exposure creation | HTTP 201 |
| Disposable backup restore | Passed |

## Security rehearsal

- Administrator, Alpha and Beta sessions used separate study scopes.
- Beta could not create participant records in Alpha's study.
- Readiness required an authorized principal.
- Consent-gated clinical operations used synthetic consent records.
- Audit, foreign-key and database integrity checks passed.
- No secrets or real participant data were published.

## Operational rehearsal

- Database initialized and reset through disposable environment.
- Backend and frontend remained available during the rehearsal.
- Backup drill preserved relationships and integrity.
- Wrong key and tampered backup attempts failed closed.
- Temporary drill and staging files were isolated.

## Final verification

- `npm test`: 37 passed, 2 platform-specific skips, 0 failed.
- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm audit`: 0 vulnerabilities.
- Backup/restore drill: passed.

## Go-live conclusion

The institution can rehearse the controlled TEST ONLY workflow. Real-participant go-live remains blocked by external authorization, privacy/ethics approval, identity-provider, key escrow and regulatory/security decisions.
