# CLINIQ Team Handover

## Team modules

| Module | Primary responsibilities |
|---|---|
| Frontend and UX | React pages, navigation, responsive layout, loading/error/empty states |
| Backend API | Route validation, consent enforcement, study scope, audit events |
| Authentication | Sessions, CSRF, password lifecycle, role and study permissions |
| Clinical data | Participants, visits, laboratories, safety and deviations |
| Ayurveda traceability | Formulations, ingredients, batches, provenance, exposure and expiry |
| Standards integration | FHIR structural import, ODM export, CTRI import and public source connectors |
| DevOps and security | SQLCipher staging, backups, recovery, environment and deployment controls |

## Individual module explanations

- **Frontend:** React 19 and TypeScript render route-specific lazy-loaded workspaces. Tailwind utilities and shared CSS preserve the forest-green, champagne and ivory design.
- **Backend:** Node.js validates requests, resolves study scope and writes hash-linked audit events. No clinical operation bypasses participant consent where a consent requirement is configured.
- **Authentication:** Passwords use salted scrypt. Sessions are opaque, cookie-held and revoked on password changes.
- **Participant module:** Participant records are protected and require authorized study access.
- **Ayurveda module:** Formulation -> ingredient -> batch/lot -> participant visit/dose -> audit evidence.
- **Research integrations:** Public-source connectors separate stored metadata from protected clinical data.

## Runbook

```powershell
npm install
npm run build
npm run lint
npm test
npm audit
npm run dev
npm run server
```

## Demo runbook

1. Prepare a disposable encrypted staging database with `npm run demo:prepare`.
2. Start the backend with the printed staging environment.
3. Start the frontend with `npm run dev`.
4. Run `npm run demo:reset`.
5. Use operator-supplied private credentials.
6. Never run demo scripts against `data/cliniq.db`.

## Handover checklist

- Confirm staging database path and encryption key.
- Confirm trusted origins.
- Confirm session and CSRF behavior.
- Confirm the approved test runner.
- Confirm backup key and restore destination.
- Confirm external integration credentials are absent unless approved.
- Confirm all demo records remain synthetic.
