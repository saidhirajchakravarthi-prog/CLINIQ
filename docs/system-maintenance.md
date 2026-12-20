# CLINIQ System Maintenance SOP

## Routine maintenance

- Review application and API health.
- Verify audit and foreign-key integrity.
- Review pending/failed source synchronizations.
- Review backup verification and restore drill status.
- Review certificate, key and secret expiry.
- Review dependency and vulnerability findings.
- Apply approved updates in a disposable staging environment first.

## Upgrade procedure

1. Freeze writes or obtain maintenance approval.
2. Create and verify a backup.
3. Run migration preflight on a copy.
4. Apply migrations to an isolated restored copy.
5. Run build, lint and isolated tests.
6. Execute smoke tests.
7. Restore service and monitor health/audit metrics.
8. Retain rollback procedure and approval record.
