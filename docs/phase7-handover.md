# CLINIQ Phase 7 Handover

## Browser/UI regression

Run against the disposable demo environment:

```powershell
npm run demo:prepare
npm run server
npm run dev
npm run demo:reset
npm run demo:exposure-regression
```

The regression logs in with the private operator-supplied credential file, obtains CSRF, submits an exposure, and verifies it appears in retrieval.

## Final package

- Project report: `docs/project-report.md`
- 12-slide presentation: `docs/presentation-12-slides.md`
- Team handover: `docs/team-handover.md`
- Demo guide: `docs/phase5-demo-guide.md`
- Acceptance evidence: `docs/phase5-acceptance.md`
- Production deployment: `docs/production-deployment.md`

## Final verified evidence

- Exposure UI/API regression: passed.
- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm test`: 36 passed, 2 platform-specific skips, 0 failed.
- `npm audit`: 0 vulnerabilities.
- Screenshots remain synthetic and contain no real participant or credential data.
