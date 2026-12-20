import crypto from 'node:crypto';
import { db } from '../db.mjs';

/**
 * Append an application audit event with a SHA-256 integrity hash.
 */
export function logAuditEvent({
  actorId = 'USER-SYSTEM',
  actorName = 'System Service',
  actorRole = 'Automated Pipeline',
  action,
  entityType,
  entityId,
  details = {},
}) {
  const timestamp = new Date().toISOString();
  const eventId = `EVT-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const detailsJson = JSON.stringify(details);
  const previous = db.prepare(`
    SELECT sha256_hash FROM audit_trail ORDER BY rowid DESC LIMIT 1
  `).get();
  const previousHash = previous?.sha256_hash || null;

  // Compute cryptographic SHA-256 integrity hash linking event fields
  const hash = crypto
    .createHash('sha256')
    .update(`${previousHash || ''}|${eventId}|${timestamp}|${actorId}|${actorName}|${actorRole}|${action}|${entityType}|${entityId}|${detailsJson}`)
    .digest('hex');

  const insert = db.prepare(`
    INSERT INTO audit_trail (
      event_id, timestamp, actor_id, actor_name, actor_role, action,
      entity_type, entity_id, details_json, sha256_hash, previous_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    eventId,
    timestamp,
    actorId,
    actorName,
    actorRole,
    action,
    entityType,
    entityId,
    detailsJson,
    hash,
    previousHash
  );

  return { eventId, timestamp, hash };
}

/**
 * Retrieve immutable audit events with pagination
 */
export function getAuditEvents(limit = 50, offset = 0) {
  const rows = db
    .prepare('SELECT * FROM audit_trail ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?')
    .all(limit, offset);

  const total = db.prepare('SELECT COUNT(*) as count FROM audit_trail').get().count;

  return {
    events: rows.map((r) => ({
      id: r.event_id,
      timestamp: r.timestamp,
      actor: r.actor_name,
      role: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      details: JSON.parse(r.details_json || '{}'),
      hash: r.sha256_hash,
    })),
    total,
  };
}

export function verifyAuditTrail() {
  const rows = db.prepare(`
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
    const isValid = row.previous_hash
      ? chained === row.sha256_hash && row.previous_hash === (previousHash || null)
      : legacy === row.sha256_hash
        || rootChained === row.sha256_hash;
    if (!isValid) {
      invalidEvents++;
    } else {
      validEvents++;
    }
    previousHash = row.sha256_hash;
  }
  return { valid: invalidEvents === 0, total: rows.length, validEvents, invalidEvents };
}
