import crypto from 'node:crypto';
import { db } from '../db.mjs';

export function startSyncHistory({ sourceId, sourceUrl, operation = 'sync' }) {
  const syncId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO sync_history (sync_id, source_id, operation, status, started_at, source_url)
    VALUES (?, ?, ?, 'running', ?, ?)
  `).run(syncId, sourceId, operation, startedAt, sourceUrl);
  return { syncId, startedAt };
}

export function finishSyncHistory(syncId, {
  status,
  recordsRetrieved = 0,
  recordsInserted = 0,
  recordsUpdated = 0,
  recordsSkipped = 0,
  errorMessage = null,
}) {
  db.prepare(`
    UPDATE sync_history
    SET status = ?, completed_at = ?, records_retrieved = ?,
        records_inserted = ?, records_updated = ?, records_skipped = ?, error_message = ?
    WHERE sync_id = ?
  `).run(
    status,
    new Date().toISOString(),
    recordsRetrieved,
    recordsInserted,
    recordsUpdated,
    recordsSkipped,
    errorMessage,
    syncId,
  );
}