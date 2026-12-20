export function applyClinicalCrudCompletenessMigration(db) {
  const migrationId = 'clinical-crud-completeness-v1';
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?').get(migrationId)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS visit_amendments (
          amendment_id TEXT PRIMARY KEY,
          visit_id TEXT NOT NULL,
          field_name TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (visit_id) REFERENCES authorized_visits(visit_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_visit_amendments_visit ON visit_amendments(visit_id, corrected_at);

        CREATE TABLE IF NOT EXISTS lab_amendments (
          amendment_id TEXT PRIMARY KEY,
          lab_id TEXT NOT NULL,
          field_name TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (lab_id) REFERENCES authorized_labs(lab_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_lab_amendments_lab ON lab_amendments(lab_id, corrected_at);

        CREATE TABLE IF NOT EXISTS adverse_event_amendments (
          amendment_id TEXT PRIMARY KEY,
          ae_id TEXT NOT NULL,
          field_name TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (ae_id) REFERENCES authorized_adverse_events(ae_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_adverse_event_amendments_ae ON adverse_event_amendments(ae_id, corrected_at);

        CREATE TABLE IF NOT EXISTS edc_submission_amendments (
          amendment_id TEXT PRIMARY KEY,
          submission_id TEXT NOT NULL,
          field_name TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (submission_id) REFERENCES edc_submissions(submission_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_edc_submission_amendments_submission ON edc_submission_amendments(submission_id, corrected_at);

        CREATE TABLE IF NOT EXISTS regulatory_submission_amendments (
          amendment_id TEXT PRIMARY KEY,
          submission_id TEXT NOT NULL,
          field_name TEXT NOT NULL,
          old_value TEXT,
          new_value TEXT,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (submission_id) REFERENCES regulatory_submissions(submission_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_regulatory_submission_amendments_submission ON regulatory_submission_amendments(submission_id, corrected_at);

        CREATE TABLE IF NOT EXISTS regulatory_submission_status_history (
          history_id TEXT PRIMARY KEY,
          submission_id TEXT NOT NULL,
          from_status TEXT,
          to_status TEXT NOT NULL,
          reason TEXT NOT NULL,
          changed_by TEXT NOT NULL,
          changed_at TEXT NOT NULL,
          FOREIGN KEY (submission_id) REFERENCES regulatory_submissions(submission_id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_regulatory_submission_status_history_submission ON regulatory_submission_status_history(submission_id, changed_at);
      `);

      // Indexes for verified query patterns on list endpoints.
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_authorized_participants_study_status ON authorized_participants(study_id, status);
        CREATE INDEX IF NOT EXISTS idx_authorized_visits_study_participant ON authorized_visits(study_id, participant_id);
        CREATE INDEX IF NOT EXISTS idx_authorized_labs_study_participant ON authorized_labs(participant_id, collected_at);
        CREATE INDEX IF NOT EXISTS idx_authorized_adverse_study_participant ON authorized_adverse_events(study_id, participant_id);
        CREATE INDEX IF NOT EXISTS idx_edc_forms_study ON edc_forms(study_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_edc_submissions_study_participant ON edc_submissions(participant_id, submitted_at);
        CREATE INDEX IF NOT EXISTS idx_clinical_documents_study_updated ON clinical_documents(study_id, updated_at);
        CREATE INDEX IF NOT EXISTS idx_regulatory_submissions_study_updated ON regulatory_submissions(study_id, updated_at);
        CREATE INDEX IF NOT EXISTS idx_research_sites_study ON research_sites(study_id, name);
      `);

      // Triggers to protect amendment history immutability.
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS prevent_visit_amendment_update
        BEFORE UPDATE ON visit_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Visit amendments are immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_visit_amendment_delete
        BEFORE DELETE ON visit_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Visit amendments are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_lab_amendment_update
        BEFORE UPDATE ON lab_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Lab amendments are immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_lab_amendment_delete
        BEFORE DELETE ON lab_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Lab amendments are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_adverse_event_amendment_update
        BEFORE UPDATE ON adverse_event_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Adverse event amendments are immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_adverse_event_amendment_delete
        BEFORE DELETE ON adverse_event_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Adverse event amendments are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_edc_submission_amendment_update
        BEFORE UPDATE ON edc_submission_amendments
        BEGIN
          SELECT RAISE(ABORT, 'EDC submission amendments are immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_edc_submission_amendment_delete
        BEFORE DELETE ON edc_submission_amendments
        BEGIN
          SELECT RAISE(ABORT, 'EDC submission amendments are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_regulatory_submission_amendment_update
        BEFORE UPDATE ON regulatory_submission_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Regulatory submission amendments are immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_regulatory_submission_amendment_delete
        BEFORE DELETE ON regulatory_submission_amendments
        BEGIN
          SELECT RAISE(ABORT, 'Regulatory submission amendments are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_regulatory_submission_status_history_update
        BEFORE UPDATE ON regulatory_submission_status_history
        BEGIN
          SELECT RAISE(ABORT, 'Regulatory submission status history is immutable');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_regulatory_submission_status_history_delete
        BEFORE DELETE ON regulatory_submission_status_history
        BEGIN
          SELECT RAISE(ABORT, 'Regulatory submission status history is immutable');
        END;
      `);

      db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
        .run(migrationId, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}