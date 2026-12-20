import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase, SQLCIPHER_V4 } from '../database-provider.mjs';
import { applyConsentLifecycleMigration } from '../migrations/participantConsentLifecycle.mjs';
import {
  collectMigrationPreflight,
  compareMigrationDatabases,
} from '../services/migration.mjs';

async function createTempDirectory() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'cliniq-migration-test-'));
}

function initializeFixture(database) {
  database.exec(`
    CREATE TABLE schema_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE audit_trail (
      event_id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      sha256_hash TEXT NOT NULL,
      previous_hash TEXT
    );
    CREATE TABLE parent (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE child (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES parent(id)
    );
    INSERT INTO schema_migrations VALUES ('test-migration-v1', '2026-12-06T00:00:00.000Z');
    INSERT INTO parent VALUES ('synthetic-parent', 'synthetic');
    INSERT INTO child VALUES ('synthetic-child', 'synthetic-parent');
  `);
  database.prepare(`
    INSERT INTO audit_trail (
      event_id, timestamp, actor_id, actor_name, actor_role, action,
      entity_type, entity_id, details_json, sha256_hash, previous_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    'EVT-SYNTHETIC',
    '2026-12-06T00:00:00.000Z',
    'SYSTEM',
    'Synthetic System',
    'System',
    'fixture',
    'database',
    'synthetic',
    '{}',
    crypto.createHash('sha256').update(
      'EVT-SYNTHETIC|2026-12-06T00:00:00.000Z|SYSTEM|Synthetic System|System|fixture|database|synthetic|{}',
    ).digest('hex'),
  );
}

function initializePreConsentSchema(database) {
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE schema_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE permissions (
      permission_id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL
    );
    CREATE TABLE authorized_participants (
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
    CREATE TABLE clinical_documents (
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
    CREATE TABLE document_versions (
      document_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      storage_uri TEXT,
      mime_type TEXT,
      size_bytes INTEGER,
      uploaded_by TEXT,
      uploaded_at TEXT NOT NULL,
      change_note TEXT,
      PRIMARY KEY (document_id, version)
    );
    INSERT INTO schema_migrations VALUES ('pre-consent-schema-v1', '2026-01-01T00:00:00.000Z');
    INSERT INTO authorized_participants (
      participant_id, study_id, status, consent_version, consent_date, created_at, updated_at
    ) VALUES (
      'PREVIOUS-SCHEMA-PARTICIPANT', 'PREVIOUS-SCHEMA-STUDY', 'Enrolled',
      'legacy-version-label', '2020-04-03', '2020-04-03T00:00:00.000Z', '2020-04-03T00:00:00.000Z'
    );
    INSERT INTO clinical_documents (
      document_id, study_id, document_type, title, created_at, updated_at
    ) VALUES (
      'PREVIOUS-SCHEMA-DOCUMENT', 'PREVIOUS-SCHEMA-STUDY', 'Consent',
      'Legacy consent document', '2020-04-03T00:00:00.000Z', '2020-04-03T00:00:00.000Z'
    );
    INSERT INTO document_versions (
      document_id, version, content_hash, uploaded_at
    ) VALUES ('PREVIOUS-SCHEMA-DOCUMENT', 1, '${'a'.repeat(64)}', '2020-04-03T00:00:00.000Z');
  `);
}

test('consent migration preserves previous-schema rows and legacy metadata, rolls forward once, and is idempotent', () => {
  const database = new DatabaseSync(':memory:');
  try {
    initializePreConsentSchema(database);
    const participantBefore = database.prepare(`
      SELECT * FROM authorized_participants WHERE participant_id = ?
    `).get('PREVIOUS-SCHEMA-PARTICIPANT');
    const documentBefore = database.prepare(`
      SELECT * FROM clinical_documents WHERE document_id = ?
    `).get('PREVIOUS-SCHEMA-DOCUMENT');

    applyConsentLifecycleMigration(database);
    applyConsentLifecycleMigration(database);

    assert.deepEqual(
      database.prepare(`
        SELECT * FROM authorized_participants WHERE participant_id = ?
      `).get('PREVIOUS-SCHEMA-PARTICIPANT'),
      participantBefore,
    );
    assert.deepEqual(
      database.prepare(`
        SELECT * FROM clinical_documents WHERE document_id = ?
      `).get('PREVIOUS-SCHEMA-DOCUMENT'),
      documentBefore,
    );
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM document_versions').get().count, 1);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM participant_consents').get().count, 0);
    assert.equal(database.prepare(`
      SELECT COUNT(*) AS count FROM schema_migrations
      WHERE migration_id IN (?, ?)
    `).get('participant-consent-lifecycle-v1', 'study-scoped-permission-approval-v1').count, 2);
    assert.equal(database.prepare(`
      SELECT COUNT(*) AS count FROM sqlite_master
      WHERE type = 'index' AND name IN (
        'idx_authorized_participants_scope_key',
        'idx_study_permission_request_pending_scope'
      )
    `).get().count, 2);
  } finally {
    database.close();
  }
});

