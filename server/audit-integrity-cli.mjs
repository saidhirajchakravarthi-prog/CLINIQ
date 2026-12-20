import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

function parseDatabasePath(args) {
  const index = args.indexOf('--database');
  if (index < 0 || index + 1 >= args.length) {
    throw new Error('Usage: audit-integrity-cli.mjs --database <isolated-copy>');
  }
  return path.resolve(args[index + 1]);
}

function verifyAuditRows(database) {
  const rows = database.prepare(`
    SELECT event_id, timestamp, actor_id, actor_name, actor_role, action,
           entity_type, entity_id, details_json, sha256_hash, previous_hash
    FROM audit_trail
    ORDER BY rowid ASC
  `).all();
  let previousHash = null;
  let validEvents = 0;
  let invalidEvents = 0;
  for (const row of rows) {
    const chainedPayload = `${previousHash || ''}|${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const chained = crypto.createHash('sha256').update(chainedPayload).digest('hex');
    const legacyPayload = `${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const legacy = crypto.createHash('sha256').update(legacyPayload).digest('hex');
    const rootChainedPayload = `|${row.event_id}|${row.timestamp}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.details_json || '{}'}`;
    const rootChained = crypto.createHash('sha256').update(rootChainedPayload).digest('hex');
    const valid = row.previous_hash
      ? chained === row.sha256_hash && row.previous_hash === (previousHash || null)
      : legacy === row.sha256_hash || rootChained === row.sha256_hash;
    if (valid) validEvents++;
    else invalidEvents++;
    previousHash = row.sha256_hash;
  }
  return { valid: invalidEvents === 0, total: rows.length, validEvents, invalidEvents };
}

function main() {
  const databasePath = parseDatabasePath(process.argv.slice(2));
  const liveDatabasePath = path.resolve(process.cwd(), 'data', 'cliniq.db');
  if (databasePath === liveDatabasePath) {
    throw new Error('Audit reconciliation refuses the live database path.');
  }
  if (!fs.existsSync(databasePath)) {
    throw new Error('The isolated audit database copy does not exist.');
  }

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const result = verifyAuditRows(database);
    console.log(JSON.stringify(result));
    if (!result.valid) process.exitCode = 2;
  } finally {
    database.close();
  }
}

main();
