import crypto from 'node:crypto';

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export function collectMigrationPreflight(database) {
  const integrity = database.pragma
    ? database.pragma('integrity_check', { simple: true })
    : database.prepare('PRAGMA integrity_check').get()?.integrity_check;
  if (integrity !== 'ok') throw new Error('Source SQLite integrity check failed.');

  const foreignKeyViolations = database.pragma
    ? database.pragma('foreign_key_check')
    : database.prepare('PRAGMA foreign_key_check').all();
  if (foreignKeyViolations.length > 0) throw new Error('Source SQLite foreign-key check failed.');

  const tables = database.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all();
  const tableCounts = {};
  for (const { name } of tables) {
    tableCounts[name] = database.prepare(
      `SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`,
    ).get().count;
  }

  const migrations = database.prepare(`
    SELECT migration_id FROM schema_migrations ORDER BY migration_id
  `).all().map((row) => row.migration_id);

  const auditRows = database.prepare(`
    SELECT event_id, timestamp, actor_id, actor_name, actor_role, action,
           entity_type, entity_id, details_json, sha256_hash, previous_hash
    FROM audit_trail ORDER BY rowid ASC
  `).all();
  let previousHash = null;
  let auditValid = true;
  for (const row of auditRows) {
    const payload = `${previousHash || ''}|${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const hash = crypto.createHash('sha256').update(payload).digest('hex');
    const legacyPayload = `${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const legacyHash = crypto.createHash('sha256').update(legacyPayload).digest('hex');
    const rootPayload = `|${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const rootHash = crypto.createHash('sha256').update(rootPayload).digest('hex');
    const valid = row.previous_hash
      ? hash === row.sha256_hash && row.previous_hash === (previousHash || null)
      : legacyHash === row.sha256_hash
        || rootHash === row.sha256_hash;
    if (!valid) auditValid = false;
    previousHash = row.sha256_hash;
  }

  return {
    integrity,
    foreignKeyViolations: 0,
    tableCounts,
    migrations,
    auditValid,
    auditEvents: auditRows.length,
  };
}

export function compareMigrationDatabases(sourceDatabase, destinationDatabase) {
  const source = collectMigrationPreflight(sourceDatabase);
  const destination = collectMigrationPreflight(destinationDatabase);

  const sourceTables = Object.keys(source.tableCounts).sort();
  const destinationTables = Object.keys(destination.tableCounts).sort();
  if (JSON.stringify(sourceTables) !== JSON.stringify(destinationTables)) {
    throw new Error('Migration schema table comparison failed.');
  }
  for (const tableName of sourceTables) {
    if (source.tableCounts[tableName] !== destination.tableCounts[tableName]) {
      throw new Error(`Migration row-count comparison failed for table ${tableName}.`);
    }
  }
  if (JSON.stringify(source.migrations) !== JSON.stringify(destination.migrations)) {
    throw new Error('Migration migration-ID comparison failed.');
  }
  if (!source.auditValid || !destination.auditValid) {
    throw new Error('Migration audit-chain validation failed.');
  }
  if (source.auditEvents !== destination.auditEvents) {
    throw new Error('Migration audit-event count comparison failed.');
  }
  return {
    integrity: 'ok',
    tableCount: sourceTables.length,
    rowCount: Object.values(source.tableCounts).reduce((total, count) => total + count, 0),
    migrationCount: source.migrations.length,
    auditEvents: source.auditEvents,
  };
}
