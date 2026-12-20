import crypto from 'node:crypto';
import { db } from '../db.mjs';
import { logAuditEvent } from './audit.mjs';
import {
  CONSENT_PERMISSION_BUNDLES,
  CONSENT_PERMISSION_NAMES,
  FHIR_PURPOSES,
  getConsentState,
  hasExplicitStudyAccess,
  hasStudyPermission,
  normalizeStudyId,
  validateFhirAuthorizationDefinition,
} from './consent.mjs';

const CONSENT_OPERATIONS = new Set(['VISIT_CREATE', 'LAB_CREATE', 'EDC_SUBMISSION']);
const FHIR_PERMISSION_NAMES = [
  ...Object.values(FHIR_PURPOSES),
  'fhir.authorization.manage',
];

function randomId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function audit(principal, action, entityType, entityId, details = {}) {
  logAuditEvent({
    actorId: principal.id,
    actorName: principal.name,
    actorRole: principal.role,
    action,
    entityType,
    entityId,
    details,
  });
}

function authorized(headers, getApiPrincipal, studyId, permission) {
  const principal = getApiPrincipal(headers);
  if (!principal) {
    return { response: { status: 401, data: { error: 'Authentication required.' } } };
  }
  if (!studyId || !hasExplicitStudyAccess(principal, studyId)
    || !hasStudyPermission(principal, studyId, permission)) {
    return {
      response: {
        status: 403,
        data: { error: 'The authenticated principal lacks explicit study-scoped permission for this operation.' },
      },
    };
  }
  return { principal };
}

function consentRecord(consentId) {
  return db.prepare(`
    SELECT consent.*, version.document_id, version.document_version, version.content_hash
    FROM participant_consents AS consent
    JOIN study_consent_versions AS version
      ON version.document_version_id = consent.document_version_id
    WHERE consent.consent_id = ?
  `).get(consentId) || null;
}

function latestStatus(consentId) {
  return getConsentState(consentId)?.to_status || null;
}

function consentVersion(documentVersionId, studyId, consentType) {
  return db.prepare(`
    SELECT version.*, document_version.content_hash AS current_content_hash,
           approval.approval_id, document.title AS document_title,
           type.current_document_version_id
    FROM study_consent_versions AS version
    JOIN document_versions AS document_version
      ON document_version.document_id = version.document_id
      AND document_version.version = version.document_version
    JOIN clinical_documents AS document
      ON document.document_id = version.document_id
    JOIN study_consent_types AS type
      ON type.study_id = version.study_id AND type.consent_type = version.consent_type
    LEFT JOIN consent_version_approvals AS approval
      ON approval.study_id = version.study_id
      AND approval.document_version_id = version.document_version_id
      AND approval.content_hash = version.content_hash
      AND approval.status = 'APPROVED'
    WHERE version.document_version_id = ?
      AND version.study_id = ?
      AND version.consent_type = ?
  `).get(documentVersionId, studyId, consentType) || null;
}

function versionIsApproved(version) {
  if (!version
    || version.approval_status !== 'APPROVED'
    || !version.approval_id
    || version.current_content_hash !== version.content_hash) return false;
  const event = db.prepare(`
    SELECT status FROM consent_version_events
    WHERE document_version_id = ?
    ORDER BY rowid DESC LIMIT 1
  `).get(version.document_version_id);
  return event?.status === 'APPROVED';
}

