# Institutional Pilot Checklist

## Pre-pilot authorization

- [ ] Institutional sponsor approval and scope confirmed.
- [ ] Pilot protocol, study and participant population approved.
- [ ] Responsible data owner and security owner identified.
- [ ] No live migration or real patient data allowed unless explicitly authorized.
- [ ] GCP, regulatory certification and 21 CFR Part 11 compliance are not assumed.

## Environment

- [ ] Production database path is explicit and outside source/demo directories.
- [ ] SQLCipher or approved encrypted database configuration is verified.
- [ ] Database key is held separately in an approved secret manager.
- [ ] Backup key is independent of database key and retained in escrow.
- [ ] Trusted HTTPS origins are exact and minimal.
- [ ] Database and backup directories have restricted host ACLs.

## Application controls

- [ ] Administrator accounts are assigned least privilege.
- [ ] Study access is explicit for every clinical user.
- [ ] Consent requirements are configured for required operations.
- [ ] Login rate limits and lockout behavior are verified.
- [ ] CSRF and cookie security are verified.
- [ ] Audit export and retention requirements are approved.

## Recovery

- [ ] Encrypted backup created.
- [ ] Backup verified.
- [ ] Restore to a new isolated destination succeeded.
- [ ] Restored database integrity and migration state verified.
- [ ] Restore drill includes application authentication and audit validation.

## External integrations

- [ ] FHIR authority, profile and terminology decisions documented.
- [ ] CDISC implementation guide and ODM validation decisions documented.
- [ ] CTRI source and structured import process approved.
- [ ] NDCT live API status verified only if a legitimate connector exists.
- [ ] TCIA licensing and metadata use reviewed.
