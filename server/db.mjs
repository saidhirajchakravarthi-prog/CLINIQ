import fs from 'node:fs';
import path from 'node:path';
import { databasePath } from './database-path.mjs';
import {
  createDatabase,
  getDatabaseConfiguration,
  validateWindowsAcl,
} from './database-provider.mjs';
import { assertIsolatedTestDatabaseEnvironment } from './test-isolation.mjs';
import { applyConsentLifecycleMigration } from './migrations/participantConsentLifecycle.mjs';
import { applyClinicalCrudCompletenessMigration } from './migrations/clinicalCrudCompleteness.mjs';
import { applyPhase2ClinicalTraceabilityMigration } from './migrations/phase2ClinicalTraceability.mjs';

if (process.env.NODE_TEST_CONTEXT === 'child-v8') {
  assertIsolatedTestDatabaseEnvironment();
}

const databaseDirectory = path.dirname(databasePath);
if (!fs.existsSync(databaseDirectory)) {
  fs.mkdirSync(databaseDirectory, { recursive: true, mode: 0o700 });
}
if (process.platform !== 'win32') {
  fs.chmodSync(databaseDirectory, 0o700);
}

const databaseConfiguration = getDatabaseConfiguration();
export const db = createDatabase({
  path: databasePath,
  ...databaseConfiguration,
});
databaseConfiguration.key?.fill(0);
if (process.platform !== 'win32') {
  fs.chmodSync(databasePath, 0o600);
} else if (process.env.NODE_ENV === 'production'
  || process.env.CLINIQ_DATABASE_REQUIRE_PRIVATE_ACL === '1') {
  validateWindowsAcl(databaseDirectory, { strict: true });
  validateWindowsAcl(databasePath, { strict: true });
}