function safeMetadata(metadata) {
  if (metadata === undefined || metadata === null) return '{}';
  if (typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const value = JSON.stringify(metadata);
  return value.length <= 10000 ? value : null;
}

function beginSavepoint(name) {
  db.exec(`SAVEPOINT ${name}`);
}

function rollbackSavepoint(name) {
  db.exec(`ROLLBACK TO ${name}`);
  db.exec(`RELEASE ${name}`);
}

function releaseSavepoint(name) {
  db.exec(`RELEASE ${name}`);
}

function handleParticipantConsents(pathname, method, body, searchParams, headers, getApiPrincipal) {
  const listMatch = pathname.match(/^\/api\/participants\/([^/]+)\/consents$/);
  if (!listMatch || !['GET', 'POST'].includes(method)) return null;
  const principal = getApiPrincipal(headers);
  if (!principal) return { status: 401, data: { error: 'Authentication required.' } };
  const participantId = decodeURIComponent(listMatch[1]);
  const participant = db.prepare(`
    SELECT participant_id, study_id
    FROM authorized_participants
    WHERE participant_id = ?
  `).get(participantId);
  if (!participant || !hasExplicitStudyAccess(principal, participant.study_id)) {
    return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
  }

  if (method === 'GET') {
    const access = authorized(headers, getApiPrincipal, participant.study_id, 'consent.read');
    if (access.response) return access.response;
    const limit = Number(searchParams.get('limit') || 50);
    const offset = Number(searchParams.get('offset') || 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100
      || !Number.isInteger(offset) || offset < 0 || offset > 10000) {
      return { status: 400, data: { error: 'limit and offset are outside the allowed bounds.' } };
    }
    const consents = db.prepare(`
      SELECT consent.consent_id, consent.participant_id, consent.study_id,
             consent.consent_type, consent.document_version_id,
             consent.previous_consent_id, consent.metadata_json,
             consent.created_by, consent.created_at,
             version.document_id, version.document_version, version.content_hash,
             document.title AS document_title,
             event.event_type AS latest_event_type, event.to_status AS status,
             event.occurred_at AS status_changed_at
      FROM participant_consents AS consent
      JOIN study_consent_versions AS version
        ON version.document_version_id = consent.document_version_id
      JOIN clinical_documents AS document
        ON document.document_id = version.document_id
      LEFT JOIN participant_consent_events AS event
        ON event.rowid = (
          SELECT latest.rowid
          FROM participant_consent_events AS latest
          WHERE latest.consent_id = consent.consent_id
          ORDER BY latest.rowid DESC LIMIT 1
        )
      WHERE consent.participant_id = ? AND consent.study_id = ?
      ORDER BY consent.created_at DESC, consent.rowid DESC
      LIMIT ? OFFSET ?
    `).all(participantId, participant.study_id, limit, offset);
    const total = db.prepare(`
      SELECT COUNT(*) AS count FROM participant_consents
      WHERE participant_id = ? AND study_id = ?
    `).get(participantId, participant.study_id).count;
    return { status: 200, data: { consents, total, limit, offset } };
  }

  const access = authorized(headers, getApiPrincipal, participant.study_id, 'consent.record');
  if (access.response) return access.response;
  if (body.studyId !== undefined
    && (typeof body.studyId !== 'string'
      || normalizeStudyId(body.studyId) !== normalizeStudyId(participant.study_id))) {
    return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
  }
  if (typeof body?.consentType !== 'string'
    || !/^[A-Z][A-Z0-9_]{1,63}$/.test(body.consentType)
    || typeof body.documentVersionId !== 'string') {
    return { status: 400, data: { error: 'A valid consentType and documentVersionId are required.' } };
  }
  if (body.status !== undefined && body.status !== 'PENDING') {
    return { status: 400, data: { error: 'New consent records must start in PENDING status.' } };
  }
  const metadataJson = safeMetadata(body.metadata);
  if (metadataJson === null) return { status: 400, data: { error: 'metadata must be a JSON object of at most 10000 characters.' } };

  const version = consentVersion(body.documentVersionId, participant.study_id, body.consentType);
  if (!versionIsApproved(version) || version.current_document_version_id !== body.documentVersionId) {
    return { status: 409, data: { error: 'The requested consent version is not currently approved and applicable.' } };
  }
  const current = db.prepare(`
    SELECT consent_id FROM participant_consent_current
    WHERE participant_id = ? AND study_id = ? AND consent_type = ?
  `).get(participantId, participant.study_id, body.consentType);
  const previous = current ? consentRecord(current.consent_id) : null;
  const previousStatus = previous ? latestStatus(previous.consent_id) : null;
  if (previousStatus === 'PENDING' || previousStatus === 'CONSENTED') {
    return { status: 409, data: { error: 'An active consent record already exists; status cannot be overwritten.' } };
  }
  if (previousStatus === 'RECONSENT_REQUIRED'
    && previous.document_version_id === body.documentVersionId) {
    return { status: 409, data: { error: 'Reconsent must reference the newly applicable consent version.' } };
  }

  const consentId = randomId('CONSENT');
  const now = new Date().toISOString();
  beginSavepoint('create_consent_record');
  try {
    db.prepare(`
      INSERT INTO participant_consents (
        consent_id, participant_id, study_id, consent_type, document_version_id,
        previous_consent_id, metadata_json, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(consentId, participantId, participant.study_id, body.consentType,
      body.documentVersionId, previous?.consent_id || null, metadataJson, access.principal.id, now, now);
    db.prepare(`
      INSERT INTO participant_consent_current (participant_id, study_id, consent_type, consent_id)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(participant_id, study_id, consent_type)
      DO UPDATE SET consent_id = excluded.consent_id
    `).run(participantId, participant.study_id, body.consentType, consentId);
    db.prepare(`
      INSERT INTO participant_consent_events (
        event_id, consent_id, event_type, from_status, to_status,
        actor_id, occurred_at, details_json
      ) VALUES (?, ?, 'CONSENT_CREATED', ?, 'PENDING', ?, ?, ?)
    `).run(randomId('CEVT'), consentId, previousStatus, access.principal.id, now,
      JSON.stringify({ documentVersionId: body.documentVersionId }));
    audit(access.principal, 'CREATE_PARTICIPANT_CONSENT', 'PARTICIPANT_CONSENT', consentId, {
      participantId, studyId: participant.study_id, consentType: body.consentType,
      documentVersionId: body.documentVersionId,
    });
    releaseSavepoint('create_consent_record');
  } catch (error) {
    rollbackSavepoint('create_consent_record');
    throw error;
  }
  return { status: 201, data: { consent: consentRecord(consentId), status: 'PENDING' } };
}

function handleConsentHistory(pathname, method, body, headers, getApiPrincipal) {
  const match = pathname.match(/^\/api\/consents\/([^/]+)\/(history|record|withdraw|metadata)$/);
  if (!match) return null;
  const [, rawConsentId, action] = match;
  const expectedMethod = { history: 'GET', record: 'POST', withdraw: 'POST', metadata: 'PATCH' }[action];
  if (method !== expectedMethod) return null;
  const principal = getApiPrincipal(headers);
  if (!principal) return { status: 401, data: { error: 'Authentication required.' } };
  const consentId = decodeURIComponent(rawConsentId);
  const consent = consentRecord(consentId);
  if (!consent || !hasExplicitStudyAccess(principal, consent.study_id)) {
    return { status: 404, data: { error: 'Consent record not found or access is not permitted.' } };
  }

  if (action === 'history') {
    const access = authorized(headers, getApiPrincipal, consent.study_id, 'consent.read');
    if (access.response) return access.response;
    const events = db.prepare(`
      SELECT event_id, event_type, from_status, to_status, actor_id,
             occurred_at, evidence_reference, reason, details_json
      FROM participant_consent_events
      WHERE consent_id = ? ORDER BY rowid ASC
    `).all(consentId);
    return { status: 200, data: { consent, events } };
  }

  const permission = action === 'record' ? 'consent.record'
    : action === 'withdraw' ? 'consent.withdraw'
      : 'consent.correct';
  const access = authorized(headers, getApiPrincipal, consent.study_id, permission);
  if (access.response) return access.response;
  const state = latestStatus(consentId);
  const now = new Date().toISOString();

  if (action === 'record') {
    if (state !== 'PENDING') {
      return { status: 409, data: { error: 'Only a pending consent record can receive an explicit consent event.' } };
    }
    if (body?.explicitConsentAttested !== true
      || typeof body.evidenceReference !== 'string'
      || !body.evidenceReference.trim() || body.evidenceReference.trim().length > 500) {
      return { status: 400, data: { error: 'An explicit consent attestation and a source evidence reference are required.' } };
    }
    const version = consentVersion(consent.document_version_id, consent.study_id, consent.consent_type);
    if (!versionIsApproved(version) || version.current_document_version_id !== consent.document_version_id) {
      return { status: 409, data: { error: 'The consent version is not currently approved and applicable.' } };
    }
    beginSavepoint('record_explicit_consent');
    try {
      db.prepare(`
        INSERT INTO participant_consent_events (
          event_id, consent_id, event_type, from_status, to_status,
          actor_id, occurred_at, evidence_reference, details_json
        ) VALUES (?, ?, 'EXPLICIT_CONSENT_RECORDED', 'PENDING', 'CONSENTED', ?, ?, ?, ?)
      `).run(randomId('CEVT'), consentId, access.principal.id, now,
        body.evidenceReference.trim(), JSON.stringify({ explicitConsentAttested: true }));
      db.prepare('UPDATE participant_consents SET updated_at = ? WHERE consent_id = ?')
        .run(now, consentId);
      audit(access.principal, 'RECORD_EXPLICIT_CONSENT', 'PARTICIPANT_CONSENT', consentId, {
        participantId: consent.participant_id, studyId: consent.study_id,
        consentType: consent.consent_type, documentVersionId: consent.document_version_id,
      });
      releaseSavepoint('record_explicit_consent');
    } catch (error) {
      rollbackSavepoint('record_explicit_consent');
      throw error;
    }
    return { status: 200, data: { consentId, status: 'CONSENTED', effectiveAt: now } };
  }

  if (action === 'withdraw') {
    if (!state || state === 'WITHDRAWN') {
      return { status: 409, data: { error: 'The consent record cannot be withdrawn from its current state.' } };
    }
    if (body?.explicitWithdrawalAttested !== true) {
      return { status: 400, data: { error: 'An explicit withdrawal attestation is required.' } };
    }
    if (body?.reason !== undefined
      && (typeof body.reason !== 'string' || body.reason.trim().length > 1000)) {
      return { status: 400, data: { error: 'reason must be a string of at most 1000 characters.' } };
    }
    const reason = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
    beginSavepoint('withdraw_consent');
    try {
      db.prepare(`
        INSERT INTO participant_consent_events (
          event_id, consent_id, event_type, from_status, to_status,
          actor_id, occurred_at, reason
        ) VALUES (?, ?, 'CONSENT_WITHDRAWN', ?, 'WITHDRAWN', ?, ?, ?)
      `).run(randomId('CEVT'), consentId, state, access.principal.id, now, reason);
      db.prepare('UPDATE participant_consents SET updated_at = ? WHERE consent_id = ?')
        .run(now, consentId);
      audit(access.principal, 'WITHDRAW_PARTICIPANT_CONSENT', 'PARTICIPANT_CONSENT', consentId, {
        participantId: consent.participant_id, studyId: consent.study_id,
        consentType: consent.consent_type, reasonProvided: Boolean(reason),
      });
      releaseSavepoint('withdraw_consent');
    } catch (error) {
      rollbackSavepoint('withdraw_consent');
      throw error;
    }
    return { status: 200, data: { consentId, status: 'WITHDRAWN', effectiveAt: now } };
  }

  if (!body?.reason || typeof body.reason !== 'string' || !body.reason.trim()
    || !Object.prototype.hasOwnProperty.call(body, 'metadata')) {
    return { status: 400, data: { error: 'A correction reason and replacement metadata object are required.' } };
  }
  const metadata = safeMetadata(body.metadata);
  if (metadata === null) return { status: 400, data: { error: 'metadata must be an object of at most 10000 characters.' } };
  const reason = body.reason.trim().slice(0, 1000);
  beginSavepoint('correct_consent_metadata');
  try {
    db.prepare(`
      INSERT INTO consent_metadata_corrections (
        correction_id, consent_id, field_name, old_value, new_value,
        reason, corrected_by, corrected_at
      ) VALUES (?, ?, 'metadata_json', ?, ?, ?, ?, ?)
    `).run(randomId('CCOR'), consentId, consent.metadata_json, metadata,
      reason, access.principal.id, now);
    db.prepare('UPDATE participant_consents SET metadata_json = ?, updated_at = ? WHERE consent_id = ?')
      .run(metadata, now, consentId);
    db.prepare(`
      INSERT INTO participant_consent_events (
        event_id, consent_id, event_type, from_status, to_status,
        actor_id, occurred_at, reason
      ) VALUES (?, ?, 'METADATA_CORRECTED', ?, ?, ?, ?, ?)
    `).run(randomId('CEVT'), consentId, state, state, access.principal.id, now, reason);
    audit(access.principal, 'CORRECT_CONSENT_METADATA', 'PARTICIPANT_CONSENT', consentId, {
      participantId: consent.participant_id, studyId: consent.study_id,
    });
    releaseSavepoint('correct_consent_metadata');
  } catch (error) {
    rollbackSavepoint('correct_consent_metadata');
    throw error;
  }
  return { status: 200, data: { consentId, metadata: JSON.parse(metadata) } };
}

function handleConsentConfiguration(pathname, method, body, searchParams, headers, getApiPrincipal) {
  if (pathname === '/api/consent/types' && ['GET', 'POST'].includes(method)) {
    if (method === 'GET') {
      const studyId = searchParams.get('studyId') || '';
      const access = authorized(headers, getApiPrincipal, studyId, 'consent.read');
      if (access.response) return access.response;
      return {
        status: 200,
        data: {
          types: db.prepare(`
            SELECT study_id, consent_type, protocol_reference, confirmed_by,
                   confirmed_at, current_document_version_id
            FROM study_consent_types WHERE study_id = ? ORDER BY consent_type
          `).all(studyId),
        },
      };
    }
    const access = authorized(headers, getApiPrincipal, body?.studyId, 'consent.version.manage');
    if (access.response) return access.response;
    const consentType = typeof body.consentType === 'string' ? body.consentType.trim() : '';
    const protocolReference = typeof body.protocolReference === 'string' ? body.protocolReference.trim() : '';
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(consentType)
      || !protocolReference || protocolReference.length > 500) {
      return { status: 400, data: { error: 'A valid consentType and protocolReference are required.' } };
    }
    const now = new Date().toISOString();
    try {
      db.prepare(`
        INSERT INTO study_consent_types (
          study_id, consent_type, protocol_reference, confirmed_by, confirmed_at
        ) VALUES (?, ?, ?, ?, ?)
      `).run(body.studyId, consentType, protocolReference, access.principal.id, now);
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) {
        return { status: 409, data: { error: 'This consent type is already configured for the study.' } };
      }
      throw error;
    }
    audit(access.principal, 'CONFIRM_STUDY_CONSENT_TYPE', 'STUDY_CONSENT_TYPE',
      `${body.studyId}:${consentType}`, { studyId: body.studyId, consentType, protocolReference });
    return { status: 201, data: { studyId: body.studyId, consentType, protocolReference, confirmedAt: now } };
  }

  if (pathname === '/api/consent/requirements' && ['GET', 'PUT'].includes(method)) {
    if (method === 'GET') {
      const studyId = searchParams.get('studyId') || '';
      const access = authorized(headers, getApiPrincipal, studyId, 'consent.read');
      if (access.response) return access.response;
      return {
        status: 200,
        data: {
          requirements: db.prepare(`
            SELECT study_id, operation, consent_type, protocol_reference,
                   confirmed_by, confirmed_at
            FROM study_consent_requirements WHERE study_id = ? ORDER BY operation
          `).all(studyId),
        },
      };
    }
    const access = authorized(headers, getApiPrincipal, body?.studyId, 'consent.version.manage');
    if (access.response) return access.response;
    if (!CONSENT_OPERATIONS.has(body.operation)
      || typeof body.consentType !== 'string'
      || typeof body.protocolReference !== 'string'
      || !body.protocolReference.trim() || body.protocolReference.trim().length > 500) {
      return { status: 400, data: { error: 'operation, consentType, and protocolReference are required.' } };
    }
    const configuredType = db.prepare(`
      SELECT protocol_reference FROM study_consent_types
      WHERE study_id = ? AND consent_type = ?
    `).get(body.studyId, body.consentType);
    if (!configuredType || configuredType.protocol_reference !== body.protocolReference.trim()) {
      return { status: 409, data: { error: 'The consent type must be confirmed for this study under the same protocol reference.' } };
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO study_consent_requirements (
        study_id, operation, consent_type, protocol_reference, confirmed_by, confirmed_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(study_id, operation) DO UPDATE SET
        consent_type = excluded.consent_type,
        protocol_reference = excluded.protocol_reference,
        confirmed_by = excluded.confirmed_by,
        confirmed_at = excluded.confirmed_at
    `).run(body.studyId, body.operation, body.consentType,
      body.protocolReference.trim(), access.principal.id, now);
    audit(access.principal, 'SET_STUDY_CONSENT_REQUIREMENT', 'STUDY_CONSENT_REQUIREMENT',
      `${body.studyId}:${body.operation}`, {
        studyId: body.studyId, operation: body.operation, consentType: body.consentType,
      });
    return { status: 200, data: { studyId: body.studyId, operation: body.operation, consentType: body.consentType, confirmedAt: now } };
  }

  if (pathname === '/api/consent/versions' && ['GET', 'POST'].includes(method)) {
    if (method === 'GET') {
      const studyId = searchParams.get('studyId') || '';
      const access = authorized(headers, getApiPrincipal, studyId, 'consent.read');
      if (access.response) return access.response;
      const consentType = searchParams.get('consentType');
      const versions = db.prepare(`
        SELECT version.document_version_id, version.study_id, version.consent_type,
               version.document_id, version.document_version, version.content_hash,
               version.approval_status, version.managed_by, version.managed_at,
               document.title AS document_title, type.current_document_version_id,
               approval.approved_by, approval.approved_at
        FROM study_consent_versions AS version
        JOIN clinical_documents AS document ON document.document_id = version.document_id
        JOIN study_consent_types AS type
          ON type.study_id = version.study_id AND type.consent_type = version.consent_type
        LEFT JOIN consent_version_approvals AS approval
          ON approval.document_version_id = version.document_version_id
          AND approval.study_id = version.study_id
        WHERE version.study_id = ?
          AND (? IS NULL OR version.consent_type = ?)
        ORDER BY version.managed_at DESC, version.rowid DESC
        LIMIT 100
      `).all(studyId, consentType, consentType);
      return { status: 200, data: { versions } };
    }
    const access = authorized(headers, getApiPrincipal, body?.studyId, 'consent.version.manage');
    if (access.response) return access.response;
    if (typeof body.consentType !== 'string'
      || typeof body.documentId !== 'string'
      || !Number.isInteger(body.documentVersion) || body.documentVersion < 1) {
      return { status: 400, data: { error: 'consentType, documentId, and documentVersion are required.' } };
    }
    const document = db.prepare(`
      SELECT document_id, study_id, current_version
      FROM clinical_documents WHERE document_id = ?
    `).get(body.documentId);
    const documentVersion = db.prepare(`
      SELECT document_id, version, content_hash
      FROM document_versions WHERE document_id = ? AND version = ?
    `).get(body.documentId, body.documentVersion);
    const configuredType = db.prepare(`
      SELECT 1 FROM study_consent_types WHERE study_id = ? AND consent_type = ?
    `).get(body.studyId, body.consentType);
    if (!document || document.study_id !== body.studyId
      || document.current_version !== body.documentVersion || !documentVersion || !configuredType) {
      return { status: 404, data: { error: 'The study consent document or configured consent type was not found.' } };
    }
    const documentVersionId = randomId('CDV');
    const now = new Date().toISOString();
    beginSavepoint('register_consent_version');
    try {
      db.prepare(`
        INSERT INTO study_consent_versions (
          document_version_id, study_id, consent_type, document_id,
          document_version, content_hash, approval_status, managed_by, managed_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?)
      `).run(documentVersionId, body.studyId, body.consentType, body.documentId,
        body.documentVersion, documentVersion.content_hash, access.principal.id, now);
      db.prepare(`
        INSERT INTO consent_version_events (
          event_id, study_id, document_version_id, event_type, status, actor_id, occurred_at
        ) VALUES (?, ?, ?, 'VERSION_REGISTERED', 'PENDING_APPROVAL', ?, ?)
      `).run(randomId('CVEVT'), body.studyId, documentVersionId, access.principal.id, now);
      audit(access.principal, 'REGISTER_CONSENT_VERSION', 'CONSENT_VERSION', documentVersionId, {
        studyId: body.studyId, consentType: body.consentType, documentId: body.documentId,
        documentVersion: body.documentVersion, contentHash: documentVersion.content_hash,
      });
      releaseSavepoint('register_consent_version');
    } catch (error) {
      rollbackSavepoint('register_consent_version');
      if (String(error.message).includes('UNIQUE constraint failed')) {
        return { status: 409, data: { error: 'This document version is already registered for the consent type.' } };
      }
      throw error;
    }
    return { status: 201, data: { documentVersionId, approvalStatus: 'PENDING_APPROVAL' } };
  }
  return null;
}

function handleConsentVersionActions(pathname, method, body, headers, getApiPrincipal) {
  const match = pathname.match(/^\/api\/consent\/versions\/([^/]+)\/(history|approve|reject|determine|activate|withdraw)$/);
  if (!match || (match[2] === 'history' ? method !== 'GET' : method !== 'POST')) return null;
  const [, rawVersionId, action] = match;
  const documentVersionId = decodeURIComponent(rawVersionId);
  const version = db.prepare(`
    SELECT * FROM study_consent_versions WHERE document_version_id = ?
  `).get(documentVersionId);
  if (!version) return { status: 404, data: { error: 'Consent version not found or access is not permitted.' } };
  if (action === 'history') {
    const access = authorized(headers, getApiPrincipal, version.study_id, 'consent.read');
    if (access.response) return access.response;
    const events = db.prepare(`
      SELECT event_id, event_type, status, actor_id, occurred_at, reason
      FROM consent_version_events
      WHERE document_version_id = ? ORDER BY rowid ASC
    `).all(documentVersionId);
    const determinations = db.prepare(`
      SELECT determination_id, previous_document_version_id, new_document_version_id,
             requires_reconsent, reason, supporting_reference, decided_by, decided_at
      FROM consent_reconsent_determinations
      WHERE previous_document_version_id = ? OR new_document_version_id = ?
      ORDER BY decided_at ASC
    `).all(documentVersionId, documentVersionId);
    return { status: 200, data: { version, events, determinations } };
  }
  const permission = action === 'approve' || action === 'reject'
    ? 'consent.version.approve'
    : 'consent.version.manage';
  const access = authorized(headers, getApiPrincipal, version.study_id, permission);
  if (access.response) return access.response;
  const now = new Date().toISOString();

  if (action === 'approve') {
    const source = db.prepare(`
      SELECT version.content_hash, document.current_version
      FROM document_versions AS version
      JOIN clinical_documents AS document ON document.document_id = version.document_id
      WHERE version.document_id = ? AND version.version = ?
    `).get(version.document_id, version.document_version);
    if (version.approval_status !== 'PENDING_APPROVAL'
      || version.managed_by === access.principal.id
      || !source || source.content_hash !== version.content_hash
      || source.current_version !== version.document_version) {
      return { status: 409, data: { error: 'The version cannot be approved by this actor or its content is no longer unchanged.' } };
    }
    beginSavepoint('approve_consent_version');
    try {
      db.prepare(`
        UPDATE study_consent_versions SET approval_status = 'APPROVED'
        WHERE document_version_id = ?
      `).run(documentVersionId);
      db.prepare(`
        INSERT INTO consent_version_approvals (
          approval_id, study_id, document_id, document_version_id,
          document_version, content_hash, approved_by, approved_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED')
      `).run(randomId('CAPP'), version.study_id, version.document_id, documentVersionId,
        version.document_version, version.content_hash, access.principal.id, now);
      db.prepare(`
        INSERT INTO consent_version_events (
          event_id, study_id, document_version_id, event_type, status, actor_id, occurred_at
        ) VALUES (?, ?, ?, 'VERSION_APPROVED', 'APPROVED', ?, ?)
      `).run(randomId('CVEVT'), version.study_id, documentVersionId, access.principal.id, now);
      audit(access.principal, 'APPROVE_CONSENT_VERSION', 'CONSENT_VERSION', documentVersionId, {
        studyId: version.study_id, contentHash: version.content_hash,
      });
      releaseSavepoint('approve_consent_version');
    } catch (error) {
      rollbackSavepoint('approve_consent_version');
      throw error;
    }
    return { status: 200, data: { documentVersionId, approvalStatus: 'APPROVED', approvedAt: now } };
  }

  if (action === 'reject' || action === 'withdraw') {
    if (typeof body?.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 1000) {
      return { status: 400, data: { error: 'A reason of at most 1000 characters is required.' } };
    }
    if (action === 'reject'
      && (version.approval_status !== 'PENDING_APPROVAL'
        || version.managed_by === access.principal.id)) {
      return { status: 409, data: { error: 'The version cannot be rejected from its current state.' } };
    }
    if (action === 'withdraw') {
      const current = db.prepare(`
        SELECT 1 FROM study_consent_types
        WHERE study_id = ? AND current_document_version_id = ?
      `).get(version.study_id, documentVersionId);
      if (current || ['WITHDRAWN', 'REJECTED'].includes(version.approval_status)) {
        return { status: 409, data: { error: 'A current or terminal consent version cannot be withdrawn.' } };
      }
    }
    const status = action === 'reject' ? 'REJECTED' : 'WITHDRAWN';
    beginSavepoint('change_consent_version_status');
    try {
      db.prepare(`
        UPDATE study_consent_versions SET approval_status = ?
        WHERE document_version_id = ?
      `).run(status, documentVersionId);
      db.prepare(`
        INSERT INTO consent_version_events (
          event_id, study_id, document_version_id, event_type, status,
          actor_id, occurred_at, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomId('CVEVT'), version.study_id, documentVersionId,
        action === 'reject' ? 'VERSION_REJECTED' : 'VERSION_WITHDRAWN',
        status, access.principal.id, now, body.reason.trim());
      audit(access.principal, action === 'reject' ? 'REJECT_CONSENT_VERSION' : 'WITHDRAW_CONSENT_VERSION',
        'CONSENT_VERSION', documentVersionId, { studyId: version.study_id, reason: body.reason.trim() });
      releaseSavepoint('change_consent_version_status');
    } catch (error) {
      rollbackSavepoint('change_consent_version_status');
      throw error;
    }
    return { status: 200, data: { documentVersionId, approvalStatus: status } };
  }

  if (action === 'determine') {
    if (version.approval_status !== 'APPROVED'
      || typeof body?.requiresReconsent !== 'boolean'
      || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 1000) {
      return { status: 400, data: { error: 'An approved version, explicit reconsent determination, and reason are required.' } };
    }
    const current = db.prepare(`
      SELECT current_document_version_id FROM study_consent_types
      WHERE study_id = ? AND consent_type = ?
    `).get(version.study_id, version.consent_type);
    if (!current?.current_document_version_id
      || current.current_document_version_id === documentVersionId) {
      return { status: 409, data: { error: 'A current prior version is required to record a reconsent determination.' } };
    }
    const supportingReference = typeof body.supportingReference === 'string'
      ? body.supportingReference.trim().slice(0, 500)
      : null;
    try {
      db.prepare(`
        INSERT INTO consent_reconsent_determinations (
          determination_id, study_id, consent_type, consent_document_id,
          previous_document_version_id, new_document_version_id,
          requires_reconsent, reason, supporting_reference, decided_by, decided_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomId('CRD'), version.study_id, version.consent_type, version.document_id,
        current.current_document_version_id, documentVersionId,
        body.requiresReconsent ? 1 : 0, body.reason.trim(), supportingReference,
        access.principal.id, now);
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) {
        return { status: 409, data: { error: 'A determination already exists for this version transition.' } };
      }
      throw error;
    }
    audit(access.principal, 'DETERMINE_RECONSENT_REQUIREMENT', 'CONSENT_VERSION',
      documentVersionId, {
        studyId: version.study_id, consentType: version.consent_type,
        previousDocumentVersionId: current.current_document_version_id,
        requiresReconsent: body.requiresReconsent,
      });
    return { status: 201, data: { documentVersionId, requiresReconsent: body.requiresReconsent, determinedAt: now } };
  }

  if (version.approval_status !== 'APPROVED') {
    return { status: 409, data: { error: 'Only an approved consent version can become applicable.' } };
  }
  const type = db.prepare(`
    SELECT current_document_version_id FROM study_consent_types
    WHERE study_id = ? AND consent_type = ?
  `).get(version.study_id, version.consent_type);
  if (type.current_document_version_id === documentVersionId) {
    return { status: 409, data: { error: 'This version is already applicable.' } };
  }
  let determination = null;
  if (type.current_document_version_id) {
    const previous = db.prepare(`
      SELECT rowid FROM study_consent_versions WHERE document_version_id = ?
    `).get(type.current_document_version_id);
    const next = db.prepare(`
      SELECT rowid FROM study_consent_versions WHERE document_version_id = ?
    `).get(documentVersionId);
    if (!previous || !next || next.rowid <= previous.rowid) {
      return { status: 409, data: { error: 'An older consent version cannot replace the current version.' } };
    }
    determination = db.prepare(`
      SELECT requires_reconsent FROM consent_reconsent_determinations
      WHERE study_id = ? AND previous_document_version_id = ?
        AND new_document_version_id = ?
    `).get(version.study_id, type.current_document_version_id, documentVersionId);
    if (!determination) {
      return { status: 409, data: { error: 'An explicit reconsent determination is required before activation.' } };
    }
  }
  beginSavepoint('activate_consent_version');
  try {
    db.prepare(`
      UPDATE study_consent_types SET current_document_version_id = ?
      WHERE study_id = ? AND consent_type = ?
    `).run(documentVersionId, version.study_id, version.consent_type);
    if (determination?.requires_reconsent === 1) {
      const currentConsents = db.prepare(`
        SELECT consent_id FROM participant_consent_current
        WHERE study_id = ? AND consent_type = ?
      `).all(version.study_id, version.consent_type);
      for (const currentConsent of currentConsents) {
        const status = latestStatus(currentConsent.consent_id);
        if (!status || ['WITHDRAWN', 'RECONSENT_REQUIRED'].includes(status)) continue;
        db.prepare(`
          INSERT INTO participant_consent_events (
            event_id, consent_id, event_type, from_status, to_status,
            actor_id, occurred_at, reason
          ) VALUES (?, ?, 'RECONSENT_REQUIRED', ?, 'RECONSENT_REQUIRED', ?, ?, ?)
        `).run(randomId('CEVT'), currentConsent.consent_id, status,
          access.principal.id, now, body?.reason || 'A study-approved version change requires reconsent.');
        db.prepare('UPDATE participant_consents SET updated_at = ? WHERE consent_id = ?')
          .run(now, currentConsent.consent_id);
      }
    }
    db.prepare(`
      INSERT INTO consent_version_events (
        event_id, study_id, document_version_id, event_type, status,
        actor_id, occurred_at, reason
      ) VALUES (?, ?, ?, 'VERSION_ACTIVATED', 'APPROVED', ?, ?, ?)
    `).run(randomId('CVEVT'), version.study_id, documentVersionId,
      access.principal.id, now, body?.reason || null);
    audit(access.principal, 'ACTIVATE_CONSENT_VERSION', 'CONSENT_VERSION', documentVersionId, {
      studyId: version.study_id, consentType: version.consent_type,
      previousDocumentVersionId: type.current_document_version_id,
      requiresReconsent: Boolean(determination?.requires_reconsent),
    });
    releaseSavepoint('activate_consent_version');
  } catch (error) {
    rollbackSavepoint('activate_consent_version');
    throw error;
  }
  return { status: 200, data: { documentVersionId, activatedAt: now } };
}

function handleFhirAuthorizationApi(pathname, method, body, searchParams, headers, getApiPrincipal) {
  if (pathname === '/api/fhir/authorizations' && ['GET', 'POST'].includes(method)) {
    if (method === 'GET') {
      const studyId = searchParams.get('studyId') || '';
      const access = authorized(headers, getApiPrincipal, studyId, 'fhir.authorization.manage');
      if (access.response) return access.response;
      const authorizations = db.prepare(`
        SELECT authorization_id, study_id, source_system, source_identity, purpose,
               legal_basis_reference, issuing_authority, supporting_reference,
               resource_types_json, operations_json, data_classification,
               effective_from, effective_to, status, created_by, created_at,
               verified_by, verified_at, revoked_by, revoked_at, revoked_reason
        FROM study_fhir_authorizations
        WHERE study_id = ? ORDER BY created_at DESC LIMIT 100
      `).all(studyId);
      return { status: 200, data: { authorizations } };
    }
    const access = authorized(headers, getApiPrincipal, body?.studyId, 'fhir.authorization.manage');
    if (access.response) return access.response;
    const validationError = validateFhirAuthorizationDefinition(body || {});
    if (validationError) return { status: 400, data: { error: validationError } };
    const requiredTextFields = [
      ['sourceSystem', 200],
      ['sourceIdentity', 200],
      ['legalBasisReference', 500],
      ['issuingAuthority', 300],
      ['supportingReference', 500],
    ];
    for (const [field, maximum] of requiredTextFields) {
      if (typeof body[field] !== 'string' || !body[field].trim() || body[field].trim().length > maximum) {
        return { status: 400, data: { error: `${field} is required and exceeds no more than ${maximum} characters.` } };
      }
    }
    if (!db.prepare('SELECT 1 FROM users WHERE user_id = ?').get(body.sourceIdentity.trim())) {
      return { status: 400, data: { error: 'sourceIdentity must identify an existing authenticated user.' } };
    }
    const authorizationId = randomId('FHIR-AUTH');
    const now = new Date().toISOString();
    beginSavepoint('create_fhir_authorization');
    try {
      db.prepare(`
        INSERT INTO study_fhir_authorizations (
          authorization_id, study_id, source_system, source_identity, purpose,
          legal_basis_reference, issuing_authority, supporting_reference,
          resource_types_json, operations_json, data_classification,
          effective_from, effective_to, status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_VERIFICATION', ?, ?)
      `).run(authorizationId, body.studyId, body.sourceSystem.trim(), body.sourceIdentity.trim(),
        body.purpose, body.legalBasisReference.trim(), body.issuingAuthority.trim(),
        body.supportingReference.trim(), JSON.stringify(body.resourceTypes),
        JSON.stringify(body.operations), body.dataClassification, body.effectiveFrom,
        body.effectiveTo || null, access.principal.id, now);
      db.prepare(`
        INSERT INTO study_fhir_authorization_events (
          event_id, authorization_id, event_type, status, actor_id, occurred_at
        ) VALUES (?, ?, 'AUTHORIZATION_CREATED', 'PENDING_VERIFICATION', ?, ?)
      `).run(randomId('FAEVT'), authorizationId, access.principal.id, now);
      audit(access.principal, 'CREATE_FHIR_AUTHORIZATION', 'FHIR_AUTHORIZATION', authorizationId, {
        studyId: body.studyId, purpose: body.purpose, sourceSystem: body.sourceSystem.trim(),
        sourceIdentity: body.sourceIdentity.trim(),
      });
      releaseSavepoint('create_fhir_authorization');
    } catch (error) {
      rollbackSavepoint('create_fhir_authorization');
      throw error;
    }
    return { status: 201, data: { authorizationId, status: 'PENDING_VERIFICATION' } };
  }

  const match = pathname.match(/^\/api\/fhir\/authorizations\/([^/]+)\/(history|verify|revoke)$/);
  if (!match || (match[2] === 'history' ? method !== 'GET' : method !== 'POST')) return null;
  const [, rawAuthorizationId, action] = match;
  const authorizationId = decodeURIComponent(rawAuthorizationId);
  const authorization = db.prepare(`
    SELECT * FROM study_fhir_authorizations WHERE authorization_id = ?
  `).get(authorizationId);
  if (!authorization) {
    return { status: 404, data: { error: 'FHIR authorization not found or access is not permitted.' } };
  }
  const access = authorized(headers, getApiPrincipal, authorization.study_id, 'fhir.authorization.manage');
  if (access.response) return access.response;
  if (action === 'history') {
    const events = db.prepare(`
      SELECT event_id, event_type, status, actor_id, occurred_at, reason
      FROM study_fhir_authorization_events
      WHERE authorization_id = ? ORDER BY rowid ASC
    `).all(authorizationId);
    return { status: 200, data: { authorizationId, events } };
  }
  const now = new Date().toISOString();
  if (action === 'verify') {
    if (authorization.status !== 'PENDING_VERIFICATION'
      || authorization.created_by === access.principal.id) {
      return { status: 409, data: { error: 'The authorization must be verified by a different authorized actor.' } };
    }
    beginSavepoint('verify_fhir_authorization');
    try {
      db.prepare(`
        UPDATE study_fhir_authorizations
        SET status = 'VERIFIED', verified_by = ?, verified_at = ?
        WHERE authorization_id = ?
      `).run(access.principal.id, now, authorizationId);
      db.prepare(`
        INSERT INTO study_fhir_authorization_events (
          event_id, authorization_id, event_type, status, actor_id, occurred_at
        ) VALUES (?, ?, 'AUTHORIZATION_VERIFIED', 'VERIFIED', ?, ?)
      `).run(randomId('FAEVT'), authorizationId, access.principal.id, now);
      audit(access.principal, 'VERIFY_FHIR_AUTHORIZATION', 'FHIR_AUTHORIZATION',
        authorizationId, { studyId: authorization.study_id, purpose: authorization.purpose });
      releaseSavepoint('verify_fhir_authorization');
    } catch (error) {
      rollbackSavepoint('verify_fhir_authorization');
      throw error;
    }
    return { status: 200, data: { authorizationId, status: 'VERIFIED', verifiedAt: now } };
  }

  if (authorization.status !== 'VERIFIED'
    || typeof body?.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 1000) {
    return { status: 409, data: { error: 'A verified authorization and revocation reason are required.' } };
  }
  beginSavepoint('revoke_fhir_authorization');
  try {
    db.prepare(`
      UPDATE study_fhir_authorizations
      SET status = 'REVOKED', revoked_by = ?, revoked_at = ?, revoked_reason = ?
      WHERE authorization_id = ?
    `).run(access.principal.id, now, body.reason.trim(), authorizationId);
    db.prepare(`
      INSERT INTO study_fhir_authorization_events (
        event_id, authorization_id, event_type, status, actor_id, occurred_at, reason
      ) VALUES (?, ?, 'AUTHORIZATION_REVOKED', 'REVOKED', ?, ?, ?)
    `).run(randomId('FAEVT'), authorizationId, access.principal.id, now, body.reason.trim());
    audit(access.principal, 'REVOKE_FHIR_AUTHORIZATION', 'FHIR_AUTHORIZATION', authorizationId, {
      studyId: authorization.study_id, reason: body.reason.trim(),
    });
    releaseSavepoint('revoke_fhir_authorization');
  } catch (error) {
    rollbackSavepoint('revoke_fhir_authorization');
    throw error;
  }
  return { status: 200, data: { authorizationId, status: 'REVOKED', revokedAt: now } };
}

function handleStudyScopedPermissions(pathname, method, body, searchParams, headers, requirePermission) {
  const approvalMatch = pathname.match(/^\/api\/study-permission-requests\/([^/]+)\/(approve|reject)$/);
  if (approvalMatch && method === 'POST') {
    const auth = requirePermission(headers, 'admin');
    if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
    const administrator = db.prepare(`
      SELECT user_id FROM users WHERE user_id = ? AND status = 'active'
    `).get(auth.principal.id);
    if (!administrator) {
      return { status: 403, data: { error: 'An active account-backed administrator is required.' } };
    }

    const requestId = decodeURIComponent(approvalMatch[1]);
    const request = db.prepare(`
      SELECT * FROM study_scoped_permission_requests WHERE request_id = ?
    `).get(requestId);
    if (!request) return { status: 404, data: { error: 'Permission request not found.' } };
    if (request.status !== 'PENDING') {
      return { status: 409, data: { error: 'Permission request is no longer pending.' } };
    }
    if (auth.principal.id === request.requested_by || auth.principal.id === request.user_id) {
      return { status: 403, data: { error: 'The requester and target cannot approve this permission request.' } };
    }
    if (!db.prepare(`
      SELECT 1 FROM user_study_access WHERE user_id = ? AND study_id = ?
    `).get(request.user_id, request.study_id)) {
      return { status: 409, data: { error: 'Target study access is no longer active.' } };
    }

    const changes = db.prepare(`
      SELECT permission_name AS permission, action
      FROM study_scoped_permission_request_items
      WHERE request_id = ?
      ORDER BY permission_name
    `).all(requestId);
    if (changes.length === 0) {
      return { status: 409, data: { error: 'Permission request contains no changes.' } };
    }

    const decision = approvalMatch[2];
    if (decision === 'reject'
      && body?.reason !== undefined
      && (typeof body.reason !== 'string' || body.reason.length > 1000)) {
      return { status: 400, data: { error: 'reason must be a string of at most 1000 characters.' } };
    }
    const now = new Date().toISOString();
    const status = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    const reason = decision === 'reject' ? (body?.reason?.trim() || null) : null;
    const savepoint = decision === 'approve'
      ? 'approve_study_permission_request'
      : 'reject_study_permission_request';
    beginSavepoint(savepoint);
    try {
      if (!db.prepare(`
        SELECT 1 FROM user_study_access WHERE user_id = ? AND study_id = ?
      `).get(request.user_id, request.study_id)) {
        rollbackSavepoint(savepoint);
        return { status: 409, data: { error: 'Target study access is no longer active.' } };
      }
      const decided = db.prepare(`
        UPDATE study_scoped_permission_requests
        SET status = ?, decided_by = ?, decided_at = ?, decision_reason = ?
        WHERE request_id = ? AND status = 'PENDING'
      `).run(status, auth.principal.id, now, reason, requestId);
      if (decided.changes !== 1) {
        rollbackSavepoint(savepoint);
        return { status: 409, data: { error: 'Permission request is no longer pending.' } };
      }

      if (decision === 'approve') {
        const permissionIds = new Map(db.prepare(`
          SELECT permission_id, name FROM permissions
        `).all().map((row) => [row.name, row.permission_id]));
        const insertGrant = db.prepare(`
          INSERT INTO user_study_scoped_permissions (
            user_id, study_id, permission_id, granted_by, granted_at
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id, study_id, permission_id) DO NOTHING
        `);
        const revokeGrant = db.prepare(`
          DELETE FROM user_study_scoped_permissions
          WHERE user_id = ? AND study_id = ? AND permission_id = ?
        `);
        for (const change of changes) {
          const permissionId = permissionIds.get(change.permission);
          if (!permissionId) {
            throw new Error(`Study-scoped permission definition is missing: ${change.permission}`);
          }
          if (change.action === 'GRANT') {
            insertGrant.run(request.user_id, request.study_id, permissionId, auth.principal.id, now);
          } else {
            revokeGrant.run(request.user_id, request.study_id, permissionId);
          }
        }
      }

      audit(auth.principal,
        decision === 'approve'
          ? 'APPROVE_STUDY_SCOPED_PERMISSION_REQUEST'
          : 'REJECT_STUDY_SCOPED_PERMISSION_REQUEST',
        'STUDY_SCOPED_PERMISSION_REQUEST',
        requestId,
        {
          requester: request.requested_by,
          approver: auth.principal.id,
          targetUser: request.user_id,
          studyId: request.study_id,
          permissions: changes,
          requestedAt: request.requested_at,
          decidedAt: now,
          action: decision === 'approve' ? 'APPLY_GRANTS_AND_REVOCATIONS' : 'REJECT',
          reason,
        });
      releaseSavepoint(savepoint);
    } catch (error) {
      rollbackSavepoint(savepoint);
      throw error;
    }
    return {
      status: 200,
      data: {
        requestId,
        userId: request.user_id,
        studyId: request.study_id,
        status,
        permissions: changes,
        requestedBy: request.requested_by,
        approvedBy: decision === 'approve' ? auth.principal.id : null,
        decidedAt: now,
      },
    };
  }

  if (pathname === '/api/study-permission-requests' && method === 'GET') {
    const auth = requirePermission(headers, 'admin');
    if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
    const studyId = searchParams.get('studyId') || '';
    if (!studyId || studyId.length > 200) {
      return { status: 400, data: { error: 'A valid studyId is required.' } };
    }
    const requests = db.prepare(`
      SELECT request_id, user_id, study_id, requested_by, requested_at, status
      FROM study_scoped_permission_requests
      WHERE study_id = ? AND status = 'PENDING'
      ORDER BY requested_at, request_id
    `).all(studyId).map((request) => ({
      requestId: request.request_id,
      userId: request.user_id,
      studyId: request.study_id,
      requestedBy: request.requested_by,
      requestedAt: request.requested_at,
      status: request.status,
      permissions: db.prepare(`
        SELECT permission_name AS permission, action
        FROM study_scoped_permission_request_items
        WHERE request_id = ?
        ORDER BY permission_name
      `).all(request.request_id),
    }));
    return { status: 200, data: { requests, total: requests.length } };
  }

  const match = pathname.match(/^\/api\/users\/([^/]+)\/study-permissions$/);
  if (!match || !['GET', 'PUT'].includes(method)) return null;
  const auth = requirePermission(headers, 'admin');
  if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
  const userId = decodeURIComponent(match[1]);
  if (!db.prepare('SELECT 1 FROM users WHERE user_id = ?').get(userId)) {
    return { status: 404, data: { error: 'User not found.' } };
  }
  const studyId = method === 'GET' ? (searchParams.get('studyId') || '') : body?.studyId;
  if (!studyId || studyId.length > 200) {
    return { status: 400, data: { error: 'A valid studyId is required.' } };
  }
  const studyAccessRows = db.prepare(`
    SELECT study_id FROM user_study_access WHERE user_id = ?
  `).all(userId);
  const matchingStudyIds = studyAccessRows
    .map((row) => row.study_id)
    .filter((assignedStudyId) => assignedStudyId === studyId);
  if (method === 'GET') {
    const assigned = db.prepare(`
      SELECT assignment.study_id, permission.name
      FROM user_study_scoped_permissions AS assignment
      JOIN permissions AS permission ON permission.permission_id = assignment.permission_id
      WHERE assignment.user_id = ? AND assignment.study_id = ?
    `).all(userId);
    return {
      status: 200,
      data: {
        userId,
        studyId,
        permissions: assigned.map((row) => row.name).sort(),
      },
    };
  }

  if (auth.principal.id === userId) {
    return { status: 403, data: { error: 'Administrators cannot request study-scoped permissions for their own account.' } };
  }
  const administrator = db.prepare(`
    SELECT user_id FROM users WHERE user_id = ? AND status = 'active'
  `).get(auth.principal.id);
  if (!administrator) {
    return { status: 403, data: { error: 'An active account-backed administrator is required.' } };
  }

  const requested = new Set();
  if (body.permissions !== undefined) {
    if (!Array.isArray(body.permissions) || body.permissions.some((value) => typeof value !== 'string')) {
      return { status: 400, data: { error: 'permissions must be an array of permission names.' } };
    }
    for (const permission of body.permissions) requested.add(permission);
  }
  if (body.bundles !== undefined) {
    if (!Array.isArray(body.bundles) || body.bundles.some((value) => typeof value !== 'string')) {
      return { status: 400, data: { error: 'bundles must be an array of bundle names.' } };
    }
    for (const bundle of body.bundles) {
      if (!Object.prototype.hasOwnProperty.call(CONSENT_PERMISSION_BUNDLES, bundle)) {
        return { status: 400, data: { error: 'One or more permission bundles are invalid.' } };
      }
      for (const permission of CONSENT_PERMISSION_BUNDLES[bundle]) requested.add(permission);
    }
  }
  const allowedPermissions = new Set([...CONSENT_PERMISSION_NAMES, ...FHIR_PERMISSION_NAMES]);
  if ([...requested].some((permission) => !allowedPermissions.has(permission))) {
    return { status: 400, data: { error: 'One or more study-scoped permissions are invalid.' } };
  }
  if (matchingStudyIds.length === 0) {
    return { status: 409, data: { error: 'Explicit study access must be assigned before study-scoped permissions.' } };
  }

  const permissionRows = db.prepare(`
    SELECT permission_id, name FROM permissions
    WHERE name IN (${[...allowedPermissions].map(() => '?').join(', ')})
  `).all(...allowedPermissions);
  const permissionIds = new Map(permissionRows.map((row) => [row.name, row.permission_id]));
  if ([...requested].some((permission) => !permissionIds.has(permission))) {
    return { status: 500, data: { error: 'Study-scoped permission definitions are not available.' } };
  }
  const existing = new Set(db.prepare(`
    SELECT permission.name
    FROM user_study_scoped_permissions AS assignment
    JOIN permissions AS permission ON permission.permission_id = assignment.permission_id
    WHERE assignment.user_id = ? AND assignment.study_id = ?
  `).all(userId, studyId).map((row) => row.name));
  const changes = [
    ...[...requested].filter((permission) => !existing.has(permission))
      .map((permission) => ({ permission, action: 'GRANT' })),
    ...[...existing].filter((permission) => !requested.has(permission))
      .map((permission) => ({ permission, action: 'REVOKE' })),
  ].sort((left, right) => left.permission.localeCompare(right.permission));
  if (changes.some((change) => !permissionIds.has(change.permission))) {
    return { status: 500, data: { error: 'Study-scoped permission definitions are not available.' } };
  }
  if (changes.length === 0) {
    return { status: 200, data: { userId, studyId, status: 'UNCHANGED', permissions: [...requested].sort() } };
  }
  if (db.prepare(`
    SELECT 1 FROM study_scoped_permission_requests
    WHERE user_id = ? AND study_id = ? AND status = 'PENDING'
  `).get(userId, studyId)) {
    return { status: 409, data: { error: 'A permission request is already pending for this user and study.' } };
  }

  const requestId = randomId('SPREQ');
  const now = new Date().toISOString();
  beginSavepoint('create_study_permission_request');
  try {
    db.prepare(`
      INSERT INTO study_scoped_permission_requests (
        request_id, user_id, study_id, requested_by, requested_at, status
      ) VALUES (?, ?, ?, ?, ?, 'PENDING')
    `).run(requestId, userId, studyId, auth.principal.id, now);
    const insertItem = db.prepare(`
      INSERT INTO study_scoped_permission_request_items (
        request_id, permission_id, permission_name, action
      ) VALUES (?, ?, ?, ?)
    `);
    for (const change of changes) {
      insertItem.run(requestId, permissionIds.get(change.permission), change.permission, change.action);
    }
    audit(auth.principal, 'REQUEST_STUDY_SCOPED_PERMISSION_CHANGE',
      'STUDY_SCOPED_PERMISSION_REQUEST', requestId, {
        requester: auth.principal.id,
        approver: null,
        targetUser: userId,
        studyId,
        permissions: changes,
        requestedAt: now,
        action: 'REQUEST_GRANTS_AND_REVOCATIONS',
      });
    releaseSavepoint('create_study_permission_request');
  } catch (error) {
    rollbackSavepoint('create_study_permission_request');
    throw error;
  }
  return {
    status: 202,
    data: {
      requestId,
      userId,
      studyId,
      status: 'PENDING',
      permissions: changes,
      requestedBy: auth.principal.id,
      requestedAt: now,
    },
  };
}

export function handleConsentApiRequest(pathname, method, body, searchParams, headers, requirePermission, getApiPrincipal) {
  return handleParticipantConsents(pathname, method, body, searchParams, headers, getApiPrincipal)
    || handleConsentHistory(pathname, method, body, headers, getApiPrincipal)
    || handleConsentConfiguration(pathname, method, body, searchParams, headers, getApiPrincipal)
    || handleConsentVersionActions(pathname, method, body, headers, getApiPrincipal)
    || handleFhirAuthorizationApi(pathname, method, body, searchParams, headers, getApiPrincipal)
    || handleStudyScopedPermissions(pathname, method, body, searchParams, headers, requirePermission);
}
