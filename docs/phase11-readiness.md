# CLINIQ Phase 11 Institutional Pilot Readiness

## Completed capabilities

- User and study-level authorization.
- Database-backed sessions and CSRF protection.
- Consent lifecycle and study consent requirements.
- Participant, visit, laboratory and safety workflows.
- Protocol deviation resolution.
- Ayurveda formulation, batch, provenance, quality and exposure traceability.
- Hash-linked audit history.
- SQLCipher-compatible provider and encrypted backup/restore.
- Backup verification and temporary recovery drill.
- Authenticated readiness endpoint with database, foreign-key and audit integrity checks.

## Institutional operational package

- Institutional onboarding SOP.
- Administrator manual.
- Researcher/investigator guide.
- Participant management guide.
- Ayurveda traceability SOP.
- Incident response procedure.
- System maintenance SOP.
- Pilot deployment configuration.
- Backup and recovery guidance.
- Institutional, data-quality, interoperability and security documentation.

## Unverified institutional requirements

- Institutional ethics/review-board approval.
- Privacy and data-protection impact approval.
- Institutional protocol and consent-document approval.
- Responsible human identity-provider integration.
- Production HSM/KMS or secret-manager configuration.
- Independent security review.
- Audit-retention and electronic-signature policy approval.
- Live FHIR profile conformance and EHR integration.
- Live CDISC submission, CTRI/NDCT API and TCIA licensing integration.
- Regulatory certification.

## Institutional responsibilities

- Confirm approved participant population and pseudonymization.
- Configure approved consent versions.
- Assign investigators and data managers.
- Establish adverse-event escalation and safety governance.
- Establish quality review for Ayurveda manufacturing and traceability.
- Approve backup schedule, retention and key custody.
- Approve incident notification and audit review procedures.
- Never use real participant data in staging.

## Deployment blockers

- No live production database authorization.
- No live identity-provider integration.
- No approved KMS/HSM or backup key escrow.
- No live external clinical-system authorization.
- No institutional ethics/privacy/security approvals.
- No regulatory certification or production cutover approval.

## Recommended pilot acceptance criteria

- Isolated staging data only.
- Administrator and study permissions reviewed.
- Consent lifecycle tested end to end.
- Participant, visit, lab and safety workflows tested.
- Cross-study access denied.
- Backup, verify and isolated restore passed.
- Audit integrity passed.
- HTTPS trusted-origin and session controls verified.
- Monitoring and incident contacts verified.
- Sponsor, ethics, privacy and security sign-offs complete.

## Final verification

- `npm test`: 37 passed, 2 platform-specific POSIX skips, 0 failed.
- `npm run build`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm audit`: 0 vulnerabilities.
- Disposable backup/restore drill: passed.
- Readiness endpoint test: passed for authorized principal and denied for anonymous access.
