# Pilot Deployment Configuration

## Server requirements

- Node.js 24 or newer.
- Loopback API binding behind an approved HTTPS reverse proxy.
- Private database and key directories.
- Approved backup destination and key escrow.
- Time synchronization and application/audit log collection.

## Database requirements

- Explicit absolute `CLINIQ_DATABASE_PATH`.
- SQLCipher-v4 or explicitly approved SQLite mode.
- Private database key file for SQLCipher.
- AES-256-GCM backup key configured separately.
- Migrations run only on approved copies.

## Health monitoring

- Public liveness: `/api/health`.
- Authenticated readiness: `/api/health/readiness`.
- Readiness verifies SQLite integrity, foreign keys and audit chain validity.
- Monitor HTTP 5xx, CSRF failures, authentication failures, audit integrity, backup age and source sync failures.

## Rollback

1. Stop writes.
2. Preserve current audit/database evidence.
3. Restore the verified previous backup to a new isolated destination.
4. Run migration and integrity preflight.
5. Start the previous approved application build against the restored copy.
6. Verify authentication, consent and sample synthetic data.
7. Obtain operational approval before returning to service.
