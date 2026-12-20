export function applyConsentLifecycleMigration(db) {
  const consentMigrationId = 'participant-consent-lifecycle-v1';
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?').get(consentMigrationId)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_authorized_participants_scope_key
          ON authorized_participants(participant_id, study_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_clinical_documents_scope_key
          ON clinical_documents(document_id, study_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_document_versions_integrity_key
          ON document_versions(document_id, version, content_hash);
      `);
      const scopedPermissions = [
        ['PERM-CONSENT-READ', 'consent.read', 'Read study-scoped consent records and history'],
        ['PERM-CONSENT-RECORD', 'consent.record', 'Record explicit participant consent'],
        ['PERM-CONSENT-WITHDRAW', 'consent.withdraw', 'Record participant consent withdrawal'],
        ['PERM-CONSENT-VERSION-MANAGE', 'consent.version.manage', 'Manage study consent versions and requirements'],
        ['PERM-CONSENT-VERSION-APPROVE', 'consent.version.approve', 'Approve study consent versions'],
        ['PERM-CONSENT-CORRECT', 'consent.correct', 'Correct non-decision consent metadata'],
        ['PERM-FHIR-IMPORT-RESEARCH', 'fhir.import.research', 'Import authorized research FHIR resources'],
        ['PERM-FHIR-IMPORT-SAFETY', 'fhir.import.safety', 'Import authorized safety FHIR resources'],
        ['PERM-FHIR-IMPORT-HISTORICAL', 'fhir.import.historical', 'Import authorized historical FHIR resources'],
        ['PERM-FHIR-AUTHORIZATION-MANAGE', 'fhir.authorization.manage', 'Manage and verify study FHIR authorizations'],
      ];
      const insertScopedPermission = db.prepare(`
        INSERT INTO permissions (permission_id, name, description)
        VALUES (?, ?, ?)
        ON CONFLICT(permission_id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description
      `);
      for (const permission of scopedPermissions) insertScopedPermission.run(...permission);

      db.exec(`
        CREATE TABLE IF NOT EXISTS user_study_scoped_permissions (
          user_id TEXT NOT NULL,
          study_id TEXT NOT NULL,
          permission_id TEXT NOT NULL,
          granted_by TEXT NOT NULL,
          granted_at TEXT NOT NULL,
          PRIMARY KEY (user_id, study_id, permission_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
          FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_user_study_scoped_permissions_study
          ON user_study_scoped_permissions(study_id, permission_id, user_id);

        CREATE TABLE IF NOT EXISTS study_consent_types (
          study_id TEXT NOT NULL,
          consent_type TEXT NOT NULL,
          protocol_reference TEXT NOT NULL,
          confirmed_by TEXT NOT NULL,
          confirmed_at TEXT NOT NULL,
          current_document_version_id TEXT,
          PRIMARY KEY (study_id, consent_type),
          FOREIGN KEY (current_document_version_id, study_id, consent_type)
            REFERENCES study_consent_versions(document_version_id, study_id, consent_type) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS study_consent_versions (
          document_version_id TEXT PRIMARY KEY,
          study_id TEXT NOT NULL,
          consent_type TEXT NOT NULL,
          document_id TEXT NOT NULL,
          document_version INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
            CHECK (approval_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
          managed_by TEXT NOT NULL,
          managed_at TEXT NOT NULL,
          UNIQUE (study_id, consent_type, document_id, document_version),
          UNIQUE (document_version_id, study_id),
          UNIQUE (document_version_id, study_id, consent_type),
          UNIQUE (document_version_id, study_id, document_id, document_version, content_hash),
          FOREIGN KEY (study_id, consent_type)
            REFERENCES study_consent_types(study_id, consent_type) ON DELETE RESTRICT,
          FOREIGN KEY (document_id, study_id)
            REFERENCES clinical_documents(document_id, study_id) ON DELETE RESTRICT,
          FOREIGN KEY (document_id, document_version, content_hash)
            REFERENCES document_versions(document_id, version, content_hash) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS study_consent_requirements (
          study_id TEXT NOT NULL,
          operation TEXT NOT NULL CHECK (operation IN ('VISIT_CREATE', 'LAB_CREATE', 'EDC_SUBMISSION')),
          consent_type TEXT NOT NULL,
          protocol_reference TEXT NOT NULL,
          confirmed_by TEXT NOT NULL,
          confirmed_at TEXT NOT NULL,
          PRIMARY KEY (study_id, operation),
          FOREIGN KEY (study_id, consent_type)
            REFERENCES study_consent_types(study_id, consent_type) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS consent_version_approvals (
          approval_id TEXT PRIMARY KEY,
          study_id TEXT NOT NULL,
          document_id TEXT NOT NULL,
          document_version_id TEXT NOT NULL,
          document_version INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          approved_by TEXT NOT NULL,
          approved_at TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status = 'APPROVED'),
          UNIQUE (study_id, document_version_id),
          FOREIGN KEY (document_version_id, study_id, document_id, document_version, content_hash)
            REFERENCES study_consent_versions(
              document_version_id, study_id, document_id, document_version, content_hash
            ) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS consent_version_events (
          event_id TEXT PRIMARY KEY,
          study_id TEXT NOT NULL,
          document_version_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
          actor_id TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          reason TEXT,
          FOREIGN KEY (document_version_id, study_id)
            REFERENCES study_consent_versions(document_version_id, study_id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS consent_reconsent_determinations (
          determination_id TEXT PRIMARY KEY,
          study_id TEXT NOT NULL,
          consent_type TEXT NOT NULL,
          consent_document_id TEXT NOT NULL,
          previous_document_version_id TEXT NOT NULL,
          new_document_version_id TEXT NOT NULL,
          requires_reconsent INTEGER NOT NULL CHECK (requires_reconsent IN (0, 1)),
          reason TEXT NOT NULL,
          supporting_reference TEXT,
          decided_by TEXT NOT NULL,
          decided_at TEXT NOT NULL,
          UNIQUE (study_id, previous_document_version_id, new_document_version_id),
          FOREIGN KEY (study_id, consent_type)
            REFERENCES study_consent_types(study_id, consent_type) ON DELETE RESTRICT,
          FOREIGN KEY (previous_document_version_id)
            REFERENCES study_consent_versions(document_version_id) ON DELETE RESTRICT,
          FOREIGN KEY (new_document_version_id)
            REFERENCES study_consent_versions(document_version_id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS participant_consents (
          consent_id TEXT PRIMARY KEY,
          participant_id TEXT NOT NULL,
          study_id TEXT NOT NULL,
          consent_type TEXT NOT NULL,
          document_version_id TEXT NOT NULL,
          previous_consent_id TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (consent_id, participant_id, study_id, consent_type),
          FOREIGN KEY (participant_id, study_id)
            REFERENCES authorized_participants(participant_id, study_id) ON DELETE RESTRICT,
          FOREIGN KEY (document_version_id, study_id, consent_type)
            REFERENCES study_consent_versions(document_version_id, study_id, consent_type) ON DELETE RESTRICT,
          FOREIGN KEY (previous_consent_id, participant_id, study_id, consent_type)
            REFERENCES participant_consents(consent_id, participant_id, study_id, consent_type) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_participant_consents_scope
          ON participant_consents(study_id, participant_id, consent_type, created_at);

        CREATE TABLE IF NOT EXISTS participant_consent_current (
          participant_id TEXT NOT NULL,
          study_id TEXT NOT NULL,
          consent_type TEXT NOT NULL,
          consent_id TEXT NOT NULL UNIQUE,
          PRIMARY KEY (participant_id, study_id, consent_type),
          FOREIGN KEY (participant_id, study_id)
            REFERENCES authorized_participants(participant_id, study_id) ON DELETE RESTRICT,
          FOREIGN KEY (consent_id, participant_id, study_id, consent_type)
            REFERENCES participant_consents(consent_id, participant_id, study_id, consent_type) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS participant_consent_events (
          event_id TEXT PRIMARY KEY,
          consent_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          from_status TEXT,
          to_status TEXT NOT NULL
            CHECK (to_status IN ('PENDING', 'CONSENTED', 'WITHDRAWN', 'RECONSENT_REQUIRED')),
          actor_id TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          evidence_reference TEXT,
          reason TEXT,
          details_json TEXT NOT NULL DEFAULT '{}',
          FOREIGN KEY (consent_id)
            REFERENCES participant_consents(consent_id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_participant_consent_events_history
          ON participant_consent_events(consent_id, occurred_at);

        CREATE TABLE IF NOT EXISTS consent_metadata_corrections (
          correction_id TEXT PRIMARY KEY,
          consent_id TEXT NOT NULL,
          field_name TEXT NOT NULL CHECK (field_name IN ('metadata_json')),
          old_value TEXT NOT NULL,
          new_value TEXT NOT NULL,
          reason TEXT NOT NULL,
          corrected_by TEXT NOT NULL,
          corrected_at TEXT NOT NULL,
          FOREIGN KEY (consent_id)
            REFERENCES participant_consents(consent_id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS study_fhir_authorizations (
          authorization_id TEXT PRIMARY KEY,
          study_id TEXT NOT NULL,
          source_system TEXT NOT NULL,
          source_identity TEXT NOT NULL,
          purpose TEXT NOT NULL CHECK (purpose IN ('RESEARCH', 'SAFETY_REPORTING', 'HISTORICAL_RECORD')),
          legal_basis_reference TEXT NOT NULL,
          issuing_authority TEXT NOT NULL,
          supporting_reference TEXT NOT NULL,
          resource_types_json TEXT NOT NULL,
          operations_json TEXT NOT NULL,
          data_classification TEXT NOT NULL
            CHECK (data_classification IN ('RESEARCH', 'SAFETY_REPORTING', 'HISTORICAL_RECORD')),
          effective_from TEXT NOT NULL,
          effective_to TEXT,
          status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION'
            CHECK (status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REVOKED')),
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          verified_by TEXT,
          verified_at TEXT,
          revoked_by TEXT,
          revoked_at TEXT,
          revoked_reason TEXT,
          UNIQUE (authorization_id, study_id, purpose, data_classification, source_identity)
        );

        CREATE INDEX IF NOT EXISTS idx_study_fhir_authorizations_scope
          ON study_fhir_authorizations(study_id, source_system, purpose, status);

        CREATE TABLE IF NOT EXISTS study_fhir_authorization_events (
          event_id TEXT PRIMARY KEY,
          authorization_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          status TEXT NOT NULL
            CHECK (status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REVOKED')),
          actor_id TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          reason TEXT,
          FOREIGN KEY (authorization_id)
            REFERENCES study_fhir_authorizations(authorization_id) ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS fhir_resource_authorizations (
          resource_id TEXT PRIMARY KEY,
          authorization_id TEXT NOT NULL,
          study_id TEXT NOT NULL,
          purpose TEXT NOT NULL CHECK (purpose IN ('RESEARCH', 'SAFETY_REPORTING', 'HISTORICAL_RECORD')),
          data_classification TEXT NOT NULL
            CHECK (data_classification IN ('RESEARCH', 'SAFETY_REPORTING', 'HISTORICAL_RECORD')),
          source_identity TEXT NOT NULL,
          imported_by TEXT NOT NULL,
          operation TEXT NOT NULL,
          imported_at TEXT NOT NULL,
          FOREIGN KEY (resource_id)
            REFERENCES fhir_resources(resource_id) ON DELETE RESTRICT,
          FOREIGN KEY (
            authorization_id, study_id, purpose, data_classification, source_identity
          ) REFERENCES study_fhir_authorizations(
            authorization_id, study_id, purpose, data_classification, source_identity
          ) ON DELETE RESTRICT
        );

        CREATE TRIGGER IF NOT EXISTS prevent_consent_event_update
        BEFORE UPDATE ON participant_consent_events
        BEGIN
          SELECT RAISE(ABORT, 'Consent events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_event_delete
        BEFORE DELETE ON participant_consent_events
        BEGIN
          SELECT RAISE(ABORT, 'Consent events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_version_event_update
        BEFORE UPDATE ON consent_version_events
        BEGIN
          SELECT RAISE(ABORT, 'Consent version events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_version_event_delete
        BEFORE DELETE ON consent_version_events
        BEGIN
          SELECT RAISE(ABORT, 'Consent version events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_determination_update
        BEFORE UPDATE ON consent_reconsent_determinations
        BEGIN
          SELECT RAISE(ABORT, 'Reconsent determinations are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_determination_delete
        BEFORE DELETE ON consent_reconsent_determinations
        BEGIN
          SELECT RAISE(ABORT, 'Reconsent determinations are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_approval_update
        BEFORE UPDATE ON consent_version_approvals
        BEGIN
          SELECT RAISE(ABORT, 'Consent version approvals are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_version_delete
        BEFORE DELETE ON study_consent_versions
        BEGIN
          SELECT RAISE(ABORT, 'Consent versions are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_consent_type_identity_update
        BEFORE UPDATE ON study_consent_types
        WHEN OLD.study_id IS NOT NEW.study_id
          OR OLD.consent_type IS NOT NEW.consent_type
          OR OLD.protocol_reference IS NOT NEW.protocol_reference
          OR OLD.confirmed_by IS NOT NEW.confirmed_by
          OR OLD.confirmed_at IS NOT NEW.confirmed_at
        BEGIN
          SELECT RAISE(ABORT, 'Study consent type confirmation is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_consent_type_delete
        BEFORE DELETE ON study_consent_types
        BEGIN
          SELECT RAISE(ABORT, 'Study consent type confirmations are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_version_identity_update
        BEFORE UPDATE ON study_consent_versions
        WHEN OLD.document_version_id IS NOT NEW.document_version_id
          OR OLD.study_id IS NOT NEW.study_id
          OR OLD.consent_type IS NOT NEW.consent_type
          OR OLD.document_id IS NOT NEW.document_id
          OR OLD.document_version IS NOT NEW.document_version
          OR OLD.content_hash IS NOT NEW.content_hash
          OR OLD.managed_by IS NOT NEW.managed_by
          OR OLD.managed_at IS NOT NEW.managed_at
        BEGIN
          SELECT RAISE(ABORT, 'Consent version identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_participant_consent_identity_update
        BEFORE UPDATE ON participant_consents
        WHEN OLD.consent_id IS NOT NEW.consent_id
          OR OLD.participant_id IS NOT NEW.participant_id
          OR OLD.study_id IS NOT NEW.study_id
          OR OLD.consent_type IS NOT NEW.consent_type
          OR OLD.document_version_id IS NOT NEW.document_version_id
          OR OLD.previous_consent_id IS NOT NEW.previous_consent_id
          OR OLD.created_by IS NOT NEW.created_by
          OR OLD.created_at IS NOT NEW.created_at
        BEGIN
          SELECT RAISE(ABORT, 'Consent record identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_participant_consent_delete
        BEFORE DELETE ON participant_consents
        BEGIN
          SELECT RAISE(ABORT, 'Consent records are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_consent_approval_delete
        BEFORE DELETE ON consent_version_approvals
        BEGIN
          SELECT RAISE(ABORT, 'Consent version approvals are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_fhir_authorization_event_update
        BEFORE UPDATE ON study_fhir_authorization_events
        BEGIN
          SELECT RAISE(ABORT, 'FHIR authorization events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_fhir_authorization_event_delete
        BEFORE DELETE ON study_fhir_authorization_events
        BEGIN
          SELECT RAISE(ABORT, 'FHIR authorization events are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_fhir_resource_authorization_update
        BEFORE UPDATE ON fhir_resource_authorizations
        BEGIN
          SELECT RAISE(ABORT, 'FHIR resource authorization records are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_fhir_resource_authorization_delete
        BEFORE DELETE ON fhir_resource_authorizations
        BEGIN
          SELECT RAISE(ABORT, 'FHIR resource authorization records are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_fhir_authorization_identity_update
        BEFORE UPDATE ON study_fhir_authorizations
        WHEN OLD.authorization_id IS NOT NEW.authorization_id
          OR OLD.study_id IS NOT NEW.study_id
          OR OLD.source_system IS NOT NEW.source_system
          OR OLD.source_identity IS NOT NEW.source_identity
          OR OLD.purpose IS NOT NEW.purpose
          OR OLD.legal_basis_reference IS NOT NEW.legal_basis_reference
          OR OLD.issuing_authority IS NOT NEW.issuing_authority
          OR OLD.supporting_reference IS NOT NEW.supporting_reference
          OR OLD.resource_types_json IS NOT NEW.resource_types_json
          OR OLD.operations_json IS NOT NEW.operations_json
          OR OLD.data_classification IS NOT NEW.data_classification
          OR OLD.effective_from IS NOT NEW.effective_from
          OR OLD.effective_to IS NOT NEW.effective_to
          OR OLD.created_by IS NOT NEW.created_by
          OR OLD.created_at IS NOT NEW.created_at
        BEGIN
          SELECT RAISE(ABORT, 'FHIR authorization scope and evidence are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_fhir_authorization_delete
        BEFORE DELETE ON study_fhir_authorizations
        BEGIN
          SELECT RAISE(ABORT, 'FHIR authorizations are immutable');
        END;
      `);
      db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
        .run(consentMigrationId, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const scopedPermissionApprovalMigrationId = 'study-scoped-permission-approval-v1';
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE migration_id = ?')
    .get(scopedPermissionApprovalMigrationId)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS study_scoped_permission_requests (
          request_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          study_id TEXT NOT NULL,
          requested_by TEXT NOT NULL,
          requested_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING'
            CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
          decided_by TEXT,
          decided_at TEXT,
          decision_reason TEXT,
          CHECK (
            (status = 'PENDING' AND decided_by IS NULL AND decided_at IS NULL)
            OR (status <> 'PENDING' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
          ),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
          FOREIGN KEY (requested_by) REFERENCES users(user_id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_study_permission_requests_pending
          ON study_scoped_permission_requests(status, study_id, requested_at);

        CREATE UNIQUE INDEX IF NOT EXISTS idx_study_permission_request_pending_scope
          ON study_scoped_permission_requests(user_id, study_id)
          WHERE status = 'PENDING';

        CREATE TABLE IF NOT EXISTS study_scoped_permission_request_items (
          request_id TEXT NOT NULL,
          permission_id TEXT NOT NULL,
          permission_name TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('GRANT', 'REVOKE')),
          PRIMARY KEY (request_id, permission_id),
          FOREIGN KEY (request_id)
            REFERENCES study_scoped_permission_requests(request_id) ON DELETE RESTRICT,
          FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_study_permission_request_items_request
          ON study_scoped_permission_request_items(request_id, action, permission_name);

        CREATE TRIGGER IF NOT EXISTS prevent_study_permission_request_delete
        BEFORE DELETE ON study_scoped_permission_requests
        BEGIN
          SELECT RAISE(ABORT, 'Study permission requests are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_permission_request_identity_update
        BEFORE UPDATE ON study_scoped_permission_requests
        WHEN OLD.request_id IS NOT NEW.request_id
          OR OLD.user_id IS NOT NEW.user_id
          OR OLD.study_id IS NOT NEW.study_id
          OR OLD.requested_by IS NOT NEW.requested_by
          OR OLD.requested_at IS NOT NEW.requested_at
          OR OLD.status <> 'PENDING'
          OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'CANCELLED')
        BEGIN
          SELECT RAISE(ABORT, 'Study permission request identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_permission_request_item_update
        BEFORE UPDATE ON study_scoped_permission_request_items
        BEGIN
          SELECT RAISE(ABORT, 'Study permission request items are immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS prevent_study_permission_request_item_delete
        BEFORE DELETE ON study_scoped_permission_request_items
        BEGIN
          SELECT RAISE(ABORT, 'Study permission request items are immutable');
        END;
      `);
      db.prepare('INSERT INTO schema_migrations (migration_id, applied_at) VALUES (?, ?)')
        .run(scopedPermissionApprovalMigrationId, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
