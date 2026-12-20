import crypto from 'node:crypto';
import { db } from './db.mjs';
import { syncClinicalTrialsGov, fetchStudyByNctId } from './connectors/clinicaltrials.mjs';
import { syncPubMedArticles } from './connectors/pubmed.mjs';
import { syncTciaCollections } from './connectors/tcia.mjs';
import { importCtriRecords } from './connectors/ctri.mjs';
import { FhirImportValidationError, importFhirResourceOrBundle } from './connectors/fhir.mjs';
import { runAiDataQualityAudit } from './services/aiQualityChecker.mjs';
import { logAuditEvent, getAuditEvents, verifyAuditTrail } from './services/audit.mjs';
import {
  authenticateUser,
  canAccessStudy,
  changeUserPassword,
  createPasswordResetToken,
  dispatchPasswordReset,
  expiredSessionCookie,
  getAccessibleStudyIds,
  getSessionIdFromHeaders,
  hashPassword,
  principalHasPermission,
  resetUserPassword,
  resolveSession,
  revokeSession,
  sessionCookie,
  validatePassword,
} from './services/auth.mjs';
import {
  createCsrfToken,
  isTrustedBrowserOrigin,
  validateCsrfToken,
} from './services/csrf.mjs';
import {
  hasActiveConsentForOperation,
  hasExplicitStudyAccess,
  normalizeStudyId,
  validateFhirAuthorization,
} from './services/consent.mjs';
import { handleConsentApiRequest } from './services/consentApi.mjs';

class RequestValidationError extends Error {}

