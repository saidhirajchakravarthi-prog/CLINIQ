import { db } from '../db.mjs';
import { finishSyncHistory, startSyncHistory } from '../services/syncHistory.mjs';

const CT_API_BASE = 'https://clinicaltrials.gov/api/v2';
const CT_SOURCE_URL = `${CT_API_BASE}/studies`;

function boundedPageSize(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 25) : 20;
}

function updateSourceStatus(status, errorMessage = null) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM clinical_trials').get().count;
  db.prepare(`
    UPDATE data_sources
    SET status = ?, last_attempt = ?, last_sync = CASE WHEN ? = 'Connected' THEN ? ELSE last_sync END,
        records_retrieved = ?, records_validated = ?, error_message = ?
    WHERE id = 'clinicaltrials_gov'
  `).run(status, new Date().toISOString(), status, new Date().toISOString(), count, count, errorMessage);
}

/**
 * Fetch studies from ClinicalTrials.gov API v2 and persist to SQLite
 */
export async function syncClinicalTrialsGov({
  queryTerm = 'cancer OR oncology OR diabetes OR cardiology',
  pageSize = 20,
  status = '',
  phase = '',
} = {}) {
  const startTime = Date.now();
  const url = new URL(CT_SOURCE_URL);
  url.searchParams.set('pageSize', String(boundedPageSize(pageSize)));
  url.searchParams.set('sort', 'LastUpdatePostDate:desc');
  if (queryTerm) url.searchParams.set('query.term', queryTerm);
  if (status) url.searchParams.set('filter.overallStatus', status);
  if (phase) url.searchParams.set('filter.advanced', `AREA[Phase]${phase}`);
  const history = startSyncHistory({ sourceId: 'clinicaltrials_gov', sourceUrl: url.toString() });

  try {
    const res = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'CLINIQ-Research-Platform/2.4 (Research Intelligence System)',
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      throw new Error(`ClinicalTrials.gov HTTP ${res.status}: ${res.statusText}`);
    }

    const data = await res.json();
    const studies = data.studies || [];

    const insertIfMissing = db.prepare(`
      INSERT INTO clinical_trials (
        nct_id, title, official_title, status, phase, study_type,
        conditions_json, sponsor_name, lead_sponsor_class,
        enrollment_count, enrollment_type, start_date, completion_date,
        primary_completion_date, locations_json, eligibility_criteria,
        primary_outcomes_json, secondary_outcomes_json, has_results,
        raw_json, source_updated_at, source_url, ingested_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?
      )
      ON CONFLICT(nct_id) DO NOTHING
    `);

    let insertedCount = 0;
    let skippedCount = 0;
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');

    try {
      for (const item of studies) {
      const p = item.protocolSection || {};
      const idMod = p.identificationModule || {};
      const statusMod = p.statusModule || {};
      const designMod = p.designModule || {};
      const condMod = p.conditionsModule || {};
      const sponsorMod = p.sponsorCollaboratorsModule || {};
      const eligMod = p.eligibilityModule || {};
      const outMod = p.outcomesModule || {};
      const locMod = p.contactsLocationsModule || {};

      const nctId = idMod.nctId;
      if (!/^NCT\d{8}$/.test(nctId || '') || !idMod.briefTitle) {
        skippedCount++;
        continue;
      }

      const title = idMod.briefTitle;
      const officialTitle = idMod.officialTitle || null;
      const trialStatus = statusMod.overallStatus || 'UNKNOWN';
      const phases = designMod.phases ? designMod.phases.join(', ') : null;
      const studyType = designMod.studyType || null;
      const conditions = JSON.stringify(condMod.conditions || []);
      const sponsorName = sponsorMod.leadSponsor?.name || null;
      const sponsorClass = sponsorMod.leadSponsor?.class || null;

      const enrollmentInfo = designMod.enrollmentInfo || {};
      const enrollmentCount = enrollmentInfo.count ?? null;
      const enrollmentType = enrollmentInfo.type || null;

      const startDate = statusMod.startDateStruct?.date || null;
      const completionDate = statusMod.completionDateStruct?.date || null;
      const primaryCompletionDate = statusMod.primaryCompletionDateStruct?.date || null;

      const locations = JSON.stringify(
        (locMod.locations || []).slice(0, 15).map((l) => ({
          facility: l.facility || null,
          city: l.city || '',
          state: l.state || '',
          country: l.country || '',
        }))
      );

      const eligibilityCriteria = eligMod.eligibilityCriteria || null;
      const primaryOutcomes = JSON.stringify(
        (outMod.primaryOutcomes || []).map((o) => ({
          measure: o.measure || '',
          timeFrame: o.timeFrame || '',
          description: o.description || '',
        }))
      );
      const secondaryOutcomes = JSON.stringify(
        (outMod.secondaryOutcomes || []).slice(0, 5).map((o) => ({
          measure: o.measure || '',
          timeFrame: o.timeFrame || '',
        }))
      );

      const hasResults = item.hasResults === true ? 1 : item.hasResults === false ? 0 : null;
      const sourceUpdatedAt = statusMod.lastUpdatePostDateStruct?.date || statusMod.lastUpdateSubmitDate || null;
      const sourceUrl = `https://clinicaltrials.gov/study/${nctId}`;

      const result = insertIfMissing.run(
        nctId,
        title,
        officialTitle,
        trialStatus,
        phases,
        studyType,
        conditions,
        sponsorName,
        sponsorClass,
        enrollmentCount,
        enrollmentType,
        startDate,
        completionDate,
        primaryCompletionDate,
        locations,
        eligibilityCriteria,
        primaryOutcomes,
        secondaryOutcomes,
        hasResults,
        JSON.stringify(item),
        sourceUpdatedAt,
        sourceUrl,
        nowIso
      );

      if (result.changes > 0) insertedCount++;
      else skippedCount++;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    updateSourceStatus('Connected');
    finishSyncHistory(history.syncId, {
      status: 'succeeded',
      recordsRetrieved: studies.length,
      recordsInserted: insertedCount,
      recordsSkipped: skippedCount,
    });

    return {
      success: true,
      recordsRetrieved: insertedCount,
      sourceRecordsReturned: studies.length,
      recordsSkipped: skippedCount,
      durationMs: Date.now() - startTime,
      totalAvailable: data.totalCount ?? studies.length,
    };
  } catch (error) {
    updateSourceStatus('Temporarily unavailable', error.message);
    finishSyncHistory(history.syncId, { status: 'failed', errorMessage: error.message });
    throw error;
  }
}

/**
 * Fetch a single study by NCT ID directly
 */
export async function fetchStudyByNctId(nctId) {
  if (!/^NCT\d{8}$/.test(nctId || '')) return null;
  // First check local DB
  const local = db.prepare('SELECT * FROM clinical_trials WHERE nct_id = ?').get(nctId);
  if (local) {
    return {
      ...local,
      conditions: JSON.parse(local.conditions_json || '[]'),
      locations: JSON.parse(local.locations_json || '[]'),
      primary_outcomes: JSON.parse(local.primary_outcomes_json || '[]'),
      secondary_outcomes: JSON.parse(local.secondary_outcomes_json || '[]'),
      isLocal: true,
    };
  }

  // Fetch from live API
  const url = `${CT_API_BASE}/studies/${encodeURIComponent(nctId)}`;
  const res = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'CLINIQ-Research-Platform/2.4',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`ClinicalTrials.gov HTTP ${res.status}`);
  }

  const studyData = await res.json();
  return studyData;
}
