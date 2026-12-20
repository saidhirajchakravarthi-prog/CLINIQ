import { syncClinicalTrialsGov } from './connectors/clinicaltrials.mjs';
import { syncPubMedArticles } from './connectors/pubmed.mjs';
import { syncTciaCollections } from './connectors/tcia.mjs';
import { runAiDataQualityAudit } from './services/aiQualityChecker.mjs';
import { logAuditEvent } from './services/audit.mjs';
import { db } from './db.mjs';

async function main() {
  console.log('====================================================');
  console.log('CLINIQ — Synchronizing Authoritative Research Sources');
  console.log('====================================================');

  try {
    console.log('\n[1/4] Synchronizing ClinicalTrials.gov API v2...');
    const ctResult = await syncClinicalTrialsGov({
      queryTerm: 'cancer OR diabetes OR cardiovascular',
      pageSize: 30,
    });
    console.log(`✓ ClinicalTrials.gov synced: ${ctResult.recordsRetrieved} genuine study records in ${ctResult.durationMs}ms`);

    console.log('\n[2/4] Synchronizing PubMed / NCBI E-utilities...');
    const pubResult = await syncPubMedArticles({
      term: 'clinical trial oncology immunotherapy',
      retmax: 20,
    });
    console.log(`✓ PubMed articles synced: ${pubResult.recordsRetrieved} publications in ${pubResult.durationMs}ms`);

    console.log('\n[3/4] Synchronizing The Cancer Imaging Archive (TCIA)...');
    const tciaResult = await syncTciaCollections();
    console.log(`✓ TCIA collections synced: ${tciaResult.collectionsSynced} research collections in ${tciaResult.durationMs}ms`);

    console.log('\n[4/4] Executing deterministic data quality audit engine...');
    const aiResult = await runAiDataQualityAudit();
    console.log(`✓ Data quality audit evaluated: ${aiResult.findingsCount} evidence-backed findings generated.`);

    // Log genesis audit event
    logAuditEvent({
      actorName: 'System Bootstrap',
      actorRole: 'System Architect',
      action: 'PLATFORM_INITIALIZATION',
      entityType: 'RESEARCH_GATEWAY',
      entityId: 'GENESIS',
      details: {
        clinicalTrialsCount: ctResult.recordsRetrieved,
        publicationsCount: pubResult.recordsRetrieved,
        tciaCollectionsCount: tciaResult.collectionsSynced,
        aiFindingsCount: aiResult.findingsCount,
      },
    });

    console.log('\n✓ All authoritative research data successfully ingested and persisted in SQLite!');
    
    // Print summary counts from DB
    const trialsCount = db.prepare('SELECT COUNT(*) as c FROM clinical_trials').get().c;
    const pubsCount = db.prepare('SELECT COUNT(*) as c FROM publications').get().c;
    const collectionsCount = db.prepare('SELECT COUNT(*) as c FROM imaging_collections').get().c;
    const seriesCount = db.prepare('SELECT COUNT(*) as c FROM imaging_series').get().c;
    const findingsCount = db.prepare('SELECT COUNT(*) as c FROM ai_data_quality_findings').get().c;

    console.log(`\nVerified Database State:`);
    console.log(`- ClinicalTrials.gov Studies: ${trialsCount}`);
    console.log(`- PubMed Publications: ${pubsCount}`);
    console.log(`- TCIA Research Collections: ${collectionsCount}`);
    console.log(`- TCIA DICOM Series: ${seriesCount}`);
    console.log(`- Evidence-Backed AI Findings: ${findingsCount}`);
  } catch (err) {
    console.error('Synchronization failed:', err);
    process.exit(1);
  }
}

main();
