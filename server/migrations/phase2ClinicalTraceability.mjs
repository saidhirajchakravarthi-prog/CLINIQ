export function applyPhase2ClinicalTraceabilityMigration(db) {
  const migrationId = 'phase2-clinical-traceability-v1';
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?').get(migrationId)) return;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS adverse_event_followups (
        followup_id TEXT PRIMARY KEY,
        ae_id TEXT NOT NULL,
        followup_at TEXT NOT NULL,
        followup_by TEXT NOT NULL,
        outcome TEXT,
        notes TEXT,
        evidence_reference TEXT,
        FOREIGN KEY (ae_id) REFERENCES authorized_adverse_events(ae_id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS protocol_deviation_resolutions (
        resolution_id TEXT PRIMARY KEY,
        deviation_id TEXT NOT NULL,
        resolved_at TEXT NOT NULL,
        resolved_by TEXT NOT NULL,
        resolution_status TEXT NOT NULL,
        corrective_action TEXT NOT NULL,
        evidence_reference TEXT,
        FOREIGN KEY (deviation_id) REFERENCES protocol_deviations(deviation_id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS ayurveda_ingredient_provenance (
        provenance_id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        ingredient_name TEXT NOT NULL,
        supplier_name TEXT,
        source_location TEXT,
        traceability_id TEXT,
        certificate_reference TEXT,
        recorded_at TEXT NOT NULL,
        FOREIGN KEY (batch_id) REFERENCES ayurveda_batches(batch_id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS ayurveda_batch_quality_events (
        quality_event_id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        evidence_reference TEXT,
        recorded_by TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (batch_id) REFERENCES ayurveda_batches(batch_id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS ndct_trials (
        ndct_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        study_type TEXT,
        phase TEXT,
        status TEXT NOT NULL,
        sponsor_name TEXT,
        locations_json TEXT NOT NULL DEFAULT '[]',
        registration_date TEXT,
        last_update_date TEXT,
        raw_json TEXT NOT NULL,
        import_source TEXT,
        ingested_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_adverse_followup_ae ON adverse_event_followups(ae_id, followup_at);
      CREATE INDEX IF NOT EXISTS idx_protocol_resolution_deviation ON protocol_deviation_resolutions(deviation_id, resolved_at);
      CREATE INDEX IF NOT EXISTS idx_ayurveda_provenance_batch ON ayurveda_ingredient_provenance(batch_id);
      CREATE INDEX IF NOT EXISTS idx_ayurveda_quality_batch ON ayurveda_batch_quality_events(batch_id, recorded_at);
      CREATE INDEX IF NOT EXISTS idx_ndct_status ON ndct_trials(status, registration_date);

      CREATE TRIGGER IF NOT EXISTS prevent_adverse_followup_update
      BEFORE UPDATE ON adverse_event_followups
      BEGIN SELECT RAISE(ABORT, 'Adverse-event follow-ups are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS prevent_adverse_followup_delete
      BEFORE DELETE ON adverse_event_followups
      BEGIN SELECT RAISE(ABORT, 'Adverse-event follow-ups are immutable'); END;

      CREATE TRIGGER IF NOT EXISTS prevent_protocol_resolution_update
      BEFORE UPDATE ON protocol_deviation_resolutions
      BEGIN SELECT RAISE(ABORT, 'Protocol deviation resolutions are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS prevent_protocol_resolution_delete
      BEFORE DELETE ON protocol_deviation_resolutions
      BEGIN SELECT RAISE(ABORT, 'Protocol deviation resolutions are immutable'); END;

      CREATE TRIGGER IF NOT EXISTS prevent_ingredient_provenance_update
      BEFORE UPDATE ON ayurveda_ingredient_provenance
      BEGIN SELECT RAISE(ABORT, 'Ingredient provenance records are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS prevent_ingredient_provenance_delete
      BEFORE DELETE ON ayurveda_ingredient_provenance
      BEGIN SELECT RAISE(ABORT, 'Ingredient provenance records are immutable'); END;

      CREATE TRIGGER IF NOT EXISTS prevent_batch_quality_update
      BEFORE UPDATE ON ayurveda_batch_quality_events
      BEGIN SELECT RAISE(ABORT, 'Batch quality events are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS prevent_batch_quality_delete
      BEFORE DELETE ON ayurveda_batch_quality_events
      BEGIN SELECT RAISE(ABORT, 'Batch quality events are immutable'); END;
    `);
    db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
      .run(migrationId, new Date().toISOString());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