test('consent migration rolls back schema changes and migration state on failure', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE schema_migrations (migration_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE authorized_participants (participant_id TEXT PRIMARY KEY, study_id TEXT NOT NULL);
    CREATE TABLE clinical_documents (document_id TEXT PRIMARY KEY, study_id TEXT);
    CREATE TABLE document_versions (
      document_id TEXT NOT NULL, version INTEGER NOT NULL, content_hash TEXT NOT NULL
    );
    CREATE TABLE permissions (permission_id TEXT PRIMARY KEY);
  `);
  try {
    assert.throws(() => applyConsentLifecycleMigration(database), /no column named name/i);
    assert.equal(database.prepare(`
      SELECT COUNT(*) AS count FROM schema_migrations
      WHERE migration_id IN (?, ?)
    `).get('participant-consent-lifecycle-v1', 'study-scoped-permission-approval-v1').count, 0);
    assert.equal(database.prepare(`
      SELECT COUNT(*) AS count FROM sqlite_master
      WHERE name IN ('idx_authorized_participants_scope_key', 'study_consent_types',
                     'study_scoped_permission_requests')
    `).get().count, 0);
  } finally {
    database.close();
  }
});

test('controlled migration preflight compares integrity, rows, migrations, and audit chain', async () => {
  const directory = await createTempDirectory();
  const sourcePath = path.join(directory, 'source.db');
  const destinationPath = path.join(directory, 'destination.db');
  const source = new DatabaseSync(sourcePath);
  initializeFixture(source);
  source.close();

  const sourceReadOnly = new DatabaseSync(sourcePath, { readOnly: true });
  const key = crypto.randomBytes(32);
  const destination = createDatabase({
    path: destinationPath,
    encryption: SQLCIPHER_V4,
    key,
  });
  initializeFixture(destination);

  try {
    assert.deepEqual(collectMigrationPreflight(sourceReadOnly).tableCounts.parent, 1);
    assert.deepEqual(
      compareMigrationDatabases(sourceReadOnly, destination),
      {
        integrity: 'ok',
        tableCount: 4,
        rowCount: 4,
        migrationCount: 1,
        auditEvents: 1,
      },
    );
  } finally {
    destination.close();
    sourceReadOnly.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('migration preflight detects incomplete or mismatched destinations', async () => {
  const directory = await createTempDirectory();
  const sourcePath = path.join(directory, 'source.db');
  const destinationPath = path.join(directory, 'destination.db');
  const source = new DatabaseSync(sourcePath);
  initializeFixture(source);
  source.close();

  const sourceReadOnly = new DatabaseSync(sourcePath, { readOnly: true });
  const destination = createDatabase({
    path: destinationPath,
    encryption: SQLCIPHER_V4,
    key: crypto.randomBytes(32),
  });
  initializeFixture(destination);
  destination.prepare('INSERT INTO parent (id, value) VALUES (?, ?)').run('extra', 'incomplete');
  try {
    assert.throws(
      () => compareMigrationDatabases(sourceReadOnly, destination),
      /row-count comparison failed/,
    );
  } finally {
    destination.close();
    sourceReadOnly.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('migration preflight rejects a format-only root audit hash tamper', async () => {
  const directory = await createTempDirectory();
  const sourcePath = path.join(directory, 'source.db');
  const source = new DatabaseSync(sourcePath);
  initializeFixture(source);
  source.prepare('UPDATE audit_trail SET sha256_hash = ?').run('f'.repeat(64));
  try {
    const preflight = collectMigrationPreflight(source);
    assert.equal(preflight.auditValid, false);
  } finally {
    source.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
