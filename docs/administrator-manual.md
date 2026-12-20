# CLINIQ Administrator Manual

## Account lifecycle

1. Administrator provisions a user.
2. Assign approved role IDs.
3. Grant one or more explicit study IDs.
4. Configure study-scoped permissions only through the approved permission workflow.
5. Review access periodically.
6. Disable or revoke users promptly when responsibilities change.
7. Password reset revokes sessions and must use approved delivery/adjudication.

## Operational duties

- Review audit chain integrity.
- Review source sync status.
- Approve consent versions and study requirements.
- Review failed login and session activity.
- Supervise backup verification and restoration drills.
- Confirm that only TEST ONLY data is used until institutional authorization is complete.

## Safety boundaries

- Do not share bearer tokens or session cookies.
- Do not expose database or backup keys.
- Do not run live migration without separate approval.
- Do not treat audit entries or data-quality findings as certification.
