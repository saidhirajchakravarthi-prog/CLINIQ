import { db } from '../db.mjs';
import { finishSyncHistory, startSyncHistory } from '../services/syncHistory.mjs';

const TCIA_BASE = 'https://services.cancerimagingarchive.net/nbia-api/services/v1';
const COLLECTIONS_URL = `${TCIA_BASE}/getCollectionValues?format=json`;
const VERIFIED_SERIES_COLLECTION = 'NSCLC-Radiomics';

function boundedLimit(value, fallback = 25) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 50) : fallback;
}

function updateSourceStatus(status, errorMessage = null) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM imaging_collections').get().count;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE data_sources
    SET status = ?, last_attempt = ?, last_sync = CASE WHEN ? = 'Connected' THEN ? ELSE last_sync END,
        records_retrieved = ?, records_validated = ?, error_message = ?
    WHERE id = 'tcia_imaging'
  `).run(status, now, status, now, count, count, errorMessage);
}

export async function syncTciaCollections({ limit = 25, seriesLimit = 10 } = {}) {
  const startTime = Date.now();
  const boundedCollectionLimit = boundedLimit(limit);
  const boundedSeriesLimit = boundedLimit(seriesLimit, 10);
  const history = startSyncHistory({
    sourceId: 'tcia_imaging',
    sourceUrl: COLLECTIONS_URL,
  });

  try {
    const collectionRes = await fetch(COLLECTIONS_URL, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CLINIQ-Research-Platform/2.4 (Medical Imaging Intelligence)',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!collectionRes.ok) {
      throw new Error(`TCIA collection API HTTP ${collectionRes.status}`);
    }

    const collectionData = await collectionRes.json();
    if (!Array.isArray(collectionData)) {
      throw new Error('TCIA collection API returned an unexpected response');
    }

    const validCollections = collectionData.filter(
      (item) => typeof item.Collection === 'string' && item.Collection.trim(),
    );
    const collections = validCollections.slice(0, boundedCollectionLimit);
    const verifiedCollection = collectionData.some(
      (item) => item.Collection === VERIFIED_SERIES_COLLECTION,
    );
    let series = [];
    let seriesUrl = null;

    if (verifiedCollection) {
      const requestUrl = new URL(`${TCIA_BASE}/getSeries`);
      requestUrl.search = new URLSearchParams({
        Collection: VERIFIED_SERIES_COLLECTION,
        Modality: 'CT',
        format: 'json',
      }).toString();
      seriesUrl = requestUrl.toString();
      const seriesRes = await fetch(requestUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'CLINIQ-Research-Platform/2.4 (Medical Imaging Intelligence)',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!seriesRes.ok) throw new Error(`TCIA series API HTTP ${seriesRes.status}`);
      const seriesData = await seriesRes.json();
      if (!Array.isArray(seriesData)) {
        throw new Error('TCIA series API returned an unexpected response');
      }
      series = seriesData.slice(0, boundedSeriesLimit);
    }

    const now = new Date().toISOString();
    const collectionExists = db.prepare('SELECT 1 FROM imaging_collections WHERE collection_id = ?');
    const seriesExists = db.prepare('SELECT 1 FROM imaging_series WHERE series_uid = ?');
    const upsertCollection = db.prepare(`
      INSERT INTO imaging_collections (
        collection_id, collection_name, modalities_json, patient_count,
        image_count, access_type, licensing_notes, source_url, last_sync
      ) VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)
      ON CONFLICT(collection_id) DO UPDATE SET
        collection_name = excluded.collection_name,
        modalities_json = NULL,
        patient_count = NULL,
        image_count = NULL,
        access_type = NULL,
        licensing_notes = NULL,
        source_url = excluded.source_url,
        last_sync = excluded.last_sync
    `);
    const upsertSeries = db.prepare(`
      INSERT INTO imaging_series (
        series_uid, collection_id, patient_id, study_uid, modality,
        body_part_examined, series_description, image_count,
        manufacturer, metadata_json, source_url, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(series_uid) DO UPDATE SET
        collection_id = excluded.collection_id,
        patient_id = excluded.patient_id,
        study_uid = excluded.study_uid,
        modality = excluded.modality,
        body_part_examined = excluded.body_part_examined,
        series_description = excluded.series_description,
        image_count = excluded.image_count,
        manufacturer = excluded.manufacturer,
        metadata_json = excluded.metadata_json,
        source_url = excluded.source_url,
        ingested_at = excluded.ingested_at
    `);

    let collectionsInserted = 0;
    let collectionsUpdated = 0;
    let seriesInserted = 0;
    let seriesUpdated = 0;
    let recordsSkipped = collectionData.length - validCollections.length;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of collections) {
        const existed = Boolean(collectionExists.get(item.Collection));
        const result = upsertCollection.run(
          item.Collection,
          item.Collection,
          COLLECTIONS_URL,
          now,
        );
        if (result.changes > 0) {
          if (existed) collectionsUpdated++;
          else collectionsInserted++;
        }
      }

      for (const item of series) {
        if (
          typeof item.SeriesInstanceUID !== 'string'
          || !item.SeriesInstanceUID
          || item.Collection !== VERIFIED_SERIES_COLLECTION
        ) {
          recordsSkipped++;
          continue;
        }

        const existed = Boolean(seriesExists.get(item.SeriesInstanceUID));
        const imageCount = Number(item.ImageCount);
        const result = upsertSeries.run(
          item.SeriesInstanceUID,
          item.Collection,
          item.PatientID || null,
          item.StudyInstanceUID || null,
          item.Modality || null,
          item.BodyPartExamined || null,
          item.ProtocolName || null,
          Number.isFinite(imageCount) ? imageCount : null,
          item.Manufacturer || null,
          JSON.stringify(item),
          seriesUrl,
          now,
        );
        if (result.changes > 0) {
          if (existed) seriesUpdated++;
          else seriesInserted++;
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    updateSourceStatus('Connected');
    const recordsRetrieved = collections.length + series.length;
    finishSyncHistory(history.syncId, {
      status: 'succeeded',
      recordsRetrieved,
      recordsInserted: collectionsInserted + seriesInserted,
      recordsUpdated: collectionsUpdated + seriesUpdated,
      recordsSkipped,
    });

    return {
      success: true,
      collectionsSynced: collections.length,
      collectionsInserted,
      collectionsUpdated,
      seriesRetrieved: series.length,
      seriesInserted,
      seriesUpdated,
      recordsSkipped,
      availableCollections: validCollections.length,
      durationMs: Date.now() - startTime,
    };
  } catch (error) {
    updateSourceStatus('Temporarily unavailable', error.message);
    finishSyncHistory(history.syncId, { status: 'failed', errorMessage: error.message });
    throw error;
  }
}