if (typeof db.pragma === 'function') db.pragma('foreign_keys = ON');
else db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase() {
  db.exec(`
    -- Data Sources tracking
    CREATE TABLE IF NOT EXISTS data_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status TEXT NOT NULL, -- 'Not tested', 'Connected', 'Not configured', 'Requires authorization', 'Import required', 'Imported', 'Temporarily unavailable', 'Failed validation'
      last_sync TEXT,
      last_attempt TEXT,
      records_retrieved INTEGER DEFAULT 0,
      records_validated INTEGER DEFAULT 0,
      records_rejected INTEGER DEFAULT 0,
      error_message TEXT,
      attribution TEXT,
      licensing_notes TEXT,
      source_url TEXT
    );

    -- ClinicalTrials.gov Studies
    CREATE TABLE IF NOT EXISTS clinical_trials (
      nct_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      official_title TEXT,
      status TEXT NOT NULL,
      phase TEXT,
      study_type TEXT,
      conditions_json TEXT,
      sponsor_name TEXT,
      lead_sponsor_class TEXT,
      enrollment_count INTEGER,
      enrollment_type TEXT, -- 'ESTIMATED' or 'ACTUAL'
      start_date TEXT,
      completion_date TEXT,
      primary_completion_date TEXT,
      locations_json TEXT,
      eligibility_criteria TEXT,
      primary_outcomes_json TEXT,
      secondary_outcomes_json TEXT,
      has_results INTEGER DEFAULT 0,
      raw_json TEXT,
      source_updated_at TEXT,
      source_url TEXT,
      ingested_at TEXT NOT NULL
    );

    -- CTRI Studies (India Clinical Trial Registry)
    CREATE TABLE IF NOT EXISTS ctri_trials (
      ctri_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      study_type TEXT,
      phase TEXT,
      status TEXT NOT NULL,
      sponsor_name TEXT,
      locations_json TEXT,
      registration_date TEXT,
      last_update_date TEXT,
      raw_json TEXT,
      import_source TEXT,
      ingested_at TEXT NOT NULL
    );

    -- PubMed Publications (NCBI E-utilities)
    CREATE TABLE IF NOT EXISTS publications (
      pmid TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      authors_json TEXT,
      journal TEXT,
      pub_date TEXT,
      doi TEXT,
      abstract TEXT,
      source_url TEXT,
      query_term TEXT,
      ingested_at TEXT NOT NULL
    );

    -- The Cancer Imaging Archive (TCIA) Collections
    CREATE TABLE IF NOT EXISTS imaging_collections (
      collection_id TEXT PRIMARY KEY,
      collection_name TEXT NOT NULL,
      modalities_json TEXT,
      patient_count INTEGER,
      image_count INTEGER,
      access_type TEXT,
      licensing_notes TEXT,
      source_url TEXT,
      last_sync TEXT
    );

    -- TCIA Series
    CREATE TABLE IF NOT EXISTS imaging_series (
      series_uid TEXT PRIMARY KEY,
      collection_id TEXT,
      patient_id TEXT,
      study_uid TEXT,
      modality TEXT,
      body_part_examined TEXT,
      series_description TEXT,
      image_count INTEGER,
      manufacturer TEXT,
      metadata_json TEXT,
      source_url TEXT,
      ingested_at TEXT NOT NULL
    );

    -- Authorized Clinical Participants
    CREATE TABLE IF NOT EXISTS authorized_participants (
      participant_id TEXT PRIMARY KEY,
      study_id TEXT NOT NULL,
      cohort TEXT,
      gender TEXT,
      age INTEGER,
      enrollment_date TEXT,
      status TEXT NOT NULL,
      consent_version TEXT,
      consent_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Authorized Clinical Visits
    CREATE TABLE IF NOT EXISTS authorized_visits (
      visit_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      study_id TEXT NOT NULL,
      visit_name TEXT NOT NULL,
      visit_number INTEGER,
      scheduled_date TEXT,
      completed_date TEXT,
      status TEXT NOT NULL, -- 'Scheduled', 'Completed', 'Overdue', 'Missed'
      notes TEXT,
      FOREIGN KEY (participant_id) REFERENCES authorized_participants(participant_id) ON DELETE CASCADE
    );

    -- Authorized Clinical Observations / Labs
    CREATE TABLE IF NOT EXISTS authorized_labs (
      lab_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      test_name TEXT NOT NULL,
      value REAL,
      unit TEXT,
      reference_range TEXT,
      flag TEXT, -- 'Normal', 'High', 'Low', 'Critical'
      collected_at TEXT NOT NULL,
      FOREIGN KEY (participant_id) REFERENCES authorized_participants(participant_id) ON DELETE CASCADE
    );

    -- Authorized Adverse Events (AE/SAE)
    CREATE TABLE IF NOT EXISTS authorized_adverse_events (
      ae_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      study_id TEXT NOT NULL,
      term TEXT NOT NULL,
      severity TEXT NOT NULL, -- 'Mild', 'Moderate', 'Severe'
      is_serious INTEGER NOT NULL DEFAULT 0,
      expectedness TEXT, -- 'Expected', 'Unexpected'
      outcome TEXT,
      reported_date TEXT NOT NULL,
      FOREIGN KEY (participant_id) REFERENCES authorized_participants(participant_id) ON DELETE CASCADE
    );

    -- Protocol deviations and Ayurveda formulation/batch traceability
    CREATE TABLE IF NOT EXISTS protocol_deviations (
      deviation_id TEXT PRIMARY KEY,
      study_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      visit_id TEXT,
      description TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reported_at TEXT NOT NULL,
      resolved_at TEXT,
      reported_by TEXT NOT NULL,
      evidence_reference TEXT,
      corrective_action TEXT,
      FOREIGN KEY (participant_id) REFERENCES authorized_participants(participant_id) ON DELETE CASCADE,
      FOREIGN KEY (visit_id) REFERENCES authorized_visits(visit_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ayurveda_formulations (
      formulation_id TEXT PRIMARY KEY,
      study_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      ingredients_json TEXT NOT NULL DEFAULT '[]',
      preparation_method TEXT,
      potency TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ayurveda_batches (
      batch_id TEXT PRIMARY KEY,
      formulation_id TEXT NOT NULL,
      lot_number TEXT NOT NULL,
      manufacturing_date TEXT,
      expiry_date TEXT,
      quality_certificate TEXT,
      source_ingredients_json TEXT NOT NULL DEFAULT '[]',
      storage_conditions TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      FOREIGN KEY (formulation_id) REFERENCES ayurveda_formulations(formulation_id) ON DELETE RESTRICT,
      UNIQUE (lot_number)
    );

    CREATE TABLE IF NOT EXISTS participant_dose_administrations (
      administration_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      study_id TEXT NOT NULL,
      visit_id TEXT,
      batch_id TEXT NOT NULL,
      dose TEXT,
      route TEXT,
      administered_at TEXT NOT NULL,
      administered_by TEXT,
      status TEXT NOT NULL DEFAULT 'administered',
      evidence_reference TEXT,
      FOREIGN KEY (participant_id) REFERENCES authorized_participants(participant_id) ON DELETE CASCADE,
      FOREIGN KEY (visit_id) REFERENCES authorized_visits(visit_id) ON DELETE SET NULL,
      FOREIGN KEY (batch_id) REFERENCES ayurveda_batches(batch_id) ON DELETE RESTRICT
    );

    -- EDC Forms and Schema
    CREATE TABLE IF NOT EXISTS edc_forms (
      form_id TEXT PRIMARY KEY,
      study_id TEXT NOT NULL,
      title TEXT NOT NULL,
      version TEXT NOT NULL,
      schema_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- EDC Submissions
    CREATE TABLE IF NOT EXISTS edc_submissions (
      submission_id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      responses_json TEXT NOT NULL,
      submitted_by TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      status TEXT NOT NULL, -- 'Submitted', 'Queried', 'Resolved', 'Locked'
      FOREIGN KEY (form_id) REFERENCES edc_forms(form_id) ON DELETE CASCADE
    );

    -- FHIR Imported Resources
    CREATE TABLE IF NOT EXISTS fhir_resources (
      resource_id TEXT PRIMARY KEY,
      resource_type TEXT NOT NULL,
      source_system TEXT NOT NULL,
      raw_json TEXT NOT NULL,
      validation_status TEXT NOT NULL,
      imported_at TEXT NOT NULL
    );

    -- Application audit events with per-event SHA-256 integrity hashes
    CREATE TABLE IF NOT EXISTS audit_trail (
      event_id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT,
      sha256_hash TEXT
    );

    -- Deterministic AI Data Quality Findings
    CREATE TABLE IF NOT EXISTS ai_data_quality_findings (
      finding_id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      rule_name TEXT NOT NULL,
      severity TEXT NOT NULL, -- 'critical', 'warning', 'info'
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_url TEXT,
      field_name TEXT,
      evidence TEXT NOT NULL,
      detected_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', -- 'open', 'resolved', 'dismissed'
      assigned_to TEXT,
      resolution_notes TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_history (
      sync_id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      records_retrieved INTEGER NOT NULL DEFAULT 0,
      records_inserted INTEGER NOT NULL DEFAULT 0,
      records_updated INTEGER NOT NULL DEFAULT 0,
      records_skipped INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      source_url TEXT NOT NULL
    );

    -- Users, roles, organization configuration
    CREATE TABLE IF NOT EXISTS organizations (
      organization_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      organization_id TEXT,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      password_hash TEXT,
      password_salt TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT,
      FOREIGN KEY (organization_id) REFERENCES organizations(organization_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      role_id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      is_system INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS permissions (
      permission_id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL,
      permission_id TEXT NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      PRIMARY KEY (user_id, role_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_study_access (
      user_id TEXT NOT NULL,
      study_id TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      granted_at TEXT NOT NULL,
      PRIMARY KEY (user_id, study_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_study_access_study ON user_study_access(study_id, user_id);

    CREATE TABLE IF NOT EXISTS auth_sessions (
      session_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      last_used_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auth_login_limits (
      key_hash TEXT PRIMARY KEY,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      window_started_at TEXT NOT NULL,
      locked_until TEXT
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id, expires_at);
    CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens(user_id, expires_at);

    CREATE TABLE IF NOT EXISTS research_sites (
      site_id TEXT PRIMARY KEY,
      organization_id TEXT,
      study_id TEXT,
      name TEXT NOT NULL,
      site_code TEXT,
      address_json TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      principal_investigator TEXT,
      contact_email TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (organization_id) REFERENCES organizations(organization_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS clinical_documents (
      document_id TEXT PRIMARY KEY,
      study_id TEXT,
      document_type TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      current_version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_versions (
      document_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      storage_uri TEXT,
      mime_type TEXT,
      size_bytes INTEGER,
      uploaded_by TEXT,
      uploaded_at TEXT NOT NULL,
      change_note TEXT,
      PRIMARY KEY (document_id, version),
      FOREIGN KEY (document_id) REFERENCES clinical_documents(document_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS regulatory_submissions (
      submission_id TEXT PRIMARY KEY,
      study_id TEXT,
      authority TEXT NOT NULL,
      submission_type TEXT NOT NULL,
      reference_number TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      submitted_at TEXT,
      decision_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organization_settings (
      organization_id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (organization_id) REFERENCES organizations(organization_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_trials_status_phase ON clinical_trials(status, phase);
    CREATE INDEX IF NOT EXISTS idx_trials_sponsor ON clinical_trials(sponsor_name);
    CREATE INDEX IF NOT EXISTS idx_participants_study ON authorized_participants(study_id);
    CREATE INDEX IF NOT EXISTS idx_visits_participant ON authorized_visits(participant_id);
    CREATE INDEX IF NOT EXISTS idx_visits_study ON authorized_visits(study_id);
    CREATE INDEX IF NOT EXISTS idx_labs_participant ON authorized_labs(participant_id);
    CREATE INDEX IF NOT EXISTS idx_adverse_participant ON authorized_adverse_events(participant_id);
    CREATE INDEX IF NOT EXISTS idx_protocol_deviation_study ON protocol_deviations(study_id, participant_id);
    CREATE INDEX IF NOT EXISTS idx_ayurveda_batch_formulation ON ayurveda_batches(formulation_id);
    CREATE INDEX IF NOT EXISTS idx_dose_participant ON participant_dose_administrations(participant_id, administered_at);
    CREATE INDEX IF NOT EXISTS idx_dose_visit ON participant_dose_administrations(visit_id);
    CREATE INDEX IF NOT EXISTS idx_edc_submission_form ON edc_submissions(form_id);
    CREATE INDEX IF NOT EXISTS idx_edc_submission_participant ON edc_submissions(participant_id);
    CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_trail(timestamp);
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_trail(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_sync_history_source ON sync_history(source_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_quality_status ON ai_data_quality_findings(status, detected_at);

    CREATE TRIGGER IF NOT EXISTS prevent_audit_update
    BEFORE UPDATE ON audit_trail
    BEGIN
      SELECT RAISE(ABORT, 'Audit trail entries are immutable');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
    BEFORE DELETE ON audit_trail
    BEGIN
      SELECT RAISE(ABORT, 'Audit trail entries are immutable');
    END;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  // Add provenance columns to existing databases without rebuilding or replacing records.
  const trialColumns = new Set(db.prepare('PRAGMA table_info(clinical_trials)').all().map((row) => row.name));
  if (!trialColumns.has('source_url')) {
    db.exec('ALTER TABLE clinical_trials ADD COLUMN source_url TEXT');
  }
  const seriesColumns = new Set(db.prepare('PRAGMA table_info(imaging_series)').all().map((row) => row.name));
  if (!seriesColumns.has('source_url')) {
    db.exec('ALTER TABLE imaging_series ADD COLUMN source_url TEXT');
  }
  const syncHistoryColumns = new Set(db.prepare('PRAGMA table_info(sync_history)').all().map((row) => row.name));
  if (!syncHistoryColumns.has('records_updated')) {
    db.exec('ALTER TABLE sync_history ADD COLUMN records_updated INTEGER NOT NULL DEFAULT 0');
  }
  const auditColumns = new Set(db.prepare('PRAGMA table_info(audit_trail)').all().map((row) => row.name));
  if (!auditColumns.has('previous_hash')) {
    db.exec('ALTER TABLE audit_trail ADD COLUMN previous_hash TEXT');
  }

  const tciaProvenanceMigration = 'tcia-source-provenance-v1';
  const alreadyMigrated = db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?')
    .get(tciaProvenanceMigration);
  if (!alreadyMigrated) {
    const collectionsUrl = 'https://services.cancerimagingarchive.net/nbia-api/services/v1/getCollectionValues?format=json';
    db.prepare(`
      UPDATE imaging_collections
      SET modalities_json = NULL, patient_count = NULL, image_count = NULL,
          access_type = NULL, licensing_notes = NULL, source_url = ?
    `).run(collectionsUrl);

    const updateSeries = db.prepare(`
      UPDATE imaging_series
      SET patient_id = ?, study_uid = ?, modality = ?, body_part_examined = ?,
          series_description = ?, image_count = ?, manufacturer = ?, source_url = ?
      WHERE series_uid = ?
    `);
    const legacySeries = db.prepare('SELECT series_uid, metadata_json FROM imaging_series').all();
    for (const row of legacySeries) {
      let metadata;
      try {
        metadata = JSON.parse(row.metadata_json || '{}');
      } catch (error) {
        console.warn(`Could not validate stored TCIA metadata for series ${row.series_uid}: ${error.message}`);
        continue;
      }
      if (metadata.SeriesInstanceUID !== row.series_uid || typeof metadata.Collection !== 'string') {
        console.warn(`Stored TCIA metadata did not match series identifier ${row.series_uid}; preserving its existing row.`);
        continue;
      }
      const sourceUrl = new URL('https://services.cancerimagingarchive.net/nbia-api/services/v1/getSeries');
      sourceUrl.search = new URLSearchParams({
        Collection: metadata.Collection,
        format: 'json',
      }).toString();
      const imageCount = Number(metadata.ImageCount);
      updateSeries.run(
        metadata.PatientID || null,
        metadata.StudyInstanceUID || null,
        metadata.Modality || null,
        metadata.BodyPartExamined || null,
        metadata.ProtocolName || null,
        Number.isFinite(imageCount) ? imageCount : null,
        metadata.Manufacturer || null,
        sourceUrl.toString(),
        row.series_uid,
      );
    }

    db.prepare(`
      UPDATE data_sources
      SET licensing_notes = 'Licensing terms vary by collection; verify the collection source record.'
      WHERE id = 'tcia_imaging' AND licensing_notes LIKE 'Creative Commons Attribution%'
    `).run();
    db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
      .run(tciaProvenanceMigration, new Date().toISOString());
  }

  // Initialize data sources if not present
  const count = db.prepare('SELECT COUNT(*) as count FROM data_sources').get();
  if (count.count === 0) {
    const insertSource = db.prepare(`
      INSERT INTO data_sources (
        id, name, type, endpoint, status, attribution, licensing_notes, source_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertSource.run(
      'clinicaltrials_gov',
      'ClinicalTrials.gov API v2',
      'Public Registry',
      'https://clinicaltrials.gov/api/v2',
      'Not tested',
      'U.S. National Library of Medicine (NLM) / NIH',
      'Public domain open data provided under terms of service of NLM/NIH',
      'https://clinicaltrials.gov/'
    );

    insertSource.run(
      'pubmed_ncbi',
      'PubMed / NCBI E-utilities',
      'Biomedical Literature',
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/',
      'Not tested',
      'National Center for Biotechnology Information (NCBI) / NLM',
      'Open access public API; max 3 requests/sec without API key',
      'https://pubmed.ncbi.nlm.nih.gov/'
    );

    insertSource.run(
      'tcia_imaging',
      'The Cancer Imaging Archive (TCIA)',
      'Research Medical Imaging',
      'https://services.cancerimagingarchive.net/nbia-api/services/v1/',
      'Not tested',
      'National Cancer Institute (NCI) Cancer Imaging Program',
      'Creative Commons Attribution (CC BY 3.0 / 4.0) depending on collection',
      'https://www.cancerimagingarchive.net/'
    );

    insertSource.run(
      'ctri_india',
      'Clinical Trials Registry - India (CTRI)',
      'National Registry',
      'https://www.ctri.nic.in/',
      'Import required',
      'ICMR-National Institute of Medical Statistics (NIMS)',
      'Public registry dataset; requires authorized export or structured ingestion',
      'https://www.ctri.nic.in/'
    );

    insertSource.run(
      'authorized_clinical_site',
      'Authorized Research Site Import',
      'Participant Clinical Records',
      'Not configured',
      'Not configured',
      'Hospital / Research Site Partner Network',
      'Restricted data; no research-site integration is configured.',
      'Internal Clinical Gateway'
    );

    insertSource.run(
      'fhir_r4_import',
      'FHIR R4 JSON Import',
      'Clinical Data Standard',
      'FHIR R4 resource import; structural validation only.',
      'Import required',
      'HL7 Fast Healthcare Interoperability Resources (FHIR)',
      'HL7 FHIR R4 specification; no US Core or clinical research profile validator is configured.',
      'https://hl7.org/fhir/R4/'
    );

    insertSource.run(
      'edc_cdisc_engine',
      'CDISC ODM & EDC Electronic Capture',
      'Regulatory Clinical Standard',
      'CDISC ODM v1.3.2 / SDTM Engine',
      'Not configured',
      'Clinical Data Interchange Standards Consortium (CDISC)',
      'No EDC or CDISC connector is configured.',
      'https://www.cdisc.org/'
    );
  }

  const trialSourceUrlMigration = 'clinical-trial-source-url-v1';
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?').get(trialSourceUrlMigration)) {
    const updateTrialUrl = db.prepare(`
      UPDATE clinical_trials
      SET source_url = ?
      WHERE nct_id = ? AND source_url IS NULL
    `);
    for (const trial of db.prepare('SELECT nct_id FROM clinical_trials').all()) {
      if (/^NCT\d{8}$/.test(trial.nct_id)) {
        updateTrialUrl.run(`https://clinicaltrials.gov/study/${trial.nct_id}`, trial.nct_id);
      }
    }
    db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
      .run(trialSourceUrlMigration, new Date().toISOString());
  }

  const sourceDescriptionMigration = 'truthful-source-capabilities-v1';
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?').get(sourceDescriptionMigration)) {
    db.prepare(`
      UPDATE data_sources
      SET name = 'Authorized Research Site Import',
          endpoint = 'Not configured',
          status = 'Not configured',
          licensing_notes = 'Restricted data; no research-site integration is configured.'
      WHERE id = 'authorized_clinical_site' AND records_retrieved = 0 AND last_sync IS NULL
    `).run();
    db.prepare(`
      UPDATE data_sources
      SET name = 'FHIR R4 JSON Import',
          endpoint = 'FHIR R4 resource import; structural validation only.',
          licensing_notes = 'HL7 FHIR R4 specification; no US Core or clinical research profile validator is configured.'
      WHERE id = 'fhir_r4_import' AND records_retrieved = 0 AND last_sync IS NULL
    `).run();
    db.prepare(`
      UPDATE data_sources
      SET licensing_notes = 'No EDC or CDISC connector is configured.'
      WHERE id = 'edc_cdisc_engine' AND records_retrieved = 0 AND last_sync IS NULL
    `).run();
    db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
      .run(sourceDescriptionMigration, new Date().toISOString());
  }

  // These rows describe import capabilities, not live connections.
  db.prepare(`
    UPDATE data_sources SET status = 'Import required'
    WHERE id = 'fhir_r4_import' AND last_sync IS NULL AND records_retrieved = 0
  `).run();
  db.prepare(`
    UPDATE data_sources SET status = 'Not configured'
    WHERE id = 'edc_cdisc_engine' AND last_sync IS NULL AND records_retrieved = 0
  `).run();

  // Seed system role and permission definitions; user assignments remain database-backed.
  const roleRows = [
    ['ROLE-ADMIN', 'Administrator', 'Full system administration', 1],
    ['ROLE-CLINICAL', 'Clinical Data Manager', 'Clinical and participant data operations', 1],
    ['ROLE-SAFETY', 'Safety Reviewer', 'Adverse event and safety review', 1],
    ['ROLE-VIEWER', 'Viewer', 'Read-only platform access', 1],
    ['ROLE-RESEARCHER', 'Researcher', 'Read and manage research workspace records', 1],
    ['ROLE-INVESTIGATOR', 'Investigator', 'Research and authorized clinical record access', 1],
    ['ROLE-DATA-MANAGER', 'Data Manager', 'Manage and review authorized clinical data', 1],
  ];
  const insertRole = db.prepare(`
    INSERT INTO roles (role_id, name, description, is_system)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(role_id) DO UPDATE SET name = excluded.name, description = excluded.description
  `);
  for (const role of roleRows) insertRole.run(...role);

  const permissions = [
    ['PERM-READ', 'read', 'Read platform records'],
    ['PERM-WRITE', 'write', 'Create and update operational records'],
    ['PERM-CLINICAL', 'clinical.readwrite', 'Access authorized participant records'],
    ['PERM-ADMIN', 'admin', 'Manage users, roles, and organization settings'],
  ];
  const insertPermission = db.prepare(`
    INSERT INTO permissions (permission_id, name, description)
    VALUES (?, ?, ?)
    ON CONFLICT(permission_id) DO UPDATE SET name = excluded.name, description = excluded.description
  `);
  for (const permission of permissions) insertPermission.run(...permission);

  const grants = [
    ['ROLE-ADMIN', 'PERM-READ'], ['ROLE-ADMIN', 'PERM-WRITE'],
    ['ROLE-ADMIN', 'PERM-CLINICAL'], ['ROLE-ADMIN', 'PERM-ADMIN'],
    ['ROLE-CLINICAL', 'PERM-READ'], ['ROLE-CLINICAL', 'PERM-WRITE'],
    ['ROLE-CLINICAL', 'PERM-CLINICAL'],
    ['ROLE-SAFETY', 'PERM-READ'], ['ROLE-SAFETY', 'PERM-WRITE'],
    ['ROLE-SAFETY', 'PERM-CLINICAL'],
    ['ROLE-VIEWER', 'PERM-READ'],
    ['ROLE-RESEARCHER', 'PERM-READ'], ['ROLE-RESEARCHER', 'PERM-WRITE'],
    ['ROLE-INVESTIGATOR', 'PERM-READ'], ['ROLE-INVESTIGATOR', 'PERM-WRITE'],
    ['ROLE-INVESTIGATOR', 'PERM-CLINICAL'],
    ['ROLE-DATA-MANAGER', 'PERM-READ'], ['ROLE-DATA-MANAGER', 'PERM-WRITE'],
    ['ROLE-DATA-MANAGER', 'PERM-CLINICAL'],
  ];
  const insertGrant = db.prepare(`
    INSERT INTO role_permissions (role_id, permission_id)
    VALUES (?, ?) ON CONFLICT DO NOTHING
  `);
  for (const grant of grants) insertGrant.run(...grant);

  applyConsentLifecycleMigration(db);
  applyClinicalCrudCompletenessMigration(db);
  applyPhase2ClinicalTraceabilityMigration(db);
}

initDatabase();

export function closeDatabase() {
  if (typeof db.close === 'function' && (db.isOpen !== false) && (db.open !== false)) {
    db.close();
  }
}
