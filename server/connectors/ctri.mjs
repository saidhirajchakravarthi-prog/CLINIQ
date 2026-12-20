import { db } from '../db.mjs';
import { finishSyncHistory, startSyncHistory } from '../services/syncHistory.mjs';

const CTRI_SOURCE_URL = 'https://ctri.nic.in/Clinicaltrials/login.php';
const MAX_IMPORT_RECORDS = 500;

export function importCtriRecords(recordsArray, sourceFile = 'authorized_import') {
  if (!Array.isArray(recordsArray) || recordsArray.length > MAX_IMPORT_RECORDS) {
    throw new Error(`CTRI import payload must be an array of at most ${MAX_IMPORT_RECORDS} records`);
  }

  const history = startSyncHistory({
    sourceId: 'ctri_india',
    sourceUrl: CTRI_SOURCE_URL,
    operation: 'import',
  });
  const insertIfMissing = db.prepare(`
    INSERT INTO ctri_trials (
      ctri_id, title, study_type, phase, status, sponsor_name,
      locations_json, registration_date, last_update_date, raw_json,
      import_source, ingested_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ctri_id) DO NOTHING
  `);
  const now = new Date().toISOString();
  let insertedCount = 0;
  let rejectedCount = 0;
  let skippedCount = 0;
  const validationErrors = [];

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [index, item] of recordsArray.entries()) {
      const ctriId = item && (item.ctriId || item.ctri_id || item.registrationNumber);
      const title = item && (item.title || item.trialName);
      const status = item && item.status;
      if (
        !item
        || typeof item !== 'object'
        || Array.isArray(item)
        || typeof ctriId !== 'string'
        || !ctriId.trim()
        || typeof title !== 'string'
        || !title.trim()
        || typeof status !== 'string'
        || !status.trim()
        || ['studyType', 'type', 'phase', 'sponsor', 'sponsorName', 'registrationDate', 'reg_date', 'lastUpdateDate']
          .some((key) => item[key] !== undefined && typeof item[key] !== 'string')
        || (item.locations !== undefined && !Array.isArray(item.locations))
      ) {
        rejectedCount++;
        if (validationErrors.length < 20) {
          validationErrors.push({
            index,
            error: 'Record requires a registry ID, title, and source status.',
          });
        }
        continue;
      }

      const locations = Array.isArray(item.locations) ? item.locations : null;
      const result = insertIfMissing.run(
        ctriId.trim(),
        title.trim(),
        item.studyType || item.type || null,
        item.phase || null,
        status.trim(),
        item.sponsor || item.sponsorName || null,
        locations ? JSON.stringify(locations) : null,
        item.registrationDate || item.reg_date || null,
        item.lastUpdateDate || null,
        JSON.stringify(item),
        sourceFile,
        now,
      );
      if (result.changes > 0) insertedCount++;
      else skippedCount++;
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    finishSyncHistory(history.syncId, { status: 'failed', errorMessage: error.message });
    throw error;
  }

  const count = db.prepare('SELECT COUNT(*) AS count FROM ctri_trials').get().count;
  db.prepare(`
    UPDATE data_sources
    SET status = ?, last_attempt = ?, last_sync = ?, records_retrieved = ?,
        records_validated = ?, records_rejected = ?, error_message = NULL
    WHERE id = 'ctri_india'
  `).run(
    insertedCount > 0 ? 'Imported' : 'Import required',
    now,
    insertedCount > 0 ? now : null,
    count,
    count,
    rejectedCount,
  );
  finishSyncHistory(history.syncId, {
    status: 'succeeded',
    recordsRetrieved: recordsArray.length,
    recordsInserted: insertedCount,
    recordsSkipped: skippedCount + rejectedCount,
  });

  return {
    success: rejectedCount === 0,
    count: insertedCount,
    skipped: skippedCount,
    rejected: rejectedCount,
    validationErrors,
    timestamp: now,
  };
}
