# Phase 9 Backup and Recovery Guide

## Approved operations

- Backup only through `npm run db:backup -- --output <private-path>`.
- Verify only through `npm run db:backup:verify -- --input <backup>`.
- Restore only to a new destination with `npm run db:restore -- --input <backup> --output <new-db>`.
- Tests must use isolated disposable databases; never use `data/cliniq.db`.

## Closed-failure behavior

The backup CLI fails closed when `CLINIQ_BACKUP_KEY` is missing or malformed.
Missing restore inputs are rejected rather than falling back to another database.

## Recovery sequence

1. Stop writes.
2. Validate key availability.
3. Verify backup authentication and integrity.
4. Restore to a new isolated destination.
5. Validate SQLite integrity and migration/audit state.
6. Start the application against the isolated copy.
7. Verify authentication, consent, study scope and audit history.
8. Obtain explicit cutover approval before production replacement.
