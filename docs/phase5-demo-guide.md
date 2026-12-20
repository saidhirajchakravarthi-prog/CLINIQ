# CLINIQ Phase 5 Demo Guide

All records and accounts in this demo are synthetic and must be labelled **TEST ONLY**.

## Reset the demo database

1. Run `npm run demo:prepare`.
2. Start the backend using the PowerShell environment printed by the prepare command.
3. Start the frontend with `npm run dev`.
4. Run `npm run demo:reset`.
5. Use the accounts printed by the reset command.

Demo credentials are operator-supplied and must not be committed or published.

Use role-labeled accounts for Administrator, Study A and Study B demonstrations.

## Demonstration sequence

1. Login using the authorized Administrator demo account.
2. Open Dashboard and explain that public-source panels reflect stored source state, not fabricated clinical metrics.
3. Open Clinical Trials and show the stored `TEST-NCT-DEMO-A` synthetic record.
4. Open Research Sites and show `TEST ONLY Research Site A`.
5. Open Participants and show the synthetic participant dossier.
6. Open Participant Journey and create or review a TEST ONLY visit and laboratory observation.
7. Open Protocol Deviations and demonstrate creation and resolution.
8. Open Safety and demonstrate adverse-event reporting and follow-up.
9. Open Ayurveda Formulations and show formulation, ingredients, batch lot, provenance, quality event and participant exposure.
10. Open the participant exposure table and expiry alert.
11. Logout and login using the authorized Study B demo account, then demonstrate that Study A content is rejected.

## Reset safety

The reset script refuses `data/cliniq.db` and other protected database locations. It only resets records in the generated temporary Phase 5 directory.

## Presentation package

- Submission overview: `docs/hackathon-submission.md`
- Acceptance evidence: `docs/phase5-acceptance.md`
- Demo screenshots: `review/phase5-*-desktop.png` and `review/phase5-*-mobile.png`