function boundedInteger(value, { fallback, minimum = 0, maximum = 100 }) {
  if (value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new RequestValidationError(`Expected an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function boundedPagination(searchParams) {
  const limit = boundedInteger(searchParams.get('limit'), { fallback: 50, minimum: 1, maximum: 100 });
  const offset = boundedInteger(searchParams.get('offset'), { fallback: 0, minimum: 0, maximum: 100000 });
  return { limit, offset };
}

function hasAuthorizedClinicalDataAccess(headers) {
  return principalHasPermission(getApiPrincipal(headers), 'clinical.readwrite');
}

function getApiPrincipal(headers) {
  const sessionPrincipal = resolveSession(headers);
  if (sessionPrincipal) return sessionPrincipal;
  const authorization = headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (token && token === process.env.CLINIQ_ADMIN_TOKEN) {
    return { id: 'ENV-ADMIN', name: 'Configured Administrator', role: 'Administrator', permissions: new Set(['read', 'write', 'clinical.readwrite', 'admin']) };
  }
  if (token && token === process.env.CLINIQ_CLINICAL_DATA_TOKEN) {
    return { id: 'ENV-CLINICAL', name: 'Authorized Clinical Principal', role: 'Clinical Data Manager', globalClinicalAccess: true, permissions: new Set(['read', 'write', 'clinical.readwrite']) };
  }
  if (token && token === process.env.CLINIQ_SAFETY_TOKEN) {
    return { id: 'ENV-SAFETY', name: 'Safety Reviewer', role: 'Safety Reviewer', globalClinicalAccess: true, permissions: new Set(['read', 'write', 'clinical.readwrite']) };
  }
  if (token && token === process.env.CLINIQ_VIEWER_TOKEN) {
    return { id: 'ENV-VIEWER', name: 'Read-only Principal', role: 'Viewer', permissions: new Set(['read']) };
  }
  return null;
}

function requirePermission(headers, permission) {
  const principal = getApiPrincipal(headers);
  if (!principal) return { allowed: false, principal: null, status: 401, error: 'Authentication required.' };
  if (!principalHasPermission(principal, permission)) return { allowed: false, principal, status: 403, error: 'The authenticated principal lacks permission for this operation.' };
  return { allowed: true, principal };
}

function getTrialInterventions(rawJson) {
  const study = JSON.parse(rawJson || '{}');
  const values = study.protocolSection?.armsInterventionsModule?.interventions;
  return Array.isArray(values)
    ? values.map((intervention) => ({
      name: intervention.name || null,
      type: intervention.type || null,
    }))
    : [];
}

function getTrialCountries(locationsJson) {
  const locations = JSON.parse(locationsJson || '[]');
  return Array.isArray(locations)
    ? [...new Set(locations.map((location) => location.country).filter(Boolean))]
    : [];
}

function getStudyScope(principal, columnName) {
  const ids = getAccessibleStudyIds(principal);
  if (ids === null) return { predicate: '1 = 1', params: [] };
  if (ids.length === 0) return { predicate: '0 = 1', params: [] };
  const scopedIds = [...new Set(ids.flatMap((id) => [id, `ResearchStudy/${id}`]))];
  return {
    predicate: `${columnName} IN (${scopedIds.map(() => '?').join(', ')})`,
    params: scopedIds,
  };
}

function canAccessStudyAssociation(principal, studyId) {
  if (studyId === null || studyId === undefined || studyId === '') {
    return principalHasPermission(principal, 'admin');
  }
  return canAccessStudy(principal, studyId);
}

function getFhirResources(payload) {
  if (payload?.resourceType === 'Bundle' && Array.isArray(payload.entry)) {
    return payload.entry.map((entry) => entry?.resource).filter(Boolean);
  }
  return [payload];
}

function getFhirReferenceId(reference, resourceType) {
  if (typeof reference !== 'string') return null;
  const parts = reference.split('/').filter(Boolean);
  const typeIndex = parts.lastIndexOf(resourceType);
  return typeIndex >= 0 ? parts[typeIndex + 1] || null : null;
}

function collectPatientReferences(value, references = [], visited = new WeakSet()) {
  if (!value || typeof value !== 'object' || visited.has(value)) return references;
  visited.add(value);
  if (typeof value.reference === 'string') {
    const patientId = getFhirReferenceId(value.reference, 'Patient');
    if (patientId) references.push(patientId);
  }
  for (const child of Object.values(value)) {
    collectPatientReferences(child, references, visited);
  }
  return references;
}

function isFhirImportWithinStudyScope(payload, principal, studyId, authorization) {
  if (!hasExplicitStudyAccess(principal, studyId)) return false;
  let allowedResourceTypes;
  let allowedOperations;
  try {
    allowedResourceTypes = JSON.parse(authorization.resource_types_json);
    allowedOperations = JSON.parse(authorization.operations_json);
  } catch {
    return false;
  }
  if (!Array.isArray(allowedResourceTypes) || !Array.isArray(allowedOperations)) return false;
  const resources = getFhirResources(payload);
  if (!resources.length || resources.some((resource) => (
    !resource || !allowedResourceTypes.includes(resource.resourceType)
  ))) return false;

  const patientStudies = new Map();
  for (const resource of resources) {
    if (resource.resourceType !== 'ResearchSubject') continue;
    const patientId = getFhirReferenceId(resource.individual?.reference, 'Patient');
    const resourceStudyId = getFhirReferenceId(resource.study?.reference, 'ResearchStudy');
    if (!patientId || !resourceStudyId || normalizeStudyId(resourceStudyId) !== normalizeStudyId(studyId)) {
      return false;
    }
    const participant = db.prepare(`
      SELECT study_id FROM authorized_participants WHERE participant_id = ?
    `).get(patientId);
    if (participant && normalizeStudyId(participant.study_id) !== normalizeStudyId(studyId)) return false;
    patientStudies.set(patientId, studyId);
  }

  for (const resource of resources) {
    if (resource.resourceType === 'Patient') {
      if (typeof resource.id !== 'string') return false;
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(resource.id);
      if (!patientStudies.has(resource.id)
        && (!participant || normalizeStudyId(participant.study_id) !== normalizeStudyId(studyId))) {
        return false;
      }
    }
    if (resource.resourceType === 'Observation') {
      const patientId = getFhirReferenceId(resource.subject?.reference, 'Patient');
      if (!patientId) return false;
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(patientId);
      if (!patientStudies.has(patientId)
        && (!participant || normalizeStudyId(participant.study_id) !== normalizeStudyId(studyId))) {
        return false;
      }
      if (allowedOperations.includes('MAP_OBSERVATION_TO_LAB')
        && !hasActiveConsentForOperation(patientId, studyId, 'LAB_CREATE')) {
        return false;
      }
    }
    for (const patientId of collectPatientReferences(resource)) {
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(patientId);
      if (!patientStudies.has(patientId)
        && (!participant || normalizeStudyId(participant.study_id) !== normalizeStudyId(studyId))) {
        return false;
      }
    }
    if (resource.resourceType === 'ResearchSubject'
      && !allowedOperations.includes('MAP_PARTICIPANT')) return false;
  }
  return true;
}

function getParticipantInScope(principal, participantId) {
  const participant = db.prepare(`
    SELECT participant_id, study_id
    FROM authorized_participants
    WHERE participant_id = ?
  `).get(participantId);
  return participant && canAccessStudy(principal, participant.study_id) ? participant : null;
}

const VALID_VISIT_STATUSES = new Set(['Scheduled', 'Completed', 'Overdue', 'Missed']);
const VALID_AE_SEVERITIES = new Set(['Mild', 'Moderate', 'Severe']);
const VALID_AE_EXPECTEDNESS = new Set(['Expected', 'Unexpected']);
const VALID_EDC_SUBMISSION_STATUSES = new Set(['Submitted', 'Queried', 'Resolved', 'Locked']);
const VALID_REGULATORY_STATUSES = new Set([
  'draft',
  'submitted',
  'under_review',
  'queries_raised',
  'approved',
  'rejected',
  'withdrawn',
]);
const REGULATORY_STATUS_TRANSITIONS = {
  draft: new Set(['submitted', 'withdrawn']),
  submitted: new Set(['under_review', 'queries_raised', 'approved', 'rejected', 'withdrawn']),
  under_review: new Set(['queries_raised', 'approved', 'rejected', 'withdrawn']),
  queries_raised: new Set(['submitted', 'under_review', 'approved', 'rejected', 'withdrawn']),
  approved: new Set(),
  rejected: new Set(),
  withdrawn: new Set(),
};

function requireReasonText(body) {
  if (!body?.reason || typeof body.reason !== 'string' || !body.reason.trim()) {
    return null;
  }
  return body.reason.trim().slice(0, 1000);
}

function recordFieldAmendments(tableName, fkColumn, amendmentPrefix, entityId, amendments, reason, actorId, timestamp) {
  const statement = db.prepare(`
    INSERT INTO ${tableName} (
      amendment_id, ${fkColumn}, field_name, old_value, new_value, reason, corrected_by, corrected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const amendment of amendments) {
    statement.run(
      `${amendmentPrefix}-${crypto.randomUUID()}`,
      entityId,
      amendment.field,
      amendment.oldValue,
      amendment.newValue,
      reason,
      actorId,
      timestamp,
    );
  }
}

function collectPatchChanges(existing, body, fieldSpecs) {
  const updates = [];
  const params = [];
  const amendments = [];
  const providedFields = [];

  for (const spec of fieldSpecs) {
    if (!Object.prototype.hasOwnProperty.call(body || {}, spec.key)) continue;
    providedFields.push(spec.key);
    const rawValue = body[spec.key];
    const normalized = spec.normalize ? spec.normalize(rawValue) : (rawValue ?? null);
    if (spec.validate) {
      const validationError = spec.validate(normalized, existing);
      if (validationError) return { error: validationError };
    }
    const serializedOld = spec.serialize
      ? spec.serialize(existing[spec.column])
      : (existing[spec.column] !== null && existing[spec.column] !== undefined ? String(existing[spec.column]) : null);
    const serializedNew = spec.serialize
      ? spec.serialize(normalized)
      : (normalized !== null && normalized !== undefined ? String(normalized) : null);

    if (serializedOld !== serializedNew) {
      amendments.push({
        field: spec.column,
        oldValue: serializedOld,
        newValue: serializedNew,
      });
      updates.push(`${spec.column} = ?`);
      params.push(normalized);
    }
  }

  return { updates, params, amendments, providedFields };
}

/**
 * Handle incoming API requests and route to database/connectors
 */
export async function handleApiRequest(url, method, body = null, headers = {}) {
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const searchParams = parsedUrl.searchParams;

  try {
    const unsafeMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const sessionId = getSessionIdFromHeaders(headers);
    const cookiePrincipal = sessionId ? resolveSession(headers) : null;
    const isLoginRequest = pathname === '/api/auth/login' && method === 'POST';
    if (cookiePrincipal && unsafeMethod && !isLoginRequest) {
      if (!validateCsrfToken(sessionId, headers['x-csrf-token'])) {
        return { status: 403, data: { error: 'CSRF token is missing or invalid.' } };
      }
      if (!isTrustedBrowserOrigin(headers)) {
        return { status: 403, data: { error: 'Request origin is missing or not trusted.' } };
      }
    }

    const consentResponse = handleConsentApiRequest(
      pathname,
      method,
      body,
      searchParams,
      headers,
      requirePermission,
      getApiPrincipal,
    );
    if (consentResponse) return consentResponse;

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (
        (headers.origin !== undefined || headers.referer !== undefined)
        && !isTrustedBrowserOrigin(headers)
      ) {
        return { status: 403, data: { error: 'Request origin is not trusted.' } };
      }
      if (typeof body?.email !== 'string' || typeof body?.password !== 'string') {
        return { status: 400, data: { error: 'Email and password are required.' } };
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) || body.email.length > 254 || body.password.length > 128) {
        return { status: 400, data: { error: 'Email or password is invalid.' } };
      }
      const result = await authenticateUser(body.email, body.password, headers['x-client-ip'] || 'unknown');
      if (!result.success) {
        return {
          status: result.limited ? 429 : 401,
          data: { error: result.limited ? 'Too many login attempts. Try again later.' : 'Invalid email or password.' },
        };
      }
      const { principal } = result;
      return {
        status: 200,
        headers: { 'Set-Cookie': sessionCookie(result.sessionId) },
        data: {
          user: {
            id: principal.id,
            name: principal.name,
            email: principal.email,
            roles: principal.roles,
            permissions: [...principal.permissions],
          },
          csrfToken: createCsrfToken(result.sessionId),
          expiresAt: result.expiresAt,
        },
      };
    }

    if (pathname === '/api/auth/csrf' && method === 'GET') {
      const sessionId = getSessionIdFromHeaders(headers);
      if (!sessionId || !resolveSession(headers)) {
        return { status: 401, data: { error: 'Authentication required.' } };
      }
      return { status: 200, data: { csrfToken: createCsrfToken(sessionId) } };
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const principal = getApiPrincipal(headers);
      revokeSession(headers, principal);
      return {
        status: 200,
        headers: { 'Set-Cookie': expiredSessionCookie() },
        data: { success: true },
      };
    }

    if (pathname === '/api/auth/password-reset/request' && method === 'POST') {
      const email = typeof body?.email === 'string' && body.email.length <= 254 ? body.email : '';
      const tokenRecord = createPasswordResetToken(email);
      if (!dispatchPasswordReset(tokenRecord)) {
        return { status: 503, data: { error: 'Password reset delivery is not configured.' } };
      }
      return { status: 202, data: { message: 'If an active account matches, the reset request has been accepted.' } };
    }

    if (pathname === '/api/auth/password-reset/complete' && method === 'POST') {
      if (typeof body?.token !== 'string' || typeof body?.password !== 'string') {
        return { status: 400, data: { error: 'A reset token and new password are required.' } };
      }
      if (!validatePassword(body.password)) {
        return { status: 400, data: { error: 'Password must be 12-128 characters and contain no control characters.' } };
      }
      const success = await resetUserPassword(body.token, body.password);
      return success
        ? { status: 200, data: { success: true } }
        : { status: 400, data: { error: 'The reset request is invalid or expired.' } };
    }

    if (pathname === '/api/auth/password/change' && method === 'POST') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (typeof body?.currentPassword !== 'string' || typeof body?.newPassword !== 'string') {
        return { status: 400, data: { error: 'Current and new passwords are required.' } };
      }
      if (!validatePassword(body.newPassword)) {
        return { status: 400, data: { error: 'Password must be 12-128 characters and contain no control characters.' } };
      }
      const success = await changeUserPassword(auth.principal.id, body.currentPassword, body.newPassword);
      if (!success) return { status: 400, data: { error: 'Current password is incorrect or the account is unavailable.' } };
      return {
        status: 200,
        headers: { 'Set-Cookie': expiredSessionCookie() },
        data: { success: true, message: 'Password changed. Sign in again to continue.' },
      };
    }

    // 1. Health check
    if (pathname === '/api/health' && method === 'GET') {
      return { status: 200, data: { status: 'healthy', platform: 'CLINIQ Clinical Research Intelligence', version: '2.4.0', timestamp: new Date().toISOString() } };
    }
    if (pathname === '/api/health/readiness' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const integrity = verifyAuditTrail();
      const databaseIntegrity = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
      const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all();
      return {
        status: databaseIntegrity === 'ok' && foreignKeyViolations.length === 0 && integrity.valid ? 200 : 503,
        data: {
          status: databaseIntegrity === 'ok' && foreignKeyViolations.length === 0 && integrity.valid ? 'ready' : 'not-ready',
          databaseIntegrity: databaseIntegrity === 'ok',
          foreignKeyViolations: foreignKeyViolations.length,
          auditTrail: { valid: integrity.valid, total: integrity.total, invalidEvents: integrity.invalidEvents },
          timestamp: new Date().toISOString(),
        },
      };
    }

    // 2. Data Sources
    if (pathname === '/api/data-sources' && method === 'GET') {
      const rows = db.prepare('SELECT * FROM data_sources').all();
      return { status: 200, data: { sources: rows } };
    }

    if (pathname.startsWith('/api/data-sources/') && pathname.endsWith('/sync') && method === 'POST') {
      const sourceId = pathname.slice('/api/data-sources/'.length, -'/sync'.length);
      if (sourceId === 'clinicaltrials_gov') {
        boundedInteger(searchParams.get('pageSize'), { fallback: 10, minimum: 1, maximum: 25 });
      } else if (sourceId === 'pubmed_ncbi') {
        boundedInteger(searchParams.get('retmax'), { fallback: 10, minimum: 1, maximum: 25 });
      } else if (sourceId === 'tcia_imaging') {
        boundedInteger(searchParams.get('limit'), { fallback: 10, minimum: 1, maximum: 50 });
        boundedInteger(searchParams.get('seriesLimit'), { fallback: 10, minimum: 1, maximum: 50 });
      }
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      let result;

      if (sourceId === 'clinicaltrials_gov') {
        const query = searchParams.get('query') || 'oncology';
        const pageSize = boundedInteger(searchParams.get('pageSize'), { fallback: 10, minimum: 1, maximum: 25 });
        result = await syncClinicalTrialsGov({ queryTerm: query, pageSize });
        runAiDataQualityAudit();
        logAuditEvent({
          actorName: 'CLINIQ API',
          actorRole: 'System',
          action: 'SYNCHRONIZE_DATA_SOURCE',
          entityType: 'DATA_SOURCE',
          entityId: 'clinicaltrials_gov',
          details: { query, recordsRetrieved: result.recordsRetrieved },
        });
      } else if (sourceId === 'pubmed_ncbi') {
        const term = searchParams.get('term') || 'clinical trial oncology';
        const retmax = boundedInteger(searchParams.get('retmax'), { fallback: 10, minimum: 1, maximum: 25 });
        result = await syncPubMedArticles({ term, retmax });
        runAiDataQualityAudit();
        logAuditEvent({
          actorName: 'CLINIQ API',
          actorRole: 'System',
          action: 'SYNCHRONIZE_DATA_SOURCE',
          entityType: 'DATA_SOURCE',
          entityId: 'pubmed_ncbi',
          details: { term, recordsRetrieved: result.recordsRetrieved },
        });
      } else if (sourceId === 'tcia_imaging') {
        const limit = boundedInteger(searchParams.get('limit'), { fallback: 10, minimum: 1, maximum: 50 });
        const seriesLimit = boundedInteger(searchParams.get('seriesLimit'), { fallback: 10, minimum: 1, maximum: 50 });
        result = await syncTciaCollections({ limit, seriesLimit });
        logAuditEvent({
          actorName: 'CLINIQ API',
          actorRole: 'System',
          action: 'SYNCHRONIZE_DATA_SOURCE',
          entityType: 'DATA_SOURCE',
          entityId: 'tcia_imaging',
          details: { collectionsSynced: result.collectionsSynced },
        });
      } else {
        return { status: 400, data: { error: `Manual live sync not supported directly for source: ${sourceId}. Use import endpoint.` } };
      }

      return { status: 200, data: result };
    }

    // 3. Clinical Trials (ClinicalTrials.gov & CTRI)
    if (pathname === '/api/trials' && method === 'GET') {
      const page = boundedInteger(searchParams.get('page'), { fallback: 0, maximum: 100000 });
      const pageSize = boundedInteger(searchParams.get('pageSize'), { fallback: 10, minimum: 1, maximum: 100 });
      const offset = page * pageSize;
      const statusFilter = searchParams.get('status') || '';
      const phaseFilter = searchParams.get('phase') || '';
      const conditionFilter = searchParams.get('condition') || '';
      const interventionFilter = searchParams.get('intervention') || '';
      const countryFilter = searchParams.get('country') || '';
      const search = searchParams.get('q') || '';
      const sort = searchParams.get('sort') || 'updated';
      const sortExpressions = {
        updated: 'source_updated_at DESC, ingested_at DESC',
        title: 'LOWER(title) ASC, nct_id ASC',
        enrollment: 'enrollment_count DESC, source_updated_at DESC, ingested_at DESC',
      };
      if (!sortExpressions[sort]) {
        throw new RequestValidationError('Sort must be updated, title, or enrollment.');
      }

      let queryStr = 'SELECT * FROM clinical_trials WHERE 1=1';
      const params = [];

      if (statusFilter && statusFilter !== 'All') {
        queryStr += ' AND status = ?';
        params.push(statusFilter);
      }
      if (phaseFilter && phaseFilter !== 'All') {
        queryStr += ' AND phase LIKE ?';
        params.push(`%${phaseFilter}%`);
      }
      if (conditionFilter) {
        queryStr += ` AND EXISTS (
          SELECT 1 FROM json_each(COALESCE(conditions_json, '[]')) AS condition
          WHERE LOWER(condition.value) = LOWER(?)
        )`;
        params.push(conditionFilter);
      }
      if (interventionFilter) {
        queryStr += ` AND EXISTS (
          SELECT 1
          FROM json_each(COALESCE(
            json_extract(raw_json, '$.protocolSection.armsInterventionsModule.interventions'),
            '[]'
          )) AS intervention
          WHERE LOWER(json_extract(intervention.value, '$.name')) LIKE LOWER(?)
        )`;
        params.push(`%${interventionFilter}%`);
      }
      if (countryFilter) {
        queryStr += ` AND EXISTS (
          SELECT 1 FROM json_each(COALESCE(locations_json, '[]')) AS location
          WHERE LOWER(json_extract(location.value, '$.country')) = LOWER(?)
        )`;
        params.push(countryFilter);
      }
      if (search) {
        queryStr += ' AND (nct_id LIKE ? OR title LIKE ? OR sponsor_name LIKE ? OR conditions_json LIKE ? OR raw_json LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like, like, like);
      }

      const countQuery = queryStr.replace('SELECT *', 'SELECT COUNT(*) as count');
      const totalCount = db.prepare(countQuery).get(...params).count;

      queryStr += ` ORDER BY ${sortExpressions[sort]} LIMIT ? OFFSET ?`;
      params.push(pageSize, offset);

      const rows = db.prepare(queryStr).all(...params);

      return {
        status: 200,
        data: {
          trials: rows.map((r) => ({
            ...r,
            conditions: JSON.parse(r.conditions_json || '[]'),
            locations: JSON.parse(r.locations_json || '[]'),
            primary_outcomes: JSON.parse(r.primary_outcomes_json || '[]'),
            secondary_outcomes: JSON.parse(r.secondary_outcomes_json || '[]'),
            interventions: getTrialInterventions(r.raw_json),
            countries: getTrialCountries(r.locations_json),
          })),
          total: totalCount,
          page,
          pageSize,
        },
      };
    }

    if (pathname.startsWith('/api/trials/') && method === 'GET') {
      const nctId = pathname.replace('/api/trials/', '');
      if (!/^NCT\d{8}$/.test(nctId)) {
        return { status: 400, data: { error: 'Study ID must be an NCT followed by eight digits.' } };
      }
      const study = await fetchStudyByNctId(nctId);
      if (!study) {
        return { status: 404, data: { error: `Study ${nctId} not found in database or ClinicalTrials.gov` } };
      }
      return { status: 200, data: study };
    }

    if (pathname === '/api/ctri-trials' && method === 'GET') {
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 50, minimum: 1, maximum: 500 });
      const search = searchParams.get('q') || '';
      const phase = searchParams.get('phase') || '';
      const status = searchParams.get('status') || '';
      const country = searchParams.get('country') || '';
      let where = ' WHERE 1=1';
      const params = [];
      if (search) {
        where += ' AND (ctri_id LIKE ? OR title LIKE ? OR sponsor_name LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like);
      }
      if (phase) {
        where += ' AND phase = ?';
        params.push(phase);
      }
      if (status) {
        where += ' AND status = ?';
        params.push(status);
      }
      if (country) {
        where += ` AND EXISTS (
          SELECT 1 FROM json_each(COALESCE(locations_json, '[]')) AS location
          WHERE LOWER(json_extract(location.value, '$.country')) = LOWER(?)
        )`;
        params.push(country);
      }
      const total = db.prepare(`SELECT COUNT(*) AS count FROM ctri_trials${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT ctri_id, title, study_type, phase, status, sponsor_name,
               locations_json, registration_date, last_update_date, import_source, ingested_at
        FROM ctri_trials${where}
        ORDER BY registration_date DESC
        LIMIT ?
      `).all(...params, limit);
      return {
        status: 200,
        data: {
          trials: rows.map((row) => ({
            ...row,
            locations: JSON.parse(row.locations_json || '[]'),
            countries: getTrialCountries(row.locations_json),
          })),
          total,
          limit,
        },
      };
    }

    // 4. CTRI Import
    if (pathname === '/api/trials/import-ctri' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!Array.isArray(body) || body.length > 500) {
        return { status: 400, data: { error: 'CTRI import requires an array of at most 500 records.' } };
      }
      const result = importCtriRecords(body, 'manual_authorized_import');
      logAuditEvent({
        actorName: 'CLINIQ API',
        actorRole: 'System',
        action: 'IMPORT_CTRI_DATASET',
        entityType: 'REGISTRY',
        entityId: 'CTRI',
        details: { recordsImported: result.count },
      });
      return { status: 200, data: result };
    }

    if (pathname === '/api/ndct-trials' && method === 'GET') {
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 50, minimum: 1, maximum: 500 });
      const search = searchParams.get('q') || '';
      let where = '1 = 1';
      const params = [];
      if (search) {
        where += ' AND (ndct_id LIKE ? OR title LIKE ? OR sponsor_name LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like);
      }
      const total = db.prepare(`SELECT COUNT(*) AS count FROM ndct_trials WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT ndct_id, title, study_type, phase, status, sponsor_name,
               locations_json, registration_date, last_update_date, import_source, ingested_at
        FROM ndct_trials WHERE ${where}
        ORDER BY registration_date DESC, ndct_id ASC LIMIT ?
      `).all(...params, limit);
      return {
        status: 200,
        data: {
          trials: rows.map((row) => ({ ...row, locations: JSON.parse(row.locations_json || '[]') })),
          total,
          limit,
          limitation: 'Structured NDCT import only. No verified live NDCT API connector is configured.',
        },
      };
    }
    if (pathname === '/api/trials/import-ndct' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!Array.isArray(body) || body.length > 500) {
        return { status: 400, data: { error: 'NDCT import requires an array of at most 500 records.' } };
      }
      const now = new Date().toISOString();
      let inserted = 0;
      let rejected = 0;
      const validationErrors = [];
      db.exec('SAVEPOINT import_ndct_records');
      try {
        for (const [index, item] of body.entries()) {
          const ndctId = item?.ndctId || item?.ndct_id || item?.registrationNumber;
          const title = item?.title || item?.trialName;
          const status = item?.status;
          if (!item || typeof item !== 'object' || Array.isArray(item)
            || typeof ndctId !== 'string' || !ndctId.trim()
            || typeof title !== 'string' || !title.trim()
            || typeof status !== 'string' || !status.trim()) {
            rejected++;
            if (validationErrors.length < 20) {
              validationErrors.push({ index, error: 'NDCT record requires a registry ID, title, and status.' });
            }
            continue;
          }
          const locations = Array.isArray(item.locations) ? item.locations : [];
          const result = db.prepare(`
            INSERT INTO ndct_trials (
              ndct_id, title, study_type, phase, status, sponsor_name,
              locations_json, registration_date, last_update_date, raw_json,
              import_source, ingested_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'authorized_structured_import', ?)
            ON CONFLICT(ndct_id) DO NOTHING
          `).run(
            ndctId.trim(), title.trim(), item.studyType || null, item.phase || null,
            status.trim(), item.sponsorName || item.sponsor || null,
            JSON.stringify(locations), item.registrationDate || null,
            item.lastUpdateDate || null, JSON.stringify(item), now,
          );
          if (result.changes > 0) inserted++;
        }
        db.exec('RELEASE import_ndct_records');
      } catch (error) {
        db.exec('ROLLBACK TO import_ndct_records');
        db.exec('RELEASE import_ndct_records');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'IMPORT_NDCT_DATASET', entityType: 'REGISTRY', entityId: 'NDCT',
        details: { inserted, rejected },
      });
      return {
        status: 200,
        data: { success: rejected === 0, count: inserted, rejected, validationErrors },
      };
    }

    // 5. Publications (PubMed)
    if (pathname === '/api/publications' && method === 'GET') {
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 20, minimum: 1, maximum: 100 });
      const page = boundedInteger(searchParams.get('page'), { fallback: 0, maximum: 100000 });
      const search = searchParams.get('q') || '';
      let query = 'SELECT * FROM publications';
      let countQuery = 'SELECT COUNT(*) AS count FROM publications';
      const params = [];
      if (search) {
        const searchClause = ` WHERE pmid LIKE ? OR title LIKE ? OR journal LIKE ?
          OR doi LIKE ? OR authors_json LIKE ?`;
        query += searchClause;
        countQuery += searchClause;
        const like = `%${search}%`;
        params.push(like, like, like, like, like);
      }
      const total = db.prepare(countQuery).get(...params).count;
      const rows = db.prepare(`${query} ORDER BY ingested_at DESC LIMIT ? OFFSET ?`)
        .all(...params, limit, page * limit);
      return {
        status: 200,
        data: {
          publications: rows.map((r) => ({
            ...r,
            authors: JSON.parse(r.authors_json || '[]'),
          })),
          total,
          page,
          pageSize: limit,
        },
      };
    }

    // 6. Imaging (TCIA)
    if (pathname === '/api/imaging/collections' && method === 'GET') {
      const rows = db.prepare('SELECT * FROM imaging_collections ORDER BY collection_name ASC').all();
      const seriesOnlyCollectionIds = db.prepare(`
        SELECT DISTINCT series.collection_id
        FROM imaging_series AS series
        LEFT JOIN imaging_collections AS collection
          ON collection.collection_id = series.collection_id
        WHERE series.collection_id IS NOT NULL
          AND collection.collection_id IS NULL
        ORDER BY series.collection_id ASC
      `).all().map((row) => row.collection_id);
      return {
        status: 200,
        data: {
          collections: rows.map((r) => ({
            ...r,
            modalities: JSON.parse(r.modalities_json || '[]'),
          })),
          seriesOnlyCollectionIds,
        },
      };
    }

    if (pathname === '/api/imaging/series' && method === 'GET') {
      const collection = searchParams.get('collection') || '';
      let queryStr = `
        SELECT series_uid, collection_id, study_uid, modality, body_part_examined,
               series_description, image_count, manufacturer, source_url, ingested_at
        FROM imaging_series
      `;
      const params = [];
      if (collection) {
        queryStr += ' WHERE collection_id = ?';
        params.push(collection);
      }
      queryStr += ' ORDER BY image_count DESC LIMIT 30';
      const rows = db.prepare(queryStr).all(...params);
      return { status: 200, data: { series: rows } };
    }

    // 7. Authorized Participants
    if (pathname === '/api/participants' && method === 'GET') {
      if (!hasAuthorizedClinicalDataAccess(headers)) {
        return {
          status: 403,
          data: { error: 'Authorized participant data access is not configured for this request.' },
        };
      }
      const principal = getApiPrincipal(headers);
      const studyId = searchParams.get('studyId') || '';
      const statusFilter = searchParams.get('status') || '';
      if (studyId && !canAccessStudy(principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (statusFilter) { where += ' AND status = ?'; params.push(statusFilter); }
      const totalCount = db.prepare(`SELECT COUNT(*) AS count FROM authorized_participants WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM authorized_participants
        WHERE ${where}
        ORDER BY enrollment_date DESC, participant_id ASC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          participants: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
          note: totalCount === 0 ? 'No authorized participant dataset is connected.' : undefined,
        },
      };
    }

    const fhirPatientExportMatch = pathname.match(/^\/api\/fhir\/Patient\/([^/]+)$/);
    if (fhirPatientExportMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = decodeURIComponent(fhirPatientExportMatch[1]);
      const participant = getParticipantInScope(auth.principal, participantId);
      if (!participant) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      if (!hasActiveConsentForOperation(participantId, participant.study_id, 'LAB_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for FHIR export.' } };
      }
      const labs = db.prepare(`
        SELECT * FROM authorized_labs
        WHERE participant_id = ? ORDER BY collected_at ASC
      `).all(participantId);
      const now = new Date().toISOString();
      const resources = [
        {
          resourceType: 'Patient',
          id: participant.participant_id,
          gender: participant.gender || 'unknown',
        },
        {
          resourceType: 'ResearchSubject',
          id: `RS-${participant.participant_id}`,
          status: participant.status === 'Withdrawn' ? 'withdrawn' : 'on-study',
          individual: { reference: `Patient/${participant.participant_id}` },
          study: { reference: `ResearchStudy/${participant.study_id}` },
        },
        ...labs.map((lab, index) => ({
          resourceType: 'Observation',
          id: lab.lab_id || `LAB-${index + 1}`,
          status: 'final',
          code: { text: lab.test_name },
          subject: { reference: `Patient/${participant.participant_id}` },
          effectiveDateTime: lab.collected_at,
          valueQuantity: {
            value: lab.value,
            unit: lab.unit || undefined,
          },
          referenceRange: lab.reference_range ? [{ text: lab.reference_range }] : undefined,
        })),
      ];
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'EXPORT_FHIR_PATIENT_BUNDLE', entityType: 'PARTICIPANT', entityId: participantId,
        details: { resourceCount: resources.length, patientId: participantId },
      });
      return {
        status: 200,
        data: {
          resourceType: 'Bundle',
          type: 'collection',
          id: `BUNDLE-${participantId}`,
          timestamp: now,
          total: resources.length,
          entry: resources.map((resource) => ({ resource })),
        },
      };
    }

    if (pathname === '/api/participants/import-fhir' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (typeof body?.authorizationId !== 'string'
        || typeof body?.studyId !== 'string'
        || typeof body?.purpose !== 'string'
        || typeof body?.sourceSystem !== 'string'
        || !body.resource) {
        return {
          status: 400,
          data: { error: 'authorizationId, studyId, purpose, sourceSystem, and resource are required.' },
        };
      }
      const authorization = validateFhirAuthorization(
        body.authorizationId,
        auth.principal,
        body.studyId,
        body.purpose,
        body.sourceSystem,
      );
      if (!authorization) {
        return { status: 403, data: { error: 'FHIR import is not authorized for this study and purpose.' } };
      }
      let permittedOperations;
      try {
        permittedOperations = JSON.parse(authorization.operations_json);
      } catch {
        return { status: 403, data: { error: 'FHIR import is not authorized for this study and purpose.' } };
      }
      if (!Array.isArray(permittedOperations)
        || !permittedOperations.includes('PERSIST_RESOURCE')
        || !isFhirImportWithinStudyScope(body.resource, auth.principal, body.studyId, authorization)) {
        return { status: 403, data: { error: 'FHIR resources are outside the verified authorization scope.' } };
      }
      const result = importFhirResourceOrBundle(body.resource, body.sourceSystem, {
        authorizationId: authorization.authorization_id,
        studyId: body.studyId,
        purpose: authorization.purpose,
        dataClassification: authorization.data_classification,
        sourceIdentity: authorization.source_identity,
        actorId: auth.principal.id,
        operations: permittedOperations,
      });
      logAuditEvent({
        actorId: auth.principal.id,
        actorName: auth.principal.name,
        actorRole: auth.principal.role,
        action: 'IMPORT_FHIR_BUNDLE',
        entityType: 'PARTICIPANTS',
        entityId: 'FHIR_BUNDLE',
        details: {
          authorizationId: authorization.authorization_id,
          studyId: authorization.study_id,
          purpose: authorization.purpose,
          ...result,
        },
      });
      return { status: 200, data: result };
    }

    if (pathname === '/api/participants' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.participantId || !body?.status) {
        return { status: 400, data: { error: 'participantId and status are required.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body, 'consentVersion')
        || Object.prototype.hasOwnProperty.call(body, 'consentDate')) {
        return { status: 400, data: { error: 'Legacy consent metadata cannot be set through participant import.' } };
      }
      const existing = db.prepare('SELECT study_id FROM authorized_participants WHERE participant_id = ?')
        .get(body.participantId);
      if (existing) {
        if (!canAccessStudy(auth.principal, existing.study_id)) {
          return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
        }
        if (Object.prototype.hasOwnProperty.call(body, 'studyId')
          && body.studyId !== existing.study_id) {
          return { status: 409, data: { error: 'A participant study association cannot be changed through this endpoint.' } };
        }
      } else if (typeof body.studyId !== 'string' || !body.studyId.trim() || body.studyId.length > 200) {
        return { status: 400, data: { error: 'A valid studyId is required when creating a participant.' } };
      }
      const studyId = existing ? existing.study_id : body.studyId.trim();
      if (!canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const now = new Date().toISOString();
      if (existing) {
        db.prepare(`
          UPDATE authorized_participants SET
          cohort = ?, gender = ?, age = ?, enrollment_date = ?, status = ?, updated_at = ?
          WHERE participant_id = ? AND study_id = ?
        `).run(body.cohort || null, body.gender || null, body.age ?? null,
          body.enrollmentDate || null, body.status, now, body.participantId, studyId);
      } else {
        db.prepare(`
          INSERT INTO authorized_participants (
            participant_id, study_id, cohort, gender, age, enrollment_date,
            status, consent_version, consent_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
        `).run(body.participantId, studyId, body.cohort || null, body.gender || null,
          body.age ?? null, body.enrollmentDate || null, body.status, now, now);
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPSERT_PARTICIPANT', entityType: 'PARTICIPANT', entityId: body.participantId,
        details: { studyId, status: body.status, associationPreserved: Boolean(existing) },
      });
      return { status: 200, data: db.prepare('SELECT * FROM authorized_participants WHERE participant_id = ?').get(body.participantId) };
    }

    const participantDetailMatch = pathname.match(/^\/api\/participants\/([^/]+)$/);
    const participantDetailId = participantDetailMatch ? decodeURIComponent(participantDetailMatch[1]) : null;
    const isReservedParticipantSubpath = participantDetailId !== null
      && ['labs', 'visits', 'import-fhir'].includes(participantDetailId);
    if (participantDetailMatch && !isReservedParticipantSubpath && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participant = db.prepare(`
        SELECT participant_id, study_id, cohort, gender, age, enrollment_date, status,
               consent_version, consent_date, created_at, updated_at
        FROM authorized_participants WHERE participant_id = ?
      `).get(participantDetailId);
      if (!participant || !canAccessStudy(auth.principal, participant.study_id)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      return { status: 200, data: participant };
    }

    if (participantDetailMatch && !isReservedParticipantSubpath && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const existing = db.prepare('SELECT * FROM authorized_participants WHERE participant_id = ?').get(participantDetailId);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'consentVersion')
        || Object.prototype.hasOwnProperty.call(body || {}, 'consentDate')) {
        return { status: 400, data: { error: 'Legacy consent metadata cannot be set through participant updates.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'studyId')
        && normalizeStudyId(String(body.studyId || '')) !== normalizeStudyId(existing.study_id)) {
        return { status: 409, data: { error: 'A participant study association cannot be changed through this endpoint.' } };
      }
      const allowed = ['cohort', 'gender', 'age', 'enrollmentDate', 'status'];
      const updates = [];
      const params = [];
      const providedFields = [];
      for (const key of allowed) {
        if (!Object.prototype.hasOwnProperty.call(body || {}, key)) continue;
        providedFields.push(key);
        if (key === 'status') {
          if (typeof body.status !== 'string' || !body.status.trim()) {
            return { status: 400, data: { error: 'status must be a non-empty string.' } };
          }
          updates.push('status = ?');
          params.push(body.status.trim());
        } else if (key === 'age') {
          if (body.age !== null && (!Number.isInteger(Number(body.age)) || Number(body.age) < 0 || Number(body.age) > 130)) {
            return { status: 400, data: { error: 'age must be an integer between 0 and 130 or null.' } };
          }
          updates.push('age = ?');
          params.push(body.age === null ? null : Number(body.age));
        } else {
          const columnMap = { cohort: 'cohort', gender: 'gender', enrollmentDate: 'enrollment_date' };
          updates.push(`${columnMap[key]} = ?`);
          params.push(body[key] === '' || body[key] === undefined ? null : body[key]);
        }
      }
      if (providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      updates.push('updated_at = ?');
      params.push(new Date().toISOString(), participantDetailId);
      db.prepare(`UPDATE authorized_participants SET ${updates.join(', ')} WHERE participant_id = ?`).run(...params);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_PARTICIPANT', entityType: 'PARTICIPANT', entityId: participantDetailId,
        details: { updatedFields: providedFields },
      });
      return { status: 200, data: db.prepare('SELECT * FROM authorized_participants WHERE participant_id = ?').get(participantDetailId) };
    }

    if (pathname === '/api/participants/labs' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = searchParams.get('participantId') || '';
      if (participantId && !getParticipantInScope(auth.principal, participantId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const testFilter = searchParams.get('testName') || '';
      const scope = getStudyScope(auth.principal, 'participant.study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (participantId) { where += ' AND lab.participant_id = ?'; params.push(participantId); }
      if (testFilter) { where += ' AND lab.test_name LIKE ?'; params.push(`%${testFilter}%`); }
      const countQuery = `
        SELECT COUNT(*) AS count
        FROM authorized_labs AS lab
        JOIN authorized_participants AS participant
          ON participant.participant_id = lab.participant_id
        WHERE ${where}
      `;
      const totalCount = db.prepare(countQuery).get(...params).count;
      const query = `
        SELECT lab.*
        FROM authorized_labs AS lab
        JOIN authorized_participants AS participant
          ON participant.participant_id = lab.participant_id
        WHERE ${where}
        ORDER BY lab.collected_at DESC, lab.lab_id ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(query).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          labs: rows || [],
          items: rows || [],
          total: totalCount,
          limit,
          offset,
          hasMore: offset + (rows || []).length < totalCount,
        },
      };
    }
    if (pathname === '/api/participants/labs' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.participantId || !body?.testName || body.value === undefined || !body?.collectedAt) {
        return { status: 400, data: { error: 'participantId, testName, value, and collectedAt are required.' } };
      }
      if (!Number.isFinite(Number(body.value))) return { status: 400, data: { error: 'value must be numeric.' } };
      if (!getParticipantInScope(auth.principal, body.participantId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(body.participantId);
      if (!participant
        || !hasExplicitStudyAccess(auth.principal, participant.study_id)
        || !hasActiveConsentForOperation(body.participantId, participant.study_id, 'LAB_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const id = body.labId || `LAB-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO authorized_labs (
          lab_id, participant_id, test_name, value, unit, reference_range, flag, collected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.participantId, body.testName, Number(body.value),
        body.unit || null, body.referenceRange || null, body.flag || null, body.collectedAt);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_PARTICIPANT_LAB', entityType: 'PARTICIPANT_LAB', entityId: id,
        details: { participantId: body.participantId, testName: body.testName },
      });
      return { status: 201, data: db.prepare('SELECT * FROM authorized_labs WHERE lab_id = ?').get(id) };
    }

    const labDetailMatch = pathname.match(/^\/api\/participants\/labs\/([^/]+)$/);
    if (labDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const labId = decodeURIComponent(labDetailMatch[1]);
      const lab = db.prepare(`
        SELECT lab.*, participant.study_id
        FROM authorized_labs AS lab
        JOIN authorized_participants AS participant ON participant.participant_id = lab.participant_id
        WHERE lab.lab_id = ?
      `).get(labId);
      if (!lab || !canAccessStudy(auth.principal, lab.study_id)) {
        return { status: 404, data: { error: 'Laboratory observation not found or access is not permitted.' } };
      }
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM lab_amendments
        WHERE lab_id = ?
        ORDER BY corrected_at ASC, rowid ASC
      `).all(labId);
      return { status: 200, data: { ...lab, amendments } };
    }

    if (labDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const labId = decodeURIComponent(labDetailMatch[1]);
      const existing = db.prepare(`
        SELECT lab.*, participant.study_id
        FROM authorized_labs AS lab
        JOIN authorized_participants AS participant ON participant.participant_id = lab.participant_id
        WHERE lab.lab_id = ?
      `).get(labId);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Laboratory observation not found or access is not permitted.' } };
      }
      const participant = db.prepare('SELECT study_id FROM authorized_participants WHERE participant_id = ?').get(existing.participant_id);
      if (!participant
        || !hasExplicitStudyAccess(auth.principal, participant.study_id)
        || !hasActiveConsentForOperation(existing.participant_id, participant.study_id, 'LAB_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'testName',
          column: 'test_name',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'testName must be a non-empty string.' : null),
        },
        {
          key: 'value',
          column: 'value',
          normalize: (v) => (v === null || v === undefined || v === '' ? NaN : Number(v)),
          validate: (v) => (!Number.isFinite(v) ? 'value must be numeric.' : null),
        },
        { key: 'unit', column: 'unit', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'referenceRange', column: 'reference_range', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'flag', column: 'flag', normalize: (v) => (v === '' || v === undefined ? null : v) },
        {
          key: 'collectedAt',
          column: 'collected_at',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'collectedAt must be a non-empty timestamp string.' : null),
        },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      const reason = requireReasonText(body);
      if (!reason) return { status: 400, data: { error: 'A correction reason is required.' } };
      if (changes.amendments.length === 0) {
        const amendments = db.prepare(`
          SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
          FROM lab_amendments WHERE lab_id = ? ORDER BY corrected_at ASC, rowid ASC
        `).all(labId);
        return { status: 200, data: { ...existing, amendments } };
      }
      const now = new Date().toISOString();
      db.exec('SAVEPOINT amend_lab');
      try {
        db.prepare(`UPDATE authorized_labs SET ${changes.updates.join(', ')} WHERE lab_id = ?`)
          .run(...changes.params, labId);
        recordFieldAmendments('lab_amendments', 'lab_id', 'LAB-AMD', labId, changes.amendments, reason, auth.principal.id, now);
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: 'AMEND_PARTICIPANT_LAB', entityType: 'PARTICIPANT_LAB', entityId: labId,
          details: { participantId: existing.participant_id, amendments: changes.amendments, reason },
        });
        db.exec('RELEASE amend_lab');
      } catch (error) {
        db.exec('ROLLBACK TO amend_lab');
        db.exec('RELEASE amend_lab');
        throw error;
      }
      const updated = db.prepare('SELECT * FROM authorized_labs WHERE lab_id = ?').get(labId);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM lab_amendments WHERE lab_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(labId);
      return { status: 200, data: { ...updated, study_id: existing.study_id, amendments } };
    }

    if (pathname === '/api/cdisc/odm' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const scope = getStudyScope(auth.principal, 'study_id');
      const forms = db.prepare(`
        SELECT * FROM edc_forms
        WHERE ${scope.predicate}
        ORDER BY created_at ASC
      `).all(...scope.params);
      const odm = {
        odmVersion: '1.3.2',
        standard: 'CDISC ODM',
        generatedAt: new Date().toISOString(),
        forms: forms.map((form) => ({
          OID: form.form_id,
          studyId: form.study_id,
          name: form.title,
          version: form.version,
          schema: JSON.parse(form.schema_json || '{}'),
        })),
        note: 'Metadata export only. A CDISC-certified ODM validation/export pipeline is not configured.',
      };
      return { status: 200, data: odm };
    }
    if (pathname === '/api/cdisc/odm/import' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { status: 400, data: { error: 'A CDISC ODM JSON document object is required.' } };
      }
      if (body.odmVersion !== '1.3.2' || body.standard !== 'CDISC ODM'
        || !Array.isArray(body.forms) || body.forms.length > 500) {
        return { status: 400, data: { error: 'Payload must be CDISC ODM 1.3.2 metadata with a forms array.' } };
      }
      let inserted = 0;
      let rejected = 0;
      const errors = [];
      db.exec('SAVEPOINT import_cdisc_odm');
      try {
        for (const [index, form] of body.forms.entries()) {
          if (!form || typeof form.studyId !== 'string' || !canAccessStudy(auth.principal, form.studyId)
            || typeof form.OID !== 'string' || !form.OID
            || typeof form.name !== 'string' || !form.name
            || typeof form.version !== 'string' || !form.version
            || !form.schema || typeof form.schema !== 'object' || Array.isArray(form.schema)) {
            rejected++;
            if (errors.length < 20) errors.push({ index, error: 'Invalid ODM form or study scope.' });
            continue;
          }
          const result = db.prepare(`
            INSERT INTO edc_forms (form_id, study_id, title, version, schema_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(form_id) DO NOTHING
          `).run(form.OID, form.studyId, form.name, form.version, JSON.stringify(form.schema), new Date().toISOString());
          if (result.changes > 0) inserted++;
        }
        db.exec('RELEASE import_cdisc_odm');
      } catch (error) {
        db.exec('ROLLBACK TO import_cdisc_odm');
        db.exec('RELEASE import_cdisc_odm');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'IMPORT_CDISC_ODM', entityType: 'CDISC_ODM', entityId: 'ODM',
        details: { received: body.forms.length, inserted, rejected },
      });
      return {
        status: 200,
        data: { success: rejected === 0, inserted, rejected, validationErrors: errors },
      };
    }

    // 8. Executive Dashboard Stats (Calculated from Real Source Records)
    if (pathname === '/api/dashboard/stats' && method === 'GET') {
      const totalTrials = db.prepare('SELECT COUNT(*) as count FROM clinical_trials').get().count;
      const recruitingTrials = db.prepare("SELECT COUNT(*) as count FROM clinical_trials WHERE status = 'RECRUITING'").get().count;
      const completedTrials = db.prepare("SELECT COUNT(*) as count FROM clinical_trials WHERE status = 'COMPLETED'").get().count;
      const activeTrials = db.prepare("SELECT COUNT(*) as count FROM clinical_trials WHERE status IN ('ACTIVE_NOT_RECRUITING', 'RECRUITING', 'ENROLLING_BY_INVITATION')").get().count;

      const totalPublications = db.prepare('SELECT COUNT(*) as count FROM publications').get().count;
      const totalCollections = db.prepare('SELECT COUNT(*) as count FROM imaging_collections').get().count;
      const totalSeries = db.prepare('SELECT COUNT(*) as count FROM imaging_series').get().count;
      const totalParticipants = db.prepare('SELECT COUNT(*) as count FROM authorized_participants').get().count;
      const pendingQueries = db.prepare("SELECT COUNT(*) as count FROM edc_submissions WHERE status = 'Queried'").get().count;
      const openAiFindings = db.prepare("SELECT COUNT(*) as count FROM ai_data_quality_findings WHERE status = 'open'").get().count;

      // Phase distribution
      const phaseRows = db.prepare(`
        SELECT phase, COUNT(*) as count
        FROM clinical_trials
        WHERE phase IS NOT NULL AND phase != '' AND phase != 'NOT_APPLICABLE'
        GROUP BY phase
        ORDER BY count DESC
      `).all();
      const statusRows = db.prepare(`
        SELECT status, COUNT(*) AS count
        FROM clinical_trials
        GROUP BY status
        ORDER BY count DESC, status ASC
      `).all();
      const modalityRows = db.prepare(`
        SELECT modality, COUNT(*) AS count
        FROM imaging_series
        WHERE modality IS NOT NULL AND modality != ''
        GROUP BY modality
        ORDER BY count DESC, modality ASC
      `).all();
      const conditionCounts = new Map();
      for (const row of db.prepare('SELECT conditions_json FROM clinical_trials').all()) {
        for (const condition of JSON.parse(row.conditions_json || '[]')) {
          if (typeof condition === 'string' && condition.trim()) {
            conditionCounts.set(condition, (conditionCounts.get(condition) || 0) + 1);
          }
        }
      }
      const conditionRows = [...conditionCounts.entries()]
        .map(([condition, count]) => ({ condition, count }))
        .sort((left, right) => right.count - left.count || left.condition.localeCompare(right.condition))
        .slice(0, 8);

      // Recent real trials
      const recentTrials = db.prepare(`
        SELECT nct_id, title, status, phase, sponsor_name, enrollment_count, enrollment_type,
               source_updated_at, source_url, study_type
        FROM clinical_trials
        ORDER BY source_updated_at DESC, ingested_at DESC
        LIMIT 6
      `).all();
      const recentPublications = db.prepare(`
        SELECT pmid, title, journal, pub_date, doi, source_url, ingested_at
        FROM publications
        ORDER BY ingested_at DESC
        LIMIT 5
      `).all();
      const recentImagingCollections = db.prepare(`
        SELECT collection_id, collection_name, source_url, last_sync
        FROM imaging_collections
        ORDER BY last_sync DESC, collection_name ASC
        LIMIT 5
      `).all();

      // Data sources summary
      const sources = db.prepare(`
        SELECT id, name, type, status, last_sync, last_attempt, records_retrieved,
               records_validated, records_rejected, error_message, source_url
        FROM data_sources
      `).all();

      return {
        status: 200,
        data: {
          metrics: {
            registeredStudiesRetrieved: totalTrials,
            recruitingStudies: recruitingTrials,
            activeStudies: activeTrials,
            completedStudies: completedTrials,
            publicationsRetrieved: totalPublications,
            imagingCollectionsRetrieved: totalCollections,
            imagingSeriesRetrieved: totalSeries,
            authorizedParticipantsImported: totalParticipants,
            pendingDataQueries: pendingQueries,
            openQualityFindings: openAiFindings,
          },
          phaseDistribution: phaseRows,
          statusDistribution: statusRows,
          conditionDistribution: conditionRows,
          imagingModalityDistribution: modalityRows,
          recentTrials,
          recentPublications,
          recentImagingCollections,
          sources,
          calculatedAt: new Date().toISOString(),
        },
      };
    }

    // 8A. Recruitment, retention, compliance and traceability analytics
    if (pathname === '/api/accrual-summary' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = scope.predicate;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      const totalEnrolled = db.prepare(`SELECT COUNT(*) AS count FROM authorized_participants WHERE ${where}`).get(...params).count;
      const activelyRecruiting = db.prepare(`SELECT COUNT(*) AS count FROM authorized_participants WHERE ${where} AND LOWER(status) IN ('enrolled','active','recruiting')`).get(...params).count;
      const completed = db.prepare(`SELECT COUNT(*) AS count FROM authorized_participants WHERE ${where} AND LOWER(status) = 'completed'`).get(...params).count;
      const withdrawn = db.prepare(`SELECT COUNT(*) AS count FROM authorized_participants WHERE ${where} AND LOWER(status) = 'withdrawn'`).get(...params).count;
      const byCohort = db.prepare(`
        SELECT COALESCE(cohort, 'Unassigned') AS cohort, COUNT(*) AS count
        FROM authorized_participants WHERE ${where}
        GROUP BY COALESCE(cohort, 'Unassigned') ORDER BY count DESC, cohort ASC
      `).all(...params).map((row) => ({ cohort: row.cohort, count: row.count }));
      const byPhase = db.prepare(`
        SELECT COALESCE(phase, 'Unreported') AS phase, COUNT(*) AS count
        FROM clinical_trials
        GROUP BY COALESCE(phase, 'Unreported') ORDER BY count DESC, phase ASC
      `).all().map((row) => ({ phase: row.phase, count: row.count }));
      return {
        status: 200,
        data: { totalEnrolled, activelyRecruiting, completed, withdrawn, byCohort, byPhase },
      };
    }

    if (pathname === '/api/analytics/retention' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const scope = getStudyScope(auth.principal, 'visit.study_id');
      const params = [...scope.params];
      const rows = db.prepare(`
        SELECT visit.participant_id, visit.study_id,
               COUNT(*) AS visit_count,
               SUM(CASE WHEN LOWER(visit.status)='completed' THEN 1 ELSE 0 END) AS completed_visits,
               SUM(CASE WHEN LOWER(visit.status)='missed' THEN 1 ELSE 0 END) AS missed_visits,
               SUM(CASE WHEN LOWER(visit.status)='overdue' THEN 1 ELSE 0 END) AS overdue_visits
        FROM authorized_visits AS visit
        WHERE ${scope.predicate}
        GROUP BY visit.participant_id, visit.study_id
        ORDER BY visit.study_id ASC, visit.participant_id ASC
      `).all(...params);
      const retained = rows.filter((row) => (
        row.visit_count > 0
        && row.completed_visits > 0
        && row.missed_visits + row.overdue_visits < row.completed_visits
      )).length;
      return {
        status: 200,
        data: {
          participants: rows,
          retainedParticipants: retained,
          participantsWithVisits: rows.length,
          retentionRate: rows.length ? Number(((retained / rows.length) * 100).toFixed(2)) : 0,
        },
      };
    }

    if (pathname === '/api/analytics/protocol-compliance' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const scope = getStudyScope(auth.principal, 'study_id');
      const params = [...scope.params];
      const deviations = db.prepare(`
        SELECT COUNT(*) AS total,
          SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS openCount,
          SUM(CASE WHEN status='resolved' THEN 1 ELSE 0 END) AS resolvedCount,
          SUM(CASE WHEN severity='critical' THEN 1 ELSE 0 END) AS criticalCount
        FROM protocol_deviations WHERE ${scope.predicate}
      `).get(...params);
      const visits = db.prepare(`
        SELECT COUNT(*) AS total,
          SUM(CASE WHEN LOWER(status)='completed' THEN 1 ELSE 0 END) AS completedCount,
          SUM(CASE WHEN LOWER(status)='missed' OR LOWER(status)='overdue' THEN 1 ELSE 0 END) AS missedCount
        FROM authorized_visits WHERE ${scope.predicate}
      `).get(...params);
      const openRate = deviations.total
        ? Number(((deviations.openCount / deviations.total) * 100).toFixed(2))
        : 0;
      return {
        status: 200,
        data: {
          deviations: { ...deviations, openRate },
          visits: { ...visits },
          complianceRate: visits.total
            ? Number((((visits.completedCount || 0) / visits.total) * 100).toFixed(2))
            : 100,
        },
      };
    }

    if (pathname === '/api/analytics/ayurveda-traceability' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const scope = getStudyScope(auth.principal, 'formulation.study_id');
      const params = [...scope.params];
      const formulations = db.prepare(`
        SELECT formulation.formulation_id, formulation.name, formulation.status,
               COUNT(DISTINCT batch.batch_id) AS batchCount,
               COUNT(DISTINCT dose.administration_id) AS administrationCount
        FROM ayurveda_formulations AS formulation
        LEFT JOIN ayurveda_batches AS batch ON batch.formulation_id = formulation.formulation_id
        LEFT JOIN participant_dose_administrations AS dose ON dose.batch_id = batch.batch_id
        WHERE formulation.study_id IS NULL OR ${scope.predicate}
        GROUP BY formulation.formulation_id, formulation.name, formulation.status
        ORDER BY formulation.name ASC
      `).all(...params);
      const quality = db.prepare(`
        SELECT event.status, COUNT(*) AS count
        FROM ayurveda_batch_quality_events AS event
        JOIN ayurveda_batches AS batch ON batch.batch_id = event.batch_id
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE formulation.study_id IS NULL OR ${scope.predicate}
        GROUP BY event.status ORDER BY count DESC, event.status ASC
      `).all(...scope.params);
      const expiring = db.prepare(`
        SELECT batch.batch_id, batch.lot_number, batch.expiry_date,
               formulation.name AS formulation_name
        FROM ayurveda_batches AS batch
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE batch.expiry_date IS NOT NULL
          AND date(batch.expiry_date) <= date('now', '+90 days')
          AND (formulation.study_id IS NULL OR ${scope.predicate})
        ORDER BY date(batch.expiry_date) ASC
      `).all(...scope.params);
      return {
        status: 200,
        data: { formulations, quality, expiringBatches: expiring, total: formulations.length },
      };
    }

    // 9. AI Intelligence Findings
    if (pathname === '/api/ai/findings' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 100, minimum: 1, maximum: 500 });
      const findingStatus = searchParams.get('status') || '';
      if (findingStatus && !['open', 'resolved', 'dismissed'].includes(findingStatus)) {
        return { status: 400, data: { error: 'Finding status must be open, resolved, or dismissed.' } };
      }
      const rows = findingStatus
        ? db.prepare('SELECT * FROM ai_data_quality_findings WHERE status = ? ORDER BY detected_at DESC LIMIT ?')
          .all(findingStatus, limit)
        : db.prepare('SELECT * FROM ai_data_quality_findings ORDER BY detected_at DESC LIMIT ?').all(limit);
      const total = findingStatus
        ? db.prepare('SELECT COUNT(*) AS count FROM ai_data_quality_findings WHERE status = ?').get(findingStatus).count
        : db.prepare('SELECT COUNT(*) AS count FROM ai_data_quality_findings').get().count;
      return { status: 200, data: { findings: rows, total } };
    }

    if (pathname === '/api/ai/run-audit' && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const auditResult = runAiDataQualityAudit();
      logAuditEvent({
        actorName: 'CLINIQ API',
        actorRole: 'System',
        action: 'EXECUTE_DATA_QUALITY_AUDIT',
        entityType: 'QUALITY_RULES',
        entityId: 'ENGINE_V2',
        details: auditResult,
      });
      return { status: 200, data: auditResult };
    }

    if (pathname.startsWith('/api/ai/findings/') && pathname.endsWith('/review') && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const findingId = pathname.replace('/api/ai/findings/', '').replace('/review', '');
      const notes = typeof body?.notes === 'string' ? body.notes.slice(0, 1000) : '';
      const status = body?.status || 'resolved';
      if (!['resolved', 'dismissed', 'open'].includes(status)) {
        return { status: 400, data: { error: 'Finding status must be resolved, dismissed, or open.' } };
      }

      const updateResult = db.prepare(`
        UPDATE ai_data_quality_findings
        SET status = ?, resolution_notes = ?, assigned_to = ?
        WHERE finding_id = ?
      `).run(status, notes || null, null, findingId);
      if (updateResult.changes === 0) {
        return { status: 404, data: { error: `Finding ${findingId} was not found.` } };
      }

      logAuditEvent({
        actorName: 'CLINIQ API',
        actorRole: 'System',
        action: 'RESOLVE_AI_QUALITY_FINDING',
        entityType: 'DATA_QUALITY_FINDING',
        entityId: findingId,
        details: { status, notes },
      });

      return { status: 200, data: { success: true, findingId, status } };
    }

    // 10. Immutable Audit Trail
    if (pathname === '/api/audit-trail' && method === 'GET') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 50, minimum: 1, maximum: 100 });
      const result = getAuditEvents(limit);
      return { status: 200, data: result };
    }

    if (pathname === '/api/sync-history' && method === 'GET') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const limit = boundedInteger(searchParams.get('limit'), { fallback: 20, minimum: 1, maximum: 100 });
      const history = db.prepare(`
        SELECT sync_id, source_id, operation, status, started_at, completed_at,
               records_retrieved, records_inserted, records_updated, records_skipped,
               error_message, source_url
        FROM sync_history
        ORDER BY started_at DESC
        LIMIT ?
      `).all(limit);
      return { status: 200, data: { history, total: history.length } };
    }

    // 11. Server-authenticated principal
    if (pathname === '/api/me' && method === 'GET') {
      const principal = getApiPrincipal(headers);
      return principal
        ? {
          status: 200,
          data: {
            id: principal.id,
            name: principal.name,
            email: principal.email || null,
            role: principal.role,
            roles: principal.roles || [],
            permissions: [...principal.permissions],
          },
        }
        : { status: 401, data: { error: 'Authentication required.' } };
    }

    // 12. Research Sites
    if (pathname === '/api/sites' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      const statusFilter = searchParams.get('status') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (statusFilter) { where += ' AND status = ?'; params.push(statusFilter); }
      const totalCount = db.prepare(`SELECT COUNT(*) AS count FROM research_sites WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM research_sites
        WHERE ${where}
        ORDER BY name ASC, site_id ASC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          sites: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/sites' && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body || typeof body.name !== 'string' || !body.name.trim()) {
        return { status: 400, data: { error: 'Site name is required.' } };
      }
      if (body.studyId && !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const now = new Date().toISOString();
      const id = body.siteId || `SITE-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO research_sites (
          site_id, organization_id, study_id, name, site_code, address_json,
          status, principal_investigator, contact_email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, body.organizationId || null, body.studyId || null, body.name.trim(),
        body.siteCode || null, JSON.stringify(body.address || null),
        body.status || 'active', body.principalInvestigator || null,
        body.contactEmail || null, now, now,
      );
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_RESEARCH_SITE', entityType: 'RESEARCH_SITE', entityId: id,
        details: { name: body.name.trim(), studyId: body.studyId || null },
      });
      return { status: 201, data: db.prepare('SELECT * FROM research_sites WHERE site_id = ?').get(id) };
    }

    const siteDetailMatch = pathname.match(/^\/api\/sites\/([^/]+)$/);
    if (siteDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(siteDetailMatch[1]);
      const site = db.prepare('SELECT * FROM research_sites WHERE site_id = ?').get(id);
      if (!site || !canAccessStudyAssociation(auth.principal, site.study_id)) {
        return { status: 404, data: { error: 'Research site not found or access is not permitted.' } };
      }
      return { status: 200, data: site };
    }

    if (siteDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(siteDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM research_sites WHERE site_id = ?').get(id);
      const notFound = { status: 404, data: { error: 'Research site not found or access is not permitted.' } };
      if (!existing || !canAccessStudyAssociation(auth.principal, existing.study_id)) {
        return notFound;
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'studyId')
        && !canAccessStudyAssociation(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Research site not found or access is not permitted.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'name')
        && (typeof body.name !== 'string' || !body.name.trim())) {
        return { status: 400, data: { error: 'Site name must be a non-empty string.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'status')
        && (typeof body.status !== 'string' || !body.status.trim())) {
        return { status: 400, data: { error: 'status must be a non-empty string.' } };
      }
      const allowed = ['name', 'siteCode', 'address', 'status', 'principalInvestigator', 'contactEmail', 'studyId', 'organizationId'];
      const updates = [];
      const params = [];
      for (const key of allowed) {
        if (Object.prototype.hasOwnProperty.call(body || {}, key)) {
          const columnMap = {
            name: 'name', siteCode: 'site_code', address: 'address_json', status: 'status',
            principalInvestigator: 'principal_investigator', contactEmail: 'contact_email',
            studyId: 'study_id', organizationId: 'organization_id',
          };
          updates.push(`${columnMap[key]} = ?`);
          params.push(
            key === 'address'
              ? JSON.stringify(body[key])
              : key === 'name' || key === 'status'
                ? body[key].trim()
                : body[key],
          );
        }
      }
      if (updates.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      updates.push('updated_at = ?');
      params.push(new Date().toISOString(), id);
      db.prepare(`UPDATE research_sites SET ${updates.join(', ')} WHERE site_id = ?`).run(...params);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_RESEARCH_SITE', entityType: 'RESEARCH_SITE', entityId: id,
      });
      return { status: 200, data: db.prepare('SELECT * FROM research_sites WHERE site_id = ?').get(id) };
    }

    // 13. Participant visits and journey
    if (pathname === '/api/participants/visits' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = searchParams.get('participantId') || '';
      const studyId = searchParams.get('studyId') || '';
      const statusFilter = searchParams.get('status') || '';
      if (participantId && !getParticipantInScope(auth.principal, participantId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (participantId) { where += ' AND participant_id = ?'; params.push(participantId); }
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (statusFilter) { where += ' AND status = ?'; params.push(statusFilter); }
      const countQuery = `SELECT COUNT(*) AS count FROM authorized_visits WHERE ${where}`;
      const totalCount = db.prepare(countQuery).get(...params).count;
      const query = `
        SELECT * FROM authorized_visits
        WHERE ${where}
        ORDER BY visit_number ASC NULLS LAST, visit_id ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(query).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          visits: rows || [],
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/participants/visits' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.participantId || !body?.studyId || !body?.visitName || !body?.status) {
        return { status: 400, data: { error: 'participantId, studyId, visitName, and status are required.' } };
      }
      if (!VALID_VISIT_STATUSES.has(body.status)) {
        return { status: 400, data: { error: 'Invalid visit status.' } };
      }
      if (body.visitNumber !== undefined && body.visitNumber !== null && !Number.isInteger(Number(body.visitNumber))) {
        return { status: 400, data: { error: 'visitNumber must be an integer.' } };
      }
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(body.participantId);
      if (!participant || participant.study_id !== body.studyId || !canAccessStudy(auth.principal, participant.study_id)) {
        return { status: 404, data: { error: 'Participant not found.' } };
      }
      if ((!auth.principal.globalClinicalAccess
          && !auth.principal.permissions?.has('admin')
          && !hasExplicitStudyAccess(auth.principal, body.studyId))
        || !hasActiveConsentForOperation(body.participantId, body.studyId, 'VISIT_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      if (!hasExplicitStudyAccess(auth.principal, participant.study_id)
        || !hasActiveConsentForOperation(body.participantId, participant.study_id, 'VISIT_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const id = body.visitId || `VISIT-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO authorized_visits (
          visit_id, participant_id, study_id, visit_name, visit_number,
          scheduled_date, completed_date, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.participantId, body.studyId, body.visitName,
        body.visitNumber === undefined || body.visitNumber === null ? null : Number(body.visitNumber),
        body.scheduledDate || null, body.completedDate || null, body.status, body.notes || null);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_PARTICIPANT_VISIT', entityType: 'PARTICIPANT_VISIT', entityId: id,
        details: { participantId: body.participantId, studyId: body.studyId, status: body.status },
      });
      return { status: 201, data: db.prepare('SELECT * FROM authorized_visits WHERE visit_id = ?').get(id) };
    }

    const visitDetailMatch = pathname.match(/^\/api\/participants\/visits\/([^/]+)$/);
    if (visitDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const visitId = decodeURIComponent(visitDetailMatch[1]);
      const visit = db.prepare(`
        SELECT visit.*, participant.study_id
        FROM authorized_visits AS visit
        JOIN authorized_participants AS participant ON participant.participant_id = visit.participant_id
        WHERE visit.visit_id = ?
      `).get(visitId);
      if (!visit || !canAccessStudy(auth.principal, visit.study_id)) {
        return { status: 404, data: { error: 'Visit not found or access is not permitted.' } };
      }
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM visit_amendments WHERE visit_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(visitId);
      return { status: 200, data: { ...visit, amendments } };
    }

    if (visitDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const visitId = decodeURIComponent(visitDetailMatch[1]);
      const existing = db.prepare(`
        SELECT visit.*, participant.study_id
        FROM authorized_visits AS visit
        JOIN authorized_participants AS participant ON participant.participant_id = visit.participant_id
        WHERE visit.visit_id = ?
      `).get(visitId);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Visit not found or access is not permitted.' } };
      }
      if (!hasExplicitStudyAccess(auth.principal, existing.study_id)
        || !hasActiveConsentForOperation(existing.participant_id, existing.study_id, 'VISIT_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'visitName',
          column: 'visit_name',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'visitName must be a non-empty string.' : null),
        },
        {
          key: 'visitNumber',
          column: 'visit_number',
          normalize: (v) => (v === null || v === undefined || v === '' ? null : Number(v)),
          validate: (v) => (v !== null && !Number.isInteger(v) ? 'visitNumber must be an integer or null.' : null),
        },
        { key: 'scheduledDate', column: 'scheduled_date', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'completedDate', column: 'completed_date', normalize: (v) => (v === '' || v === undefined ? null : v) },
        {
          key: 'status',
          column: 'status',
          validate: (v) => (!VALID_VISIT_STATUSES.has(v) ? 'Invalid visit status.' : null),
        },
        { key: 'notes', column: 'notes', normalize: (v) => (v === '' || v === undefined ? null : v) },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      const reason = requireReasonText(body);
      if (!reason) return { status: 400, data: { error: 'A correction reason is required.' } };
      if (changes.amendments.length === 0) {
        const amendments = db.prepare(`
          SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
          FROM visit_amendments WHERE visit_id = ? ORDER BY corrected_at ASC, rowid ASC
        `).all(visitId);
        return { status: 200, data: { ...existing, amendments } };
      }
      const now = new Date().toISOString();
      db.exec('SAVEPOINT amend_visit');
      try {
        db.prepare(`UPDATE authorized_visits SET ${changes.updates.join(', ')} WHERE visit_id = ?`)
          .run(...changes.params, visitId);
        recordFieldAmendments('visit_amendments', 'visit_id', 'VISIT-AMD', visitId, changes.amendments, reason, auth.principal.id, now);
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: 'AMEND_PARTICIPANT_VISIT', entityType: 'PARTICIPANT_VISIT', entityId: visitId,
          details: { participantId: existing.participant_id, amendments: changes.amendments, reason },
        });
        db.exec('RELEASE amend_visit');
      } catch (error) {
        db.exec('ROLLBACK TO amend_visit');
        db.exec('RELEASE amend_visit');
        throw error;
      }
      const updated = db.prepare('SELECT * FROM authorized_visits WHERE visit_id = ?').get(visitId);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM visit_amendments WHERE visit_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(visitId);
      return { status: 200, data: { ...updated, amendments } };
    }

    // 13. Protocol deviations
    if (pathname === '/api/protocol-deviations' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      const participantId = searchParams.get('participantId') || '';
      const status = searchParams.get('status') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = scope.predicate;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (participantId) { where += ' AND participant_id = ?'; params.push(participantId); }
      if (status) { where += ' AND status = ?'; params.push(status); }
      const { limit, offset } = boundedPagination(searchParams);
      const total = db.prepare(`SELECT COUNT(*) AS count FROM protocol_deviations WHERE ${where}`).get(...params).count;
      const items = db.prepare(`
        SELECT * FROM protocol_deviations WHERE ${where}
        ORDER BY reported_at DESC, deviation_id ASC LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return { status: 200, data: { deviations: items, items, total, limit, offset } };
    }
    if (pathname === '/api/protocol-deviations' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const required = ['studyId', 'participantId', 'description', 'reportedAt'];
      if (required.some((key) => !body?.[key])) {
        return { status: 400, data: { error: 'studyId, participantId, description, and reportedAt are required.' } };
      }
      const participant = db.prepare('SELECT study_id FROM authorized_participants WHERE participant_id = ?').get(body.participantId);
      if (!participant || participant.study_id !== body.studyId || !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      if ((!auth.principal.globalClinicalAccess
          && !auth.principal.permissions?.has('admin')
          && !hasExplicitStudyAccess(auth.principal, body.studyId))
        || !hasActiveConsentForOperation(body.participantId, body.studyId, 'VISIT_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const severity = body.severity || 'warning';
      if (!['critical', 'warning', 'info'].includes(severity)) {
        return { status: 400, data: { error: 'Invalid protocol deviation severity.' } };
      }
      const id = body.deviationId || `PD-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO protocol_deviations (
          deviation_id, study_id, participant_id, visit_id, description, severity,
          status, reported_at, reported_by, evidence_reference, corrective_action
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
      `).run(id, body.studyId, body.participantId, body.visitId || null, body.description,
        severity, body.reportedAt, auth.principal.name, body.evidenceReference || null, body.correctiveAction || null);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'REPORT_PROTOCOL_DEVIATION', entityType: 'PROTOCOL_DEVIATION', entityId: id,
        details: { participantId: body.participantId, studyId: body.studyId, severity },
      });
      return { status: 201, data: db.prepare('SELECT * FROM protocol_deviations WHERE deviation_id = ?').get(id) };
    }
    const deviationMatch = pathname.match(/^\/api\/protocol-deviations\/([^/]+)$/);
    if (deviationMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(deviationMatch[1]);
      const existing = db.prepare('SELECT * FROM protocol_deviations WHERE deviation_id = ?').get(id);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Protocol deviation not found or access is not permitted.' } };
      }
      if (!['open', 'resolved'].includes(body?.status)) {
        return { status: 400, data: { error: 'status must be open or resolved.' } };
      }
      if (body.status === 'resolved'
        && (!body.correctiveAction || typeof body.correctiveAction !== 'string' || !body.correctiveAction.trim())) {
        return { status: 400, data: { error: 'A corrective action is required to resolve a protocol deviation.' } };
      }
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE protocol_deviations SET status = ?, resolved_at = ?, corrective_action = COALESCE(?, corrective_action)
        WHERE deviation_id = ?
      `).run(body.status, body.status === 'resolved' ? now : null, body.correctiveAction || null, id);
      if (body.status === 'resolved') {
        const resolutionId = body.resolutionId || `PD-RES-${crypto.randomUUID()}`;
        db.prepare(`
          INSERT INTO protocol_deviation_resolutions (
            resolution_id, deviation_id, resolved_at, resolved_by,
            resolution_status, corrective_action, evidence_reference
          ) VALUES (?, ?, ?, ?, 'resolved', ?, ?)
        `).run(resolutionId, id, now, auth.principal.name,
          body.correctiveAction.trim(), body.evidenceReference || null);
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_PROTOCOL_DEVIATION', entityType: 'PROTOCOL_DEVIATION', entityId: id,
        details: { status: body.status, correctiveAction: body.correctiveAction || null },
      });
      return { status: 200, data: db.prepare('SELECT * FROM protocol_deviations WHERE deviation_id = ?').get(id) };
    }
    if (deviationMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(deviationMatch[1]);
      const deviation = db.prepare('SELECT * FROM protocol_deviations WHERE deviation_id = ?').get(id);
      if (!deviation || !canAccessStudy(auth.principal, deviation.study_id)) {
        return { status: 404, data: { error: 'Protocol deviation not found or access is not permitted.' } };
      }
      const resolutions = db.prepare(`
        SELECT * FROM protocol_deviation_resolutions
        WHERE deviation_id = ? ORDER BY resolved_at DESC
      `).all(id);
      return { status: 200, data: { ...deviation, resolutions } };
    }

    // 13. Ayurveda formulations and batch/participant traceability
    if (pathname === '/api/formulations' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `(study_id IS NULL OR ${scope.predicate})`;
      const params = [...scope.params];
      if (studyId) { where = 'study_id = ?'; params.length = 0; params.push(studyId); }
      const total = db.prepare(`SELECT COUNT(*) AS count FROM ayurveda_formulations WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM ayurveda_formulations WHERE ${where}
        ORDER BY name ASC LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return { status: 200, data: { formulations: rows, items: rows.map((row) => ({
        ...row,
        base_ingredients: JSON.parse(row.ingredients_json || '[]'),
      })), total, limit, offset } };
    }
    if (pathname === '/api/formulations' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.name) return { status: 400, data: { error: 'name is required.' } };
      if (body.studyId && !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const id = body.formulationId || `AYU-F-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO ayurveda_formulations (
          formulation_id, study_id, name, description, ingredients_json,
          preparation_method, potency, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.studyId || null, body.name.trim(), body.description || null,
        JSON.stringify(Array.isArray(body.baseIngredients) ? body.baseIngredients : []),
        body.preparationMethod || null, body.potency || null, body.status || 'active', now, now);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_AYURVEDA_FORMULATION', entityType: 'AYURVEDA_FORMULATION', entityId: id,
      });
      return { status: 201, data: db.prepare('SELECT * FROM ayurveda_formulations WHERE formulation_id = ?').get(id) };
    }
    if (pathname === '/api/formulations/compare' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const ids = (searchParams.get('ids') || '').split(',').map((value) => value.trim()).filter(Boolean).slice(0, 10);
      if (!ids.length) return { status: 400, data: { error: 'At least one formulation id is required.' } };
      const placeholders = ids.map(() => '?').join(', ');
      const rows = db.prepare(`
        SELECT * FROM ayurveda_formulations
        WHERE formulation_id IN (${placeholders})
      `).all(...ids);
      const scoped = rows.filter((row) => (
        !row.study_id
        || auth.principal.globalClinicalAccess
        || auth.principal.permissions?.has('admin')
        || canAccessStudy(auth.principal, row.study_id)
      ));
      const mapped = scoped.map((row) => ({
        formulation_id: row.formulation_id,
        name: row.name,
        ingredients: JSON.parse(row.ingredients_json || '[]'),
      }));
      const ingredientSets = mapped.map((item) => new Set(
        item.ingredients.map((ingredient) => (
          typeof ingredient === 'string'
            ? ingredient
            : ingredient.ingredientId || ingredient.ingredient_id || ingredient.name
        )).filter(Boolean),
      ));
      const shared = ingredientSets.length
        ? [...ingredientSets[0]].filter((ingredient) => ingredientSets.every((set) => set.has(ingredient)))
        : [];
      return { status: 200, data: { formulations: mapped, sharedIngredients: shared } };
    }
    const formulationDetailMatch = pathname.match(/^\/api\/formulations\/([^/]+)$/);
    if (formulationDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(formulationDetailMatch[1]);
      const formulation = db.prepare('SELECT * FROM ayurveda_formulations WHERE formulation_id = ?').get(id);
      if (!formulation || (formulation.study_id && !canAccessStudy(auth.principal, formulation.study_id))) {
        return { status: 404, data: { error: 'Formulation not found or access is not permitted.' } };
      }
      const batches = db.prepare('SELECT * FROM ayurveda_batches WHERE formulation_id = ? ORDER BY created_at DESC').all(id);
      return { status: 200, data: { ...formulation, base_ingredients: JSON.parse(formulation.ingredients_json || '[]'), batches } };
    }
    if (formulationDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(formulationDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM ayurveda_formulations WHERE formulation_id = ?').get(id);
      if (!existing || (existing.study_id && !canAccessStudy(auth.principal, existing.study_id))) {
        return { status: 404, data: { error: 'Formulation not found or access is not permitted.' } };
      }
      const updates = [];
      const params = [];
      if (Object.prototype.hasOwnProperty.call(body || {}, 'name')) {
        if (typeof body.name !== 'string' || !body.name.trim()) return { status: 400, data: { error: 'name must be a non-empty string.' } };
        updates.push('name = ?'); params.push(body.name.trim());
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'description')) { updates.push('description = ?'); params.push(body.description || null); }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'preparationMethod')) { updates.push('preparation_method = ?'); params.push(body.preparationMethod || null); }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'potency')) { updates.push('potency = ?'); params.push(body.potency || null); }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'baseIngredients')) {
        if (!Array.isArray(body.baseIngredients)) return { status: 400, data: { error: 'baseIngredients must be an array.' } };
        updates.push('ingredients_json = ?'); params.push(JSON.stringify(body.baseIngredients));
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'status')) {
        if (!['active', 'inactive', 'retired'].includes(body.status)) return { status: 400, data: { error: 'Invalid formulation status.' } };
        updates.push('status = ?'); params.push(body.status);
      }
      if (!updates.length) return { status: 400, data: { error: 'No supported formulation fields were provided.' } };
      updates.push('updated_at = ?'); params.push(new Date().toISOString(), id);
      db.prepare(`UPDATE ayurveda_formulations SET ${updates.join(', ')} WHERE formulation_id = ?`).run(...params);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_AYURVEDA_FORMULATION', entityType: 'AYURVEDA_FORMULATION', entityId: id,
        details: { updatedFields: updates },
      });
      return { status: 200, data: db.prepare('SELECT * FROM ayurveda_formulations WHERE formulation_id = ?').get(id) };
    }
    if (pathname === '/api/batch-lots' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const formulationId = searchParams.get('formulationId') || '';
      const status = searchParams.get('status') || '';
      let where = '1 = 1';
      const params = [];
      if (formulationId) { where += ' AND formulation_id = ?'; params.push(formulationId); }
      if (status) { where += ' AND status = ?'; params.push(status); }
      const { limit, offset } = boundedPagination(searchParams);
      const total = db.prepare(`SELECT COUNT(*) AS count FROM ayurveda_batches WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM ayurveda_batches WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return { status: 200, data: { batches: rows, items: rows, total, limit, offset } };
    }
    if (pathname === '/api/batch-lots' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.formulationId || !body?.lotNumber) {
        return { status: 400, data: { error: 'formulationId and lotNumber are required.' } };
      }
      const formulation = db.prepare('SELECT study_id FROM ayurveda_formulations WHERE formulation_id = ?').get(body.formulationId);
      if (!formulation || (formulation.study_id && !canAccessStudy(auth.principal, formulation.study_id))) {
        return { status: 404, data: { error: 'Formulation not found or access is not permitted.' } };
      }
      const id = body.batchId || `AYU-B-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO ayurveda_batches (
          batch_id, formulation_id, lot_number, manufacturing_date, expiry_date,
          quality_certificate, source_ingredients_json, storage_conditions, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.formulationId, body.lotNumber, body.manufacturingDate || null, body.expiryDate || null,
        body.qualityCertificate || null, JSON.stringify(Array.isArray(body.sourceIngredients) ? body.sourceIngredients : []),
        body.storageConditions || null, body.status || 'pending', new Date().toISOString());
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_AYURVEDA_BATCH', entityType: 'AYURVEDA_BATCH', entityId: id,
      });
      return { status: 201, data: db.prepare('SELECT * FROM ayurveda_batches WHERE batch_id = ?').get(id) };
    }
    if (pathname === '/api/batch-lots/expiry' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const withinDays = boundedInteger(searchParams.get('days'), { fallback: 90, minimum: 1, maximum: 365 });
      const threshold = new Date(Date.now() + withinDays * 86400000).toISOString().slice(0, 10);
      const rows = db.prepare(`
        SELECT batch.*, formulation.name AS formulation_name, formulation.study_id
        FROM ayurveda_batches AS batch
        JOIN ayurveda_formulations AS formulation
          ON formulation.formulation_id = batch.formulation_id
        WHERE batch.expiry_date IS NOT NULL
          AND date(batch.expiry_date) <= date(?)
        ORDER BY date(batch.expiry_date) ASC, batch.lot_number ASC
      `).all(threshold);
      const scoped = rows.filter((row) => (
        !row.study_id
        || auth.principal.globalClinicalAccess
        || auth.principal.permissions?.has('admin')
        || canAccessStudy(auth.principal, row.study_id)
      ));
      return { status: 200, data: { alerts: scoped, items: scoped, total: scoped.length, withinDays } };
    }
    const batchDetailMatch = pathname.match(/^\/api\/batch-lots\/([^/]+)$/);
    if (batchDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(batchDetailMatch[1]);
      const batch = db.prepare(`
        SELECT batch.*, formulation.study_id, formulation.name AS formulation_name
        FROM ayurveda_batches AS batch
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE batch.batch_id = ?
      `).get(id);
      if (!batch || (batch.study_id && !canAccessStudy(auth.principal, batch.study_id))) {
        return { status: 404, data: { error: 'Batch lot not found or access is not permitted.' } };
      }
      const provenance = db.prepare(`
        SELECT * FROM ayurveda_ingredient_provenance WHERE batch_id = ? ORDER BY recorded_at DESC
      `).all(id);
      const qualityEvents = db.prepare(`
        SELECT * FROM ayurveda_batch_quality_events WHERE batch_id = ? ORDER BY recorded_at DESC
      `).all(id);
      return { status: 200, data: { ...batch, provenance, qualityEvents } };
    }
    if (batchDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(batchDetailMatch[1]);
      const existing = db.prepare(`
        SELECT batch.*, formulation.study_id
        FROM ayurveda_batches AS batch
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE batch.batch_id = ?
      `).get(id);
      if (!existing || (existing.study_id && !canAccessStudy(auth.principal, existing.study_id))) {
        return { status: 404, data: { error: 'Batch lot not found or access is not permitted.' } };
      }
      const allowedStatuses = new Set(['pending', 'active', 'expired', 'recalled']);
      if (body?.status && !allowedStatuses.has(body.status)) {
        return { status: 400, data: { error: 'Invalid batch status.' } };
      }
      const updates = [];
      const params = [];
      if (body?.status) { updates.push('status = ?'); params.push(body.status); }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'expiryDate')) {
        updates.push('expiry_date = ?'); params.push(body.expiryDate || null);
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'qualityCertificate')) {
        updates.push('quality_certificate = ?'); params.push(body.qualityCertificate || null);
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'storageConditions')) {
        updates.push('storage_conditions = ?'); params.push(body.storageConditions || null);
      }
      if (!updates.length && !body?.qualityEvent) {
        return { status: 400, data: { error: 'No supported batch fields were provided.' } };
      }
      if (updates.length) {
        params.push(id);
        db.prepare(`UPDATE ayurveda_batches SET ${updates.join(', ')} WHERE batch_id = ?`).run(...params);
      }
      if (body?.qualityEvent) {
        const qualityEvent = body.qualityEvent;
        if (!qualityEvent.eventType || !qualityEvent.status) {
          return { status: 400, data: { error: 'qualityEvent eventType and status are required.' } };
        }
        db.prepare(`
          INSERT INTO ayurveda_batch_quality_events (
            quality_event_id, batch_id, event_type, status, evidence_reference,
            recorded_by, recorded_at, details_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          qualityEvent.qualityEventId || `AYU-Q-${crypto.randomUUID()}`,
          id, qualityEvent.eventType, qualityEvent.status,
          qualityEvent.evidenceReference || null, auth.principal.name,
          new Date().toISOString(), JSON.stringify(qualityEvent.details || {}),
        );
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_AYURVEDA_BATCH', entityType: 'AYURVEDA_BATCH', entityId: id,
        details: { updatedFields: updates },
      });
      return { status: 200, data: db.prepare('SELECT * FROM ayurveda_batches WHERE batch_id = ?').get(id) };
    }
    if (pathname === '/api/batch-lots/provenance' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.batchId || !body?.ingredientName) {
        return { status: 400, data: { error: 'batchId and ingredientName are required.' } };
      }
      const batch = db.prepare(`
        SELECT batch.batch_id, formulation.study_id
        FROM ayurveda_batches AS batch
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE batch.batch_id = ?
      `).get(body.batchId);
      if (!batch || (batch.study_id && !canAccessStudy(auth.principal, batch.study_id))) {
        return { status: 404, data: { error: 'Batch lot not found or access is not permitted.' } };
      }
      const id = body.provenanceId || `AYU-P-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO ayurveda_ingredient_provenance (
          provenance_id, batch_id, ingredient_name, supplier_name, source_location,
          traceability_id, certificate_reference, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.batchId, body.ingredientName, body.supplierName || null,
        body.sourceLocation || null, body.traceabilityId || null,
        body.certificateReference || null, new Date().toISOString());
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'RECORD_AYURVEDA_PROVENANCE', entityType: 'AYURVEDA_BATCH', entityId: body.batchId,
        details: { ingredientName: body.ingredientName, traceabilityId: body.traceabilityId || null },
      });
      return { status: 201, data: db.prepare('SELECT * FROM ayurveda_ingredient_provenance WHERE provenance_id = ?').get(id) };
    }
    if (pathname === '/api/formulation-batch-traceability' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = searchParams.get('participantId') || '';
      const batchId = searchParams.get('batchId') || '';
      if (participantId && !getParticipantInScope(auth.principal, participantId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      const scope = getStudyScope(auth.principal, 'dose.study_id');
      let where = scope.predicate;
      const params = [...scope.params];
      if (participantId) { where += ' AND dose.participant_id = ?'; params.push(participantId); }
      if (batchId) { where += ' AND dose.batch_id = ?'; params.push(batchId); }
      const { limit, offset } = boundedPagination(searchParams);
      const total = db.prepare(`
        SELECT COUNT(*) AS count FROM participant_dose_administrations AS dose WHERE ${where}
      `).get(...params).count;
      const rows = db.prepare(`
        SELECT dose.*, batch.lot_number, formulation.name AS formulation_name
        FROM participant_dose_administrations AS dose
        JOIN ayurveda_batches AS batch ON batch.batch_id = dose.batch_id
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE ${where}
        ORDER BY dose.administered_at DESC LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return { status: 200, data: { administrations: rows, items: rows, traceability: rows, total, limit, offset } };
    }
    if (pathname === '/api/formulation-batch-traceability' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.participantId || !body?.studyId || !body?.batchId || !body?.administeredAt) {
        return { status: 400, data: { error: 'participantId, studyId, batchId, and administeredAt are required.' } };
      }
      const participant = db.prepare('SELECT study_id FROM authorized_participants WHERE participant_id = ?').get(body.participantId);
      if (!participant || participant.study_id !== body.studyId || !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      if ((!auth.principal.globalClinicalAccess
          && !auth.principal.permissions?.has('admin')
          && !hasExplicitStudyAccess(auth.principal, body.studyId))
        || !hasActiveConsentForOperation(body.participantId, body.studyId, 'VISIT_CREATE')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      if (body.visitId) {
        const visit = db.prepare('SELECT study_id FROM authorized_visits WHERE visit_id = ? AND participant_id = ?').get(body.visitId, body.participantId);
        if (!visit || visit.study_id !== body.studyId) return { status: 404, data: { error: 'Visit not found or access is not permitted.' } };
      }
      const batch = db.prepare('SELECT batch_id, status, expiry_date FROM ayurveda_batches WHERE batch_id = ?').get(body.batchId);
      if (!batch) return { status: 404, data: { error: 'Batch lot not found.' } };
      if (batch.status === 'recalled' || batch.status === 'expired') {
        return { status: 409, data: { error: 'Recalled or expired batch lots cannot be administered.' } };
      }
      if (batch.expiry_date && Date.parse(batch.expiry_date) <= Date.parse(body.administeredAt)) {
        return { status: 409, data: { error: 'The batch lot expired before the administration time.' } };
      }
      const id = body.administrationId || `AYU-D-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO participant_dose_administrations (
          administration_id, participant_id, study_id, visit_id, batch_id, dose, route,
          administered_at, administered_by, status, evidence_reference
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'administered', ?)
      `).run(id, body.participantId, body.studyId, body.visitId || null, body.batchId,
        body.dose || null, body.route || null, body.administeredAt, auth.principal.name, body.evidenceReference || null);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'ADMINISTER_AYURVEDA_DOSE', entityType: 'PARTICIPANT_DOSE', entityId: id,
        details: { participantId: body.participantId, visitId: body.visitId || null, batchId: body.batchId },
      });
      return { status: 201, data: db.prepare(`
        SELECT dose.*, batch.lot_number, formulation.name AS formulation_name
        FROM participant_dose_administrations AS dose
        JOIN ayurveda_batches AS batch ON batch.batch_id = dose.batch_id
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE dose.administration_id = ?
      `).get(id) };
    }
    const doseDetailMatch = pathname.match(/^\/api\/formulation-batch-traceability\/([^/]+)$/);
    if (doseDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(doseDetailMatch[1]);
      const dose = db.prepare(`
        SELECT dose.*, batch.lot_number, formulation.name AS formulation_name
        FROM participant_dose_administrations AS dose
        JOIN ayurveda_batches AS batch ON batch.batch_id = dose.batch_id
        JOIN ayurveda_formulations AS formulation ON formulation.formulation_id = batch.formulation_id
        WHERE dose.administration_id = ?
      `).get(id);
      if (!dose || !canAccessStudy(auth.principal, dose.study_id)) {
        return { status: 404, data: { error: 'Administration record not found or access is not permitted.' } };
      }
      return { status: 200, data: dose };
    }
    if (doseDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(doseDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM participant_dose_administrations WHERE administration_id = ?').get(id);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Administration record not found or access is not permitted.' } };
      }
      if (!body?.reason || typeof body.reason !== 'string' || !body.reason.trim()) {
        return { status: 400, data: { error: 'A correction reason is required.' } };
      }
      const updates = [];
      const params = [];
      for (const [key, column] of [
        ['dose', 'dose'], ['route', 'route'], ['administeredAt', 'administered_at'],
        ['status', 'status'], ['evidenceReference', 'evidence_reference'],
      ]) {
        if (Object.prototype.hasOwnProperty.call(body, key)) {
          updates.push(`${column} = ?`);
          params.push(body[key] || null);
        }
      }
      if (!updates.length) return { status: 400, data: { error: 'No supported administration fields were provided.' } };
      params.push(id);
      db.prepare(`UPDATE participant_dose_administrations SET ${updates.join(', ')} WHERE administration_id = ?`).run(...params);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'AMEND_PARTICIPANT_DOSE', entityType: 'PARTICIPANT_DOSE', entityId: id,
        details: { reason: body.reason.trim(), participantId: existing.participant_id, batchId: existing.batch_id },
      });
      return { status: 200, data: db.prepare('SELECT * FROM participant_dose_administrations WHERE administration_id = ?').get(id) };
    }
    if (doseDetailMatch && method === 'DELETE') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      return { status: 409, data: { error: 'Dose administrations are audit records and cannot be deleted; use a correction with an auditable reason.' } };
    }

    // 14. Safety and adverse events
    if (pathname === '/api/safety/adverse-events' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = searchParams.get('participantId') || '';
      const severityFilter = searchParams.get('severity') || '';
      const statusFilter = searchParams.get('status') || '';
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (participantId) { where += ' AND participant_id = ?'; params.push(participantId); }
      if (severityFilter) { where += ' AND severity = ?'; params.push(severityFilter); }
      if (statusFilter) { where += ' AND outcome = ?'; params.push(statusFilter); }
      const countQuery = `SELECT COUNT(*) AS count FROM authorized_adverse_events WHERE ${where}`;
      const totalCount = db.prepare(countQuery).get(...params).count;
      const query = `
        SELECT * FROM authorized_adverse_events
        WHERE ${where}
        ORDER BY reported_date DESC, ae_id ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(query).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          adverseEvents: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/safety/adverse-events' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.participantId || !body?.studyId || !body?.term || !body?.severity || !body?.reportedDate) {
        return { status: 400, data: { error: 'participantId, studyId, term, severity, and reportedDate are required.' } };
      }
      if (!VALID_AE_SEVERITIES.has(body.severity) || (body.expectedness && !VALID_AE_EXPECTEDNESS.has(body.expectedness))) {
        return { status: 400, data: { error: 'Invalid adverse event severity or expectedness.' } };
      }
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(body.participantId);
      if (!participant || participant.study_id !== body.studyId || !canAccessStudy(auth.principal, participant.study_id)) {
        return { status: 404, data: { error: 'Participant not found.' } };
      }
      const id = body.aeId || `AE-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO authorized_adverse_events (
          ae_id, participant_id, study_id, term, severity, is_serious,
          expectedness, outcome, reported_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.participantId, body.studyId, body.term, body.severity,
        body.isSerious ? 1 : 0, body.expectedness || null, body.outcome || null, body.reportedDate);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'REPORT_ADVERSE_EVENT', entityType: 'ADVERSE_EVENT', entityId: id,
        details: { participantId: body.participantId, severity: body.severity, serious: Boolean(body.isSerious) },
      });
      return { status: 201, data: db.prepare('SELECT * FROM authorized_adverse_events WHERE ae_id = ?').get(id) };
    }

    const aeDetailMatch = pathname.match(/^\/api\/safety\/adverse-events\/([^/]+)$/);
    if (aeDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const aeId = decodeURIComponent(aeDetailMatch[1]);
      const ae = db.prepare(`
        SELECT ae.*, participant.study_id
        FROM authorized_adverse_events AS ae
        JOIN authorized_participants AS participant ON participant.participant_id = ae.participant_id
        WHERE ae.ae_id = ?
      `).get(aeId);
      if (!ae || !canAccessStudy(auth.principal, ae.study_id)) {
        return { status: 404, data: { error: 'Adverse event not found or access is not permitted.' } };
      }
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM adverse_event_amendments WHERE ae_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(aeId);
      return { status: 200, data: { ...ae, amendments } };
    }

    if (aeDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const aeId = decodeURIComponent(aeDetailMatch[1]);
      const existing = db.prepare(`
        SELECT ae.*, participant.study_id
        FROM authorized_adverse_events AS ae
        JOIN authorized_participants AS participant ON participant.participant_id = ae.participant_id
        WHERE ae.ae_id = ?
      `).get(aeId);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Adverse event not found or access is not permitted.' } };
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'term',
          column: 'term',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'term must be a non-empty string.' : null),
        },
        {
          key: 'severity',
          column: 'severity',
          validate: (v) => (!VALID_AE_SEVERITIES.has(v) ? 'Invalid adverse event severity.' : null),
        },
        {
          key: 'isSerious',
          column: 'is_serious',
          normalize: (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v),
          validate: (v) => (v !== 0 && v !== 1 ? 'isSerious must be a boolean.' : null),
        },
        {
          key: 'expectedness',
          column: 'expectedness',
          normalize: (v) => (v === '' || v === undefined ? null : v),
          validate: (v) => (v !== null && !VALID_AE_EXPECTEDNESS.has(v) ? 'Invalid adverse event expectedness.' : null),
        },
        { key: 'outcome', column: 'outcome', normalize: (v) => (v === '' || v === undefined ? null : v) },
        {
          key: 'reportedDate',
          column: 'reported_date',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'reportedDate must be a non-empty string.' : null),
        },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      const reason = requireReasonText(body);
      if (!reason) return { status: 400, data: { error: 'A correction reason is required.' } };
      if (changes.amendments.length === 0) {
        const amendments = db.prepare(`
          SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
          FROM adverse_event_amendments WHERE ae_id = ? ORDER BY corrected_at ASC, rowid ASC
        `).all(aeId);
        return { status: 200, data: { ...existing, amendments } };
      }
      const now = new Date().toISOString();
      db.exec('SAVEPOINT amend_ae');
      try {
        db.prepare(`UPDATE authorized_adverse_events SET ${changes.updates.join(', ')} WHERE ae_id = ?`)
          .run(...changes.params, aeId);
        recordFieldAmendments('adverse_event_amendments', 'ae_id', 'AE-AMD', aeId, changes.amendments, reason, auth.principal.id, now);
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: 'AMEND_ADVERSE_EVENT', entityType: 'ADVERSE_EVENT', entityId: aeId,
          details: { participantId: existing.participant_id, amendments: changes.amendments, reason },
        });
        db.exec('RELEASE amend_ae');
      } catch (error) {
        db.exec('ROLLBACK TO amend_ae');
        db.exec('RELEASE amend_ae');
        throw error;
      }
      const updated = db.prepare('SELECT * FROM authorized_adverse_events WHERE ae_id = ?').get(aeId);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM adverse_event_amendments WHERE ae_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(aeId);
      return { status: 200, data: { ...updated, amendments } };
    }

    const aeFollowupMatch = pathname.match(/^\/api\/safety\/adverse-events\/([^/]+)\/followups$/);
    if (aeFollowupMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const aeId = decodeURIComponent(aeFollowupMatch[1]);
      const ae = db.prepare(`
        SELECT ae.*, participant.study_id
        FROM authorized_adverse_events AS ae
        JOIN authorized_participants AS participant ON participant.participant_id = ae.participant_id
        WHERE ae.ae_id = ?
      `).get(aeId);
      if (!ae || !canAccessStudy(auth.principal, ae.study_id)) {
        return { status: 404, data: { error: 'Adverse event not found or access is not permitted.' } };
      }
      const followups = db.prepare(`
        SELECT * FROM adverse_event_followups WHERE ae_id = ? ORDER BY followup_at DESC
      `).all(aeId);
      return { status: 200, data: { followups, items: followups, total: followups.length } };
    }
    if (aeFollowupMatch && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const aeId = decodeURIComponent(aeFollowupMatch[1]);
      const ae = db.prepare(`
        SELECT ae.*, participant.study_id
        FROM authorized_adverse_events AS ae
        JOIN authorized_participants AS participant ON participant.participant_id = ae.participant_id
        WHERE ae.ae_id = ?
      `).get(aeId);
      if (!ae || !canAccessStudy(auth.principal, ae.study_id)) {
        return { status: 404, data: { error: 'Adverse event not found or access is not permitted.' } };
      }
      if (!body?.followupAt || (!body?.outcome && !body?.notes)) {
        return { status: 400, data: { error: 'followupAt and either outcome or notes are required.' } };
      }
      const id = body.followupId || `AE-FU-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO adverse_event_followups (
          followup_id, ae_id, followup_at, followup_by, outcome, notes, evidence_reference
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, aeId, body.followupAt, auth.principal.name,
        body.outcome || null, body.notes || null, body.evidenceReference || null);
      if (body.outcome) {
        db.prepare('UPDATE authorized_adverse_events SET outcome = ? WHERE ae_id = ?')
          .run(body.outcome, aeId);
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'FOLLOW_UP_ADVERSE_EVENT', entityType: 'ADVERSE_EVENT', entityId: aeId,
        details: { followupId: id, outcome: body.outcome || null },
      });
      return { status: 201, data: db.prepare('SELECT * FROM adverse_event_followups WHERE followup_id = ?').get(id) };
    }

    // 15. EDC/eCRF
    if (pathname === '/api/edc/forms' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const titleFilter = searchParams.get('title') || '';
      const studyId = searchParams.get('studyId') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (titleFilter) { where += ' AND title LIKE ?'; params.push(`%${titleFilter}%`); }
      const countQuery = `SELECT COUNT(*) AS count FROM edc_forms WHERE ${where}`;
      const totalCount = db.prepare(countQuery).get(...params).count;
      const query = `
        SELECT * FROM edc_forms
        WHERE ${where}
        ORDER BY created_at DESC, form_id ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(query).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          forms: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/edc/forms' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.studyId || !body?.title || !body?.version || !body?.schema || typeof body.schema !== 'object' || Array.isArray(body.schema)) {
        return { status: 400, data: { error: 'studyId, title, version, and a schema object are required.' } };
      }
      if (!canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      let schemaJson;
      try { schemaJson = JSON.stringify(body.schema); } catch { return { status: 400, data: { error: 'Schema must be valid JSON.' } }; }
      const id = body.formId || `FORM-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO edc_forms (form_id, study_id, title, version, schema_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, body.studyId, body.title, body.version, schemaJson, new Date().toISOString());
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_EDC_FORM', entityType: 'EDC_FORM', entityId: id,
      });
      return { status: 201, data: db.prepare('SELECT * FROM edc_forms WHERE form_id = ?').get(id) };
    }

    const formDetailMatch = pathname.match(/^\/api\/edc\/forms\/([^/]+)$/);
    if (formDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const formId = decodeURIComponent(formDetailMatch[1]);
      const form = db.prepare('SELECT * FROM edc_forms WHERE form_id = ?').get(formId);
      if (!form || !canAccessStudy(auth.principal, form.study_id)) {
        return { status: 404, data: { error: 'EDC form not found or access is not permitted.' } };
      }
      return { status: 200, data: { ...form, schema: JSON.parse(form.schema_json || '{}') } };
    }

    if (formDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const formId = decodeURIComponent(formDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM edc_forms WHERE form_id = ?').get(formId);
      if (!existing || !canAccessStudy(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'EDC form not found or access is not permitted.' } };
      }
      const allowed = ['title', 'version', 'schema'];
      const updates = [];
      const params = [];
      const providedFields = [];
      for (const key of allowed) {
        if (!Object.prototype.hasOwnProperty.call(body || {}, key)) continue;
        providedFields.push(key);
        if (key === 'schema') {
          if (!body.schema || typeof body.schema !== 'object' || Array.isArray(body.schema)) {
            return { status: 400, data: { error: 'schema must be a JSON object.' } };
          }
          let schemaJson;
          try { schemaJson = JSON.stringify(body.schema); } catch { return { status: 400, data: { error: 'Schema must be valid JSON.' } }; }
          updates.push('schema_json = ?');
          params.push(schemaJson);
        } else {
          if (typeof body[key] !== 'string' || !body[key].trim()) {
            return { status: 400, data: { error: `${key} must be a non-empty string.` } };
          }
          updates.push(key === 'version' ? 'version = ?' : 'title = ?');
          params.push(body[key].trim());
        }
      }
      if (providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      params.push(formId);
      db.prepare(`UPDATE edc_forms SET ${updates.join(', ')} WHERE form_id = ?`).run(...params);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_EDC_FORM', entityType: 'EDC_FORM', entityId: formId,
        details: { updatedFields: providedFields },
      });
      const updated = db.prepare('SELECT * FROM edc_forms WHERE form_id = ?').get(formId);
      return { status: 200, data: { ...updated, schema: JSON.parse(updated.schema_json || '{}') } };
    }

    if (pathname === '/api/edc/submissions' && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const participantId = searchParams.get('participantId') || '';
      const statusFilter = searchParams.get('status') || '';
      if (participantId && !getParticipantInScope(auth.principal, participantId)) {
        return { status: 404, data: { error: 'Participant not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'form.study_id');
      let where = `${scope.predicate} AND participant.study_id = form.study_id`;
      const params = [...scope.params];
      if (participantId) { where += ' AND submission.participant_id = ?'; params.push(participantId); }
      if (statusFilter) { where += ' AND submission.status = ?'; params.push(statusFilter); }
      const countQuery = `
        SELECT COUNT(*) AS count
        FROM edc_submissions AS submission
        JOIN edc_forms AS form ON form.form_id = submission.form_id
        JOIN authorized_participants AS participant
          ON participant.participant_id = submission.participant_id
        WHERE ${where}
      `;
      const totalCount = db.prepare(countQuery).get(...params).count;
      const query = `
        SELECT submission.*
        FROM edc_submissions AS submission
        JOIN edc_forms AS form ON form.form_id = submission.form_id
        JOIN authorized_participants AS participant
          ON participant.participant_id = submission.participant_id
        WHERE ${where}
        ORDER BY submission.submitted_at DESC, submission.submission_id ASC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(query).all(...params, limit, offset);
      const mapped = rows.map((r) => ({ ...r, responses: JSON.parse(r.responses_json || '{}') }));
      return {
        status: 200,
        data: {
          submissions: mapped,
          items: mapped,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/edc/submissions' && method === 'POST') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.formId || !body?.participantId || !body?.responses || typeof body.responses !== 'object' || Array.isArray(body.responses)) {
        return { status: 400, data: { error: 'formId, participantId, and a responses object are required.' } };
      }
      const submissionStatus = body.status || 'Submitted';
      if (!VALID_EDC_SUBMISSION_STATUSES.has(submissionStatus)) {
        return { status: 400, data: { error: 'Invalid EDC submission status.' } };
      }
      const form = db.prepare('SELECT study_id FROM edc_forms WHERE form_id = ?').get(body.formId);
      const participant = db.prepare(`
        SELECT study_id FROM authorized_participants WHERE participant_id = ?
      `).get(body.participantId);
      if (
        !form
        || !participant
        || form.study_id !== participant.study_id
        || !canAccessStudy(auth.principal, form.study_id)
      ) {
        return { status: 404, data: { error: 'Form or participant not found or access is not permitted.' } };
      }
      if (!hasExplicitStudyAccess(auth.principal, form.study_id)
        || !hasActiveConsentForOperation(body.participantId, form.study_id, 'EDC_SUBMISSION')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      const id = body.submissionId || `SUB-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO edc_submissions (
          submission_id, form_id, participant_id, responses_json, submitted_by, submitted_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, body.formId, body.participantId, JSON.stringify(body.responses),
        auth.principal.name, new Date().toISOString(), submissionStatus);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'SUBMIT_EDC_FORM', entityType: 'EDC_SUBMISSION', entityId: id,
        details: { formId: body.formId, participantId: body.participantId },
      });
      const created = db.prepare('SELECT * FROM edc_submissions WHERE submission_id = ?').get(id);
      return { status: 201, data: { ...created, responses: JSON.parse(created.responses_json || '{}') } };
    }

    const edcSubmissionDetailMatch = pathname.match(/^\/api\/edc\/submissions\/([^/]+)$/);
    if (edcSubmissionDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const submissionId = decodeURIComponent(edcSubmissionDetailMatch[1]);
      const submission = db.prepare(`
        SELECT submission.*, form.study_id AS form_study_id, participant.study_id AS participant_study_id
        FROM edc_submissions AS submission
        JOIN edc_forms AS form ON form.form_id = submission.form_id
        JOIN authorized_participants AS participant ON participant.participant_id = submission.participant_id
        WHERE submission.submission_id = ?
      `).get(submissionId);
      if (
        !submission
        || submission.form_study_id !== submission.participant_study_id
        || !canAccessStudy(auth.principal, submission.form_study_id)
      ) {
        return { status: 404, data: { error: 'EDC submission not found or access is not permitted.' } };
      }
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM edc_submission_amendments WHERE submission_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(submissionId);
      return {
        status: 200,
        data: {
          ...submission,
          study_id: submission.form_study_id,
          responses: JSON.parse(submission.responses_json || '{}'),
          amendments,
        },
      };
    }

    if (edcSubmissionDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'clinical.readwrite');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const submissionId = decodeURIComponent(edcSubmissionDetailMatch[1]);
      const existing = db.prepare(`
        SELECT submission.*, form.study_id AS form_study_id, participant.study_id AS participant_study_id
        FROM edc_submissions AS submission
        JOIN edc_forms AS form ON form.form_id = submission.form_id
        JOIN authorized_participants AS participant ON participant.participant_id = submission.participant_id
        WHERE submission.submission_id = ?
      `).get(submissionId);
      if (
        !existing
        || existing.form_study_id !== existing.participant_study_id
        || !canAccessStudy(auth.principal, existing.form_study_id)
      ) {
        return { status: 404, data: { error: 'EDC submission not found or access is not permitted.' } };
      }
      if (!hasExplicitStudyAccess(auth.principal, existing.form_study_id)
        || !hasActiveConsentForOperation(existing.participant_id, existing.form_study_id, 'EDC_SUBMISSION')) {
        return { status: 403, data: { error: 'Active study consent is required for this clinical operation.' } };
      }
      if (existing.status === 'Locked') {
        return { status: 409, data: { error: 'Locked EDC submissions cannot be modified.' } };
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'responses',
          column: 'responses_json',
          normalize: (v) => (v && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : null),
          validate: (v) => (!v ? 'responses must be a JSON object.' : null),
        },
        {
          key: 'status',
          column: 'status',
          validate: (v) => (!VALID_EDC_SUBMISSION_STATUSES.has(v) ? 'Invalid EDC submission status.' : null),
        },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      const reason = requireReasonText(body);
      if (!reason) return { status: 400, data: { error: 'A correction reason is required.' } };
      if (changes.amendments.length === 0) {
        const amendments = db.prepare(`
          SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
          FROM edc_submission_amendments WHERE submission_id = ? ORDER BY corrected_at ASC, rowid ASC
        `).all(submissionId);
        return {
          status: 200,
          data: {
            ...existing,
            study_id: existing.form_study_id,
            responses: JSON.parse(existing.responses_json || '{}'),
            amendments,
          },
        };
      }
      const now = new Date().toISOString();
      db.exec('SAVEPOINT amend_edc_submission');
      try {
        db.prepare(`UPDATE edc_submissions SET ${changes.updates.join(', ')} WHERE submission_id = ?`)
          .run(...changes.params, submissionId);
        recordFieldAmendments('edc_submission_amendments', 'submission_id', 'EDC-AMD', submissionId, changes.amendments, reason, auth.principal.id, now);
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: 'AMEND_EDC_SUBMISSION', entityType: 'EDC_SUBMISSION', entityId: submissionId,
          details: { participantId: existing.participant_id, formId: existing.form_id, amendments: changes.amendments, reason },
        });
        db.exec('RELEASE amend_edc_submission');
      } catch (error) {
        db.exec('ROLLBACK TO amend_edc_submission');
        db.exec('RELEASE amend_edc_submission');
        throw error;
      }
      const updated = db.prepare('SELECT * FROM edc_submissions WHERE submission_id = ?').get(submissionId);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM edc_submission_amendments WHERE submission_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(submissionId);
      return {
        status: 200,
        data: {
          ...updated,
          study_id: existing.form_study_id,
          responses: JSON.parse(updated.responses_json || '{}'),
          amendments,
        },
      };
    }

    // 16. Documents and protocols
    if (pathname === '/api/documents' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      const statusFilter = searchParams.get('status') || '';
      const documentTypeFilter = searchParams.get('documentType') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (statusFilter) { where += ' AND status = ?'; params.push(statusFilter); }
      if (documentTypeFilter) { where += ' AND document_type = ?'; params.push(documentTypeFilter); }
      const totalCount = db.prepare(`SELECT COUNT(*) AS count FROM clinical_documents WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM clinical_documents
        WHERE ${where}
        ORDER BY updated_at DESC, document_id ASC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          documents: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/documents' && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.title || !body?.documentType) {
        return { status: 400, data: { error: 'title and documentType are required.' } };
      }
      if (body.studyId && !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const id = body.documentId || `DOC-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      db.exec('SAVEPOINT create_document');
      try {
        db.prepare(`
          INSERT INTO clinical_documents (
            document_id, study_id, document_type, title, status,
            current_version, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(id, body.studyId || null, body.documentType, body.title, body.status || 'draft',
          auth.principal.name, now, now);
        if (typeof body.contentHash === 'string' && /^[a-f0-9]{64}$/i.test(body.contentHash)) {
          db.prepare(`
            INSERT INTO document_versions (
              document_id, version, content_hash, storage_uri, mime_type,
              size_bytes, uploaded_by, uploaded_at, change_note
            ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, body.contentHash.toLowerCase(), body.storageUri || null,
            body.mimeType || null, body.sizeBytes || null, auth.principal.name, now, body.changeNote || null);
        }
        db.exec('RELEASE create_document');
      } catch (error) {
        db.exec('ROLLBACK TO create_document');
        db.exec('RELEASE create_document');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_DOCUMENT', entityType: 'DOCUMENT', entityId: id,
        details: { documentType: body.documentType, studyId: body.studyId || null },
      });
      return { status: 201, data: db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id) };
    }
    const documentDetailMatch = pathname.match(/^\/api\/documents\/([^/]+)$/);
    if (documentDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(documentDetailMatch[1]);
      const document = db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id);
      if (!document || !canAccessStudyAssociation(auth.principal, document.study_id)) {
        return { status: 404, data: { error: 'Document not found or access is not permitted.' } };
      }
      const versions = db.prepare(`
        SELECT document_id, version, content_hash, storage_uri, mime_type, size_bytes, uploaded_by, uploaded_at, change_note
        FROM document_versions WHERE document_id = ? ORDER BY version ASC
      `).all(id);
      return { status: 200, data: { ...document, versions } };
    }
    if (documentDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(documentDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id);
      if (!existing || !canAccessStudyAssociation(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Document not found or access is not permitted.' } };
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'title',
          column: 'title',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'title must be a non-empty string.' : null),
        },
        {
          key: 'documentType',
          column: 'document_type',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'documentType must be a non-empty string.' : null),
        },
        {
          key: 'status',
          column: 'status',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v || v.length > 64 ? 'status must be 1-64 characters.' : null),
        },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      if (changes.amendments.length === 0) {
        const versions = db.prepare(`
          SELECT document_id, version, content_hash, storage_uri, mime_type, size_bytes, uploaded_by, uploaded_at, change_note
          FROM document_versions WHERE document_id = ? ORDER BY version ASC
        `).all(id);
        return { status: 200, data: { ...existing, versions } };
      }
      const now = new Date().toISOString();
      db.prepare(`UPDATE clinical_documents SET ${changes.updates.join(', ')}, updated_at = ? WHERE document_id = ?`)
        .run(...changes.params, now, id);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_DOCUMENT', entityType: 'DOCUMENT', entityId: id,
        details: {
          studyId: existing.study_id,
          changes: changes.amendments,
          reason: typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim() : null,
        },
      });
      const updated = db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id);
      const versions = db.prepare(`
        SELECT document_id, version, content_hash, storage_uri, mime_type, size_bytes, uploaded_by, uploaded_at, change_note
        FROM document_versions WHERE document_id = ? ORDER BY version ASC
      `).all(id);
      return { status: 200, data: { ...updated, versions } };
    }
    if (pathname.startsWith('/api/documents/') && pathname.endsWith('/versions') && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(pathname.slice('/api/documents/'.length, -'/versions'.length));
      const document = db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id);
      if (!document || !canAccessStudyAssociation(auth.principal, document.study_id)) {
        return { status: 404, data: { error: 'Document not found or access is not permitted.' } };
      }
      if (typeof body?.contentHash !== 'string' || !/^[a-f0-9]{64}$/i.test(body.contentHash)) {
        return { status: 400, data: { error: 'contentHash must be a SHA-256 hex digest.' } };
      }
      const version = document.current_version + 1;
      const now = new Date().toISOString();
      db.exec('SAVEPOINT version_document');
      try {
        db.prepare(`
          INSERT INTO document_versions (
            document_id, version, content_hash, storage_uri, mime_type,
            size_bytes, uploaded_by, uploaded_at, change_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, version, body.contentHash.toLowerCase(), body.storageUri || null,
          body.mimeType || null, body.sizeBytes || null, auth.principal.name, now, body.changeNote || null);
        db.prepare('UPDATE clinical_documents SET current_version = ?, updated_at = ? WHERE document_id = ?')
          .run(version, now, id);
        db.exec('RELEASE version_document');
      } catch (error) {
        db.exec('ROLLBACK TO version_document');
        db.exec('RELEASE version_document');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'VERSION_DOCUMENT', entityType: 'DOCUMENT', entityId: id,
        details: { version, contentHash: body.contentHash.toLowerCase() },
      });
      return { status: 201, data: db.prepare('SELECT * FROM clinical_documents WHERE document_id = ?').get(id) };
    }

    // 17. Regulatory center
    if (pathname === '/api/regulatory/submissions' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const studyId = searchParams.get('studyId') || '';
      const statusFilter = searchParams.get('status') || '';
      const authorityFilter = searchParams.get('authority') || '';
      if (studyId && !canAccessStudy(auth.principal, studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const { limit, offset } = boundedPagination(searchParams);
      const scope = getStudyScope(auth.principal, 'study_id');
      let where = `${scope.predicate}`;
      const params = [...scope.params];
      if (studyId) { where += ' AND study_id = ?'; params.push(studyId); }
      if (statusFilter) { where += ' AND status = ?'; params.push(statusFilter); }
      if (authorityFilter) { where += ' AND authority = ?'; params.push(authorityFilter); }
      const totalCount = db.prepare(`SELECT COUNT(*) AS count FROM regulatory_submissions WHERE ${where}`).get(...params).count;
      const rows = db.prepare(`
        SELECT * FROM regulatory_submissions
        WHERE ${where}
        ORDER BY updated_at DESC, submission_id ASC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      return {
        status: 200,
        data: {
          submissions: rows,
          items: rows,
          total: totalCount,
          limit,
          offset,
          hasMore: offset + rows.length < totalCount,
        },
      };
    }
    if (pathname === '/api/regulatory/submissions' && method === 'POST') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.authority || !body?.submissionType) {
        return { status: 400, data: { error: 'authority and submissionType are required.' } };
      }
      const initialStatus = body.status || 'draft';
      if (!VALID_REGULATORY_STATUSES.has(initialStatus)) {
        return { status: 400, data: { error: 'Invalid regulatory submission status.' } };
      }
      if (body.studyId && !canAccessStudy(auth.principal, body.studyId)) {
        return { status: 404, data: { error: 'Study not found or access is not permitted.' } };
      }
      const id = body.submissionId || `REG-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      db.exec('SAVEPOINT create_regulatory_submission');
      try {
        db.prepare(`
          INSERT INTO regulatory_submissions (
            submission_id, study_id, authority, submission_type, reference_number,
            status, submitted_at, decision_at, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, body.studyId || null, body.authority, body.submissionType,
          body.referenceNumber || null, initialStatus, body.submittedAt || null,
          body.decisionAt || null, body.notes || null, now, now);
        db.prepare(`
          INSERT INTO regulatory_submission_status_history (
            history_id, submission_id, from_status, to_status, reason, changed_by, changed_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?)
        `).run(
          `REG-HIST-${crypto.randomUUID()}`,
          id,
          initialStatus,
          typeof body.reason === 'string' && body.reason.trim()
            ? body.reason.trim().slice(0, 1000)
            : 'Initial regulatory submission created.',
          auth.principal.id,
          now,
        );
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: 'CREATE_REGULATORY_SUBMISSION', entityType: 'REGULATORY_SUBMISSION', entityId: id,
          details: { studyId: body.studyId || null, authority: body.authority, status: initialStatus },
        });
        db.exec('RELEASE create_regulatory_submission');
      } catch (error) {
        db.exec('ROLLBACK TO create_regulatory_submission');
        db.exec('RELEASE create_regulatory_submission');
        throw error;
      }
      return { status: 201, data: db.prepare('SELECT * FROM regulatory_submissions WHERE submission_id = ?').get(id) };
    }

    const regulatoryDetailMatch = pathname.match(/^\/api\/regulatory\/submissions\/([^/]+)$/);
    if (regulatoryDetailMatch && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(regulatoryDetailMatch[1]);
      const submission = db.prepare('SELECT * FROM regulatory_submissions WHERE submission_id = ?').get(id);
      if (!submission || !canAccessStudyAssociation(auth.principal, submission.study_id)) {
        return { status: 404, data: { error: 'Regulatory submission not found or access is not permitted.' } };
      }
      const statusHistory = db.prepare(`
        SELECT history_id, from_status, to_status, reason, changed_by, changed_at
        FROM regulatory_submission_status_history
        WHERE submission_id = ?
        ORDER BY changed_at ASC, rowid ASC
      `).all(id);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM regulatory_submission_amendments
        WHERE submission_id = ?
        ORDER BY corrected_at ASC, rowid ASC
      `).all(id);
      return { status: 200, data: { ...submission, statusHistory, amendments } };
    }

    if (regulatoryDetailMatch && method === 'PATCH') {
      const auth = requirePermission(headers, 'write');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const id = decodeURIComponent(regulatoryDetailMatch[1]);
      const existing = db.prepare('SELECT * FROM regulatory_submissions WHERE submission_id = ?').get(id);
      if (!existing || !canAccessStudyAssociation(auth.principal, existing.study_id)) {
        return { status: 404, data: { error: 'Regulatory submission not found or access is not permitted.' } };
      }
      if (Object.prototype.hasOwnProperty.call(body || {}, 'status')) {
        if (!VALID_REGULATORY_STATUSES.has(body.status)) {
          return { status: 400, data: { error: 'Invalid regulatory submission status.' } };
        }
        if (body.status !== existing.status) {
          const allowedTargets = REGULATORY_STATUS_TRANSITIONS[existing.status] || new Set();
          if (!allowedTargets.has(body.status)) {
            return {
              status: 409,
              data: { error: `Status transition from ${existing.status} to ${body.status} is not permitted.` },
            };
          }
        }
      }
      const changes = collectPatchChanges(existing, body, [
        {
          key: 'authority',
          column: 'authority',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'authority must be a non-empty string.' : null),
        },
        {
          key: 'submissionType',
          column: 'submission_type',
          normalize: (v) => (typeof v === 'string' ? v.trim() : v),
          validate: (v) => (typeof v !== 'string' || !v ? 'submissionType must be a non-empty string.' : null),
        },
        { key: 'referenceNumber', column: 'reference_number', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'status', column: 'status' },
        { key: 'submittedAt', column: 'submitted_at', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'decisionAt', column: 'decision_at', normalize: (v) => (v === '' || v === undefined ? null : v) },
        { key: 'notes', column: 'notes', normalize: (v) => (v === '' || v === undefined ? null : v) },
      ]);
      if (changes.error) return { status: 400, data: { error: changes.error } };
      if (changes.providedFields.length === 0) return { status: 400, data: { error: 'No supported fields were provided.' } };
      const reason = requireReasonText(body);
      if (!reason) return { status: 400, data: { error: 'A correction or status-transition reason is required.' } };
      if (changes.amendments.length === 0) {
        const statusHistory = db.prepare(`
          SELECT history_id, from_status, to_status, reason, changed_by, changed_at
          FROM regulatory_submission_status_history WHERE submission_id = ? ORDER BY changed_at ASC, rowid ASC
        `).all(id);
        const amendments = db.prepare(`
          SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
          FROM regulatory_submission_amendments WHERE submission_id = ? ORDER BY corrected_at ASC, rowid ASC
        `).all(id);
        return { status: 200, data: { ...existing, statusHistory, amendments } };
      }
      const now = new Date().toISOString();
      const statusChanged = changes.amendments.some((amendment) => amendment.field === 'status');
      db.exec('SAVEPOINT amend_regulatory_submission');
      try {
        db.prepare(`UPDATE regulatory_submissions SET ${changes.updates.join(', ')}, updated_at = ? WHERE submission_id = ?`)
          .run(...changes.params, now, id);
        recordFieldAmendments(
          'regulatory_submission_amendments',
          'submission_id',
          'REG-AMD',
          id,
          changes.amendments,
          reason,
          auth.principal.id,
          now,
        );
        if (statusChanged) {
          db.prepare(`
            INSERT INTO regulatory_submission_status_history (
              history_id, submission_id, from_status, to_status, reason, changed_by, changed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(`REG-HIST-${crypto.randomUUID()}`, id, existing.status, body.status, reason, auth.principal.id, now);
        }
        logAuditEvent({
          actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
          action: statusChanged ? 'TRANSITION_REGULATORY_SUBMISSION_STATUS' : 'AMEND_REGULATORY_SUBMISSION',
          entityType: 'REGULATORY_SUBMISSION', entityId: id,
          details: {
            studyId: existing.study_id,
            amendments: changes.amendments,
            statusTransition: statusChanged ? { from: existing.status, to: body.status } : null,
            reason,
          },
        });
        db.exec('RELEASE amend_regulatory_submission');
      } catch (error) {
        db.exec('ROLLBACK TO amend_regulatory_submission');
        db.exec('RELEASE amend_regulatory_submission');
        throw error;
      }
      const updated = db.prepare('SELECT * FROM regulatory_submissions WHERE submission_id = ?').get(id);
      const statusHistory = db.prepare(`
        SELECT history_id, from_status, to_status, reason, changed_by, changed_at
        FROM regulatory_submission_status_history WHERE submission_id = ? ORDER BY changed_at ASC, rowid ASC
      `).all(id);
      const amendments = db.prepare(`
        SELECT amendment_id, field_name, old_value, new_value, reason, corrected_by, corrected_at
        FROM regulatory_submission_amendments WHERE submission_id = ? ORDER BY corrected_at ASC, rowid ASC
      `).all(id);
      return { status: 200, data: { ...updated, statusHistory, amendments } };
    }

    // 18. Users and roles
    if (pathname === '/api/users' && method === 'GET') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const rows = db.prepare(`
        SELECT u.user_id, u.organization_id, u.email, u.display_name, u.status,
               u.created_at, u.updated_at, u.last_login_at,
               GROUP_CONCAT(r.name, ', ') AS roles
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.user_id
        LEFT JOIN roles r ON r.role_id = ur.role_id
        GROUP BY u.user_id
        ORDER BY u.display_name ASC
      `).all();
      return { status: 200, data: { users: rows, total: rows.length } };
    }
    if (pathname === '/api/users' && method === 'POST') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.email || !body?.displayName || typeof body.email !== 'string' || typeof body.password !== 'string') {
        return { status: 400, data: { error: 'email, displayName, and an initial password are required.' } };
      }
      if (
        body.email.length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())
      ) {
        return { status: 400, data: { error: 'A valid email address is required.' } };
      }
      if (body.displayName.trim().length > 120 || !body.displayName.trim()) {
        return { status: 400, data: { error: 'displayName must contain 1-120 characters.' } };
      }
      if (body.status !== undefined && !['active', 'disabled'].includes(body.status)) {
        return { status: 400, data: { error: 'status must be active or disabled.' } };
      }
      if (!validatePassword(body.password)) {
        return { status: 400, data: { error: 'Password must be 12-128 characters and contain no control characters.' } };
      }
      if (body.roleIds !== undefined && (
        !Array.isArray(body.roleIds)
        || body.roleIds.length > 10
        || body.roleIds.some((roleId) => typeof roleId !== 'string')
        || new Set(body.roleIds).size !== body.roleIds.length
      )) {
        return { status: 400, data: { error: 'roleIds must be an array of at most 10 role identifiers.' } };
      }
      const roleIds = body.roleIds || [];
      if (roleIds.some((roleId) => !db.prepare('SELECT 1 FROM roles WHERE role_id = ?').get(roleId))) {
        return { status: 400, data: { error: 'One or more role identifiers are invalid.' } };
      }
      const id = body.userId || `USR-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const passwordHash = await hashPassword(body.password);
      db.exec('SAVEPOINT provision_user');
      try {
        db.prepare(`
          INSERT INTO users (
            user_id, organization_id, email, display_name, status,
            password_hash, password_salt, created_at, updated_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)
        `).run(id, body.organizationId || null, body.email.trim().toLowerCase(),
          body.displayName.trim(), body.status || 'active', passwordHash, now, now);
        const assign = db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)');
        for (const roleId of roleIds) assign.run(id, roleId);
        db.exec('RELEASE provision_user');
      } catch (error) {
        db.exec('ROLLBACK TO provision_user');
        db.exec('RELEASE provision_user');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'CREATE_USER', entityType: 'USER', entityId: id,
      });
      return {
        status: 201,
        data: db.prepare(`
          SELECT user_id, organization_id, email, display_name, status, created_at, updated_at, last_login_at
          FROM users WHERE user_id = ?
        `).get(id),
      };
    }
    const userStudyAccessMatch = pathname.match(/^\/api\/users\/([^/]+)\/studies$/);
    if (userStudyAccessMatch && ['GET', 'PUT'].includes(method)) {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const userId = userStudyAccessMatch[1];
      if (!db.prepare('SELECT 1 FROM users WHERE user_id = ?').get(userId)) {
        return { status: 404, data: { error: 'User not found.' } };
      }
      if (method === 'GET') {
        const studyIds = db.prepare(`
          SELECT study_id FROM user_study_access
          WHERE user_id = ? ORDER BY study_id
        `).all(userId).map((row) => row.study_id);
        return { status: 200, data: { userId, studyIds } };
      }
      if (
        !Array.isArray(body?.studyIds)
        || body.studyIds.length > 500
        || body.studyIds.some((studyId) => (
          typeof studyId !== 'string'
          || !studyId.trim()
          || studyId.length > 200
        ))
        || new Set(body.studyIds).size !== body.studyIds.length
      ) {
        return { status: 400, data: { error: 'studyIds must contain at most 500 unique, non-empty study identifiers.' } };
      }
      const now = new Date().toISOString();
      const previousStudyIds = db.prepare(`
        SELECT study_id FROM user_study_access WHERE user_id = ?
      `).all(userId).map((row) => row.study_id);
      const retainedStudyIds = new Set(body.studyIds.map((studyId) => normalizeStudyId(studyId.trim())));
      db.exec('SAVEPOINT replace_user_study_access');
      try {
        db.prepare('DELETE FROM user_study_access WHERE user_id = ?').run(userId);
        const revokeScopedPermissions = db.prepare(`
          DELETE FROM user_study_scoped_permissions
          WHERE user_id = ? AND study_id = ?
        `);
        for (const previousStudyId of previousStudyIds) {
          if (!retainedStudyIds.has(normalizeStudyId(previousStudyId))) {
            const permissionHistory = db.prepare(`
              SELECT permission.name, assignment.granted_by, assignment.granted_at
              FROM user_study_scoped_permissions AS assignment
              JOIN permissions AS permission ON permission.permission_id = assignment.permission_id
              WHERE assignment.user_id = ? AND assignment.study_id = ?
              ORDER BY permission.name
            `).all(userId, previousStudyId);
            const revoked = revokeScopedPermissions.run(userId, previousStudyId);
            if (revoked.changes > 0) {
              logAuditEvent({
                actorId: auth.principal.id,
                actorName: auth.principal.name,
                actorRole: auth.principal.role,
                action: 'REVOKE_STUDY_SCOPED_PERMISSIONS',
                entityType: 'USER_STUDY_PERMISSIONS',
                entityId: userId,
                details: {
                  requester: auth.principal.id,
                  approver: null,
                  targetUser: userId,
                  studyId: previousStudyId,
                  permissions: permissionHistory.map((permission) => ({
                    permission: permission.name,
                    action: 'REVOKE',
                    grantedBy: permission.granted_by,
                    grantedAt: permission.granted_at,
                  })),
                  revokedAt: now,
                  reason: 'Explicit study access was removed.',
                },
              });
            }

            const pendingRequests = db.prepare(`
              SELECT request_id, requested_by, requested_at
              FROM study_scoped_permission_requests
              WHERE user_id = ? AND study_id = ? AND status = 'PENDING'
            `).all(userId, previousStudyId);
            for (const request of pendingRequests) {
              const changes = db.prepare(`
                SELECT permission_name AS permission, action
                FROM study_scoped_permission_request_items
                WHERE request_id = ?
                ORDER BY permission_name
              `).all(request.request_id);
              db.prepare(`
                UPDATE study_scoped_permission_requests
                SET status = 'CANCELLED', decided_by = ?, decided_at = ?,
                    decision_reason = 'Target study access was removed.'
                WHERE request_id = ? AND status = 'PENDING'
              `).run(auth.principal.id, now, request.request_id);
              logAuditEvent({
                actorId: auth.principal.id,
                actorName: auth.principal.name,
                actorRole: auth.principal.role,
                action: 'CANCEL_STUDY_SCOPED_PERMISSION_REQUEST',
                entityType: 'STUDY_SCOPED_PERMISSION_REQUEST',
                entityId: request.request_id,
                details: {
                  requester: request.requested_by,
                  approver: null,
                  targetUser: userId,
                  studyId: previousStudyId,
                  permissions: changes,
                  requestedAt: request.requested_at,
                  decidedAt: now,
                  action: 'CANCEL',
                  reason: 'Target study access was removed.',
                },
              });
            }
          }
        }
        const grant = db.prepare(`
          INSERT INTO user_study_access (user_id, study_id, granted_by, granted_at)
          VALUES (?, ?, ?, ?)
        `);
        for (const studyId of body.studyIds) {
          grant.run(userId, studyId.trim(), auth.principal.id, now);
        }
        db.exec('RELEASE replace_user_study_access');
      } catch (error) {
        db.exec('ROLLBACK TO replace_user_study_access');
        db.exec('RELEASE replace_user_study_access');
        throw error;
      }
      logAuditEvent({
        actorId: auth.principal.id,
        actorName: auth.principal.name,
        actorRole: auth.principal.role,
        action: 'UPDATE_USER_STUDY_ACCESS',
        entityType: 'USER_STUDY_ACCESS',
        entityId: userId,
        details: { studyIds: body.studyIds.map((studyId) => studyId.trim()) },
      });
      return { status: 200, data: { userId, studyIds: body.studyIds.map((studyId) => studyId.trim()) } };
    }
    if (pathname === '/api/roles' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const roles = db.prepare('SELECT * FROM roles ORDER BY name ASC').all();
      const permissions = db.prepare(`
        SELECT rp.role_id, p.permission_id, p.name, p.description
        FROM role_permissions rp
        JOIN permissions p ON p.permission_id = rp.permission_id
        ORDER BY p.name ASC
      `).all();
      return { status: 200, data: { roles, permissions } };
    }

    // 19. Organization settings
    if (pathname === '/api/organization/settings' && method === 'GET') {
      const auth = requirePermission(headers, 'read');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      const rows = db.prepare('SELECT * FROM organization_settings').all();
      return { status: 200, data: { settings: rows.map((row) => ({ ...row, settings: JSON.parse(row.settings_json || '{}') })) } };
    }
    if (pathname === '/api/organization/settings' && method === 'PUT') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      if (!body?.organizationId || !body?.settings || typeof body.settings !== 'object') {
        return { status: 400, data: { error: 'organizationId and a settings object are required.' } };
      }
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO organizations (organization_id, name, settings_json, created_at, updated_at)
        VALUES (?, ?, '{}', ?, ?)
        ON CONFLICT(organization_id) DO NOTHING
      `).run(body.organizationId, body.organizationId, now, now);
      db.prepare(`
        INSERT INTO organization_settings (organization_id, settings_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(organization_id) DO UPDATE SET
          settings_json = excluded.settings_json,
          updated_at = excluded.updated_at
      `).run(body.organizationId, JSON.stringify(body.settings), now);
      logAuditEvent({
        actorId: auth.principal.id, actorName: auth.principal.name, actorRole: auth.principal.role,
        action: 'UPDATE_ORGANIZATION_SETTINGS', entityType: 'ORGANIZATION',
        entityId: body.organizationId,
      });
      return { status: 200, data: db.prepare('SELECT * FROM organization_settings WHERE organization_id = ?').get(body.organizationId) };
    }

    // 20. Audit verification
    if (pathname === '/api/audit-trail/verify' && method === 'GET') {
      const auth = requirePermission(headers, 'admin');
      if (!auth.allowed) return { status: auth.status, data: { error: auth.error } };
      return { status: 200, data: verifyAuditTrail() };
    }

    return { status: 404, data: { error: `Endpoint ${pathname} not found` } };
  } catch (err) {
    if (err instanceof RequestValidationError || err instanceof FhirImportValidationError) {
      return { status: 400, data: { error: err.message } };
    }
    console.error(`API Error on ${method} ${pathname}:`, err.message);
    return { status: 500, data: { error: 'The request could not be completed.' } };
  }
}
