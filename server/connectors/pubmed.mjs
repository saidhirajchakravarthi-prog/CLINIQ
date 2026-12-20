import { db } from '../db.mjs';
import { finishSyncHistory, startSyncHistory } from '../services/syncHistory.mjs';

const NCBI_EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

function boundedRetmax(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 25) : 15;
}

function updateSourceStatus(status, errorMessage = null) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM publications').get().count;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE data_sources
    SET status = ?, last_attempt = ?, last_sync = CASE WHEN ? = 'Connected' THEN ? ELSE last_sync END,
        records_retrieved = ?, records_validated = ?, error_message = ?
    WHERE id = 'pubmed_ncbi'
  `).run(status, now, status, now, count, count, errorMessage);
}

export async function syncPubMedArticles({
  term = 'clinical trial oncology immunotherapy',
  retmax = 15,
} = {}) {
  const startTime = Date.now();
  const searchUrl = new URL(`${NCBI_EUTILS_BASE}/esearch.fcgi`);
  searchUrl.search = new URLSearchParams({
    db: 'pubmed',
    term,
    retmode: 'json',
    retmax: String(boundedRetmax(retmax)),
    sort: 'pub_date',
  }).toString();
  const history = startSyncHistory({
    sourceId: 'pubmed_ncbi',
    sourceUrl: searchUrl.toString(),
  });

  try {
    const searchRes = await fetch(searchUrl, {
      headers: { 'User-Agent': 'CLINIQ-Research-Platform/2.4 (Biomedical Intelligence)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!searchRes.ok) throw new Error(`NCBI esearch HTTP ${searchRes.status}`);

    const searchData = await searchRes.json();
    const idList = (searchData.esearchresult?.idlist || []).filter((id) => /^\d+$/.test(id));
    if (idList.length === 0) {
      updateSourceStatus('Connected');
      finishSyncHistory(history.syncId, { status: 'succeeded' });
      return {
        success: true,
        recordsRetrieved: 0,
        sourceRecordsReturned: 0,
        recordsSkipped: 0,
        durationMs: Date.now() - startTime,
      };
    }

    const summaryUrl = new URL(`${NCBI_EUTILS_BASE}/esummary.fcgi`);
    summaryUrl.search = new URLSearchParams({
      db: 'pubmed',
      id: idList.join(','),
      retmode: 'json',
    }).toString();
    const summaryRes = await fetch(summaryUrl, {
      headers: { 'User-Agent': 'CLINIQ-Research-Platform/2.4 (Biomedical Intelligence)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!summaryRes.ok) throw new Error(`NCBI esummary HTTP ${summaryRes.status}`);

    const summaryData = await summaryRes.json();
    const resultObj = summaryData.result || {};
    const insertIfMissing = db.prepare(`
      INSERT INTO publications (
        pmid, title, authors_json, journal, pub_date, doi, abstract,
        source_url, query_term, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
      ON CONFLICT(pmid) DO NOTHING
    `);

    let insertedCount = 0;
    let skippedCount = 0;
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const pmid of idList) {
        const doc = resultObj[pmid];
        if (!doc || doc.error || !doc.title) {
          skippedCount++;
          continue;
        }

        const doi = doc.articleids?.find((id) => id.idtype === 'doi')?.value || null;
        const result = insertIfMissing.run(
          pmid,
          doc.title,
          JSON.stringify((doc.authors || []).map((author) => author.name)),
          doc.source || doc.fulljournalname || null,
          doc.pubdate || doc.sortpubdate || null,
          doi,
          `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
          term,
          now,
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
      recordsRetrieved: idList.length,
      recordsInserted: insertedCount,
      recordsSkipped: skippedCount,
    });

    return {
      success: true,
      recordsRetrieved: insertedCount,
      sourceRecordsReturned: idList.length,
      recordsSkipped: skippedCount,
      durationMs: Date.now() - startTime,
    };
  } catch (error) {
    updateSourceStatus('Temporarily unavailable', error.message);
    finishSyncHistory(history.syncId, { status: 'failed', errorMessage: error.message });
    throw error;
  }
}
