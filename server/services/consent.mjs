import { db } from '../db.mjs';

export const CONSENT_PERMISSION_NAMES = [
  'consent.read',
  'consent.record',
  'consent.withdraw',
  'consent.version.manage',
  'consent.version.approve',
  'consent.correct',
];

export const CONSENT_PERMISSION_BUNDLES = {
  recorder: ['consent.read', 'consent.record'],
  withdrawer: ['consent.read', 'consent.withdraw'],
  manager: ['consent.read', 'consent.version.manage'],
  approver: ['consent.read', 'consent.version.approve'],
  corrector: ['consent.read', 'consent.correct'],
  viewer: ['consent.read'],
};

export const FHIR_PURPOSES = {
  RESEARCH: 'fhir.import.research',
  SAFETY_REPORTING: 'fhir.import.safety',
  HISTORICAL_RECORD: 'fhir.import.historical',
};

const CONSENT_OPERATIONS = new Set([
  'VISIT_CREATE',
  'LAB_CREATE',
  'EDC_SUBMISSION',
]);

const VALID_FHIR_RESOURCE_TYPES = new Set([
  'Patient',
  'ResearchSubject',
  'Observation',
]);

const VALID_FHIR_OPERATIONS = new Set([
  'PERSIST_RESOURCE',
  'MAP_PARTICIPANT',
  'MAP_OBSERVATION_TO_LAB',
]);

const STUDY_REFERENCE_MARKER = '/ResearchStudy/';

export function normalizeStudyId(studyId) {
  if (typeof studyId !== 'string') return '';
  const markerIndex = studyId.lastIndexOf(STUDY_REFERENCE_MARKER);
  if (markerIndex >= 0) {
    return studyId.slice(markerIndex + STUDY_REFERENCE_MARKER.length).split(/[/?#]/, 1)[0];
  }
  if (studyId.startsWith('ResearchStudy/')) {
    return studyId.slice('ResearchStudy/'.length).split(/[/?#]/, 1)[0];
  }
  return studyId;
}

export function hasExplicitStudyAccess(principal, studyId) {
  if (!principal?.id || typeof studyId !== 'string' || !studyId) return false;
  const targetStudy = normalizeStudyId(studyId);
  if (!targetStudy) return false;
  const grants = db.prepare(`
    SELECT study_id
    FROM user_study_access
    WHERE user_id = ?
  `).all(principal.id);
  return grants.some((grant) => normalizeStudyId(grant.study_id) === targetStudy);
}

export function hasStudyPermission(principal, studyId, permissionName) {
  if (!hasExplicitStudyAccess(principal, studyId)) return false;
  const studyAssignments = db.prepare(`
    SELECT assignment.study_id
    FROM user_study_scoped_permissions AS assignment
    JOIN permissions AS permission
      ON permission.permission_id = assignment.permission_id
    WHERE assignment.user_id = ? AND permission.name = ?
  `).all(principal.id, permissionName);
  const targetStudy = normalizeStudyId(studyId);
  return studyAssignments.some((assignment) => normalizeStudyId(assignment.study_id) === targetStudy);
}

export function getConsentState(consentId) {
  return db.prepare(`
    SELECT to_status, event_type, actor_id, occurred_at, evidence_reference, reason
    FROM participant_consent_events
    WHERE consent_id = ?
    ORDER BY rowid DESC
    LIMIT 1
  `).get(consentId) || null;
}

export function isConsentVersionApproved(version) {
  if (!version
    || version.approval_status !== 'APPROVED'
    || !version.approval_id
    || version.current_content_hash !== version.content_hash) {
    return false;
  }
  const latestEvent = db.prepare(`
    SELECT status
    FROM consent_version_events
    WHERE document_version_id = ?
    ORDER BY rowid DESC
    LIMIT 1
  `).get(version.document_version_id);
  return latestEvent?.status === 'APPROVED';
}

function isApplicableThroughDeterminations(consent, currentVersionId) {
  if (consent.document_version_id === currentVersionId) return true;
  let nextVersionId = currentVersionId;
  const visited = new Set();
  while (nextVersionId && !visited.has(nextVersionId)) {
    visited.add(nextVersionId);
    const determination = db.prepare(`
      SELECT previous_document_version_id, requires_reconsent
      FROM consent_reconsent_determinations
      WHERE study_id = ?
        AND consent_type = ?
        AND new_document_version_id = ?
    `).get(consent.study_id, consent.consent_type, nextVersionId);
    if (!determination || determination.requires_reconsent === 1) return false;
    if (determination.previous_document_version_id === consent.document_version_id) return true;
    nextVersionId = determination.previous_document_version_id;
  }
  return false;
}

export function hasActiveConsentForOperation(participantId, studyId, operation) {
  if (!CONSENT_OPERATIONS.has(operation)) return false;
  const participant = db.prepare(`
    SELECT study_id FROM authorized_participants WHERE participant_id = ?
  `).get(participantId);
  if (!participant || normalizeStudyId(participant.study_id) !== normalizeStudyId(studyId)) return false;
  const requirement = db.prepare(`
    SELECT consent_type, study_id
    FROM study_consent_requirements
    WHERE operation = ?
  `).all(operation).find((row) => (
    normalizeStudyId(row.study_id) === normalizeStudyId(participant.study_id)
  ));
  if (!requirement) return false;

  const current = db.prepare(`
    SELECT consent.consent_id, consent.participant_id, consent.study_id,
           consent.consent_type, consent.document_version_id,
           event.to_status
    FROM participant_consent_current AS current
    JOIN participant_consents AS consent
      ON consent.consent_id = current.consent_id
    JOIN participant_consent_events AS event
      ON event.rowid = (
        SELECT latest.rowid
        FROM participant_consent_events AS latest
        WHERE latest.consent_id = consent.consent_id
        ORDER BY latest.rowid DESC
        LIMIT 1
      )
    WHERE current.participant_id = ?
      AND current.study_id = ?
      AND current.consent_type = ?
  `).get(participantId, participant.study_id, requirement.consent_type);
  if (!current || current.to_status !== 'CONSENTED') return false;

  const version = db.prepare(`
    SELECT version.document_version_id, version.study_id, version.consent_type,
           version.approval_status, version.content_hash,
           document_version.content_hash AS current_content_hash,
           approval.approval_id,
           type.current_document_version_id
    FROM study_consent_versions AS version
    JOIN document_versions AS document_version
      ON document_version.document_id = version.document_id
      AND document_version.version = version.document_version
    LEFT JOIN consent_version_approvals AS approval
      ON approval.study_id = version.study_id
      AND approval.document_version_id = version.document_version_id
      AND approval.content_hash = version.content_hash
      AND approval.status = 'APPROVED'
    JOIN study_consent_types AS type
      ON type.study_id = version.study_id
      AND type.consent_type = version.consent_type
    WHERE version.document_version_id = ?
      AND version.study_id = ?
      AND version.consent_type = ?
  `).get(current.document_version_id, participant.study_id, requirement.consent_type);
  if (!isConsentVersionApproved(version)) return false;
  return isApplicableThroughDeterminations(current, version.current_document_version_id);
}

export function validateFhirAuthorization(authorizationId, principal, studyId, purpose, sourceSystem) {
  if (!authorizationId || !studyId || !purpose || !sourceSystem) return null;
  if (!hasExplicitStudyAccess(principal, studyId)) return null;
  const requiredPermission = FHIR_PURPOSES[purpose];
  if (!requiredPermission || !hasStudyPermission(principal, studyId, requiredPermission)) return null;
  const authorization = db.prepare(`
    SELECT *
    FROM study_fhir_authorizations
    WHERE authorization_id = ?
      AND study_id = ?
      AND source_system = ?
      AND source_identity = ?
      AND purpose = ?
      AND data_classification = ?
      AND status = 'VERIFIED'
      AND verified_by IS NOT NULL
      AND verified_at IS NOT NULL
      AND effective_from <= ?
      AND (effective_to IS NULL OR effective_to >= ?)
  `).get(
    authorizationId,
    studyId,
    sourceSystem,
    principal.id,
    purpose,
    purpose,
    new Date().toISOString(),
    new Date().toISOString(),
  );
  return authorization || null;
}

export function validateFhirAuthorizationDefinition({
  purpose,
  resourceTypes,
  operations,
  dataClassification,
  effectiveFrom,
  effectiveTo,
}) {
  if (!Object.prototype.hasOwnProperty.call(FHIR_PURPOSES, purpose)) return 'Purpose is not allowed.';
  if (dataClassification !== purpose) return 'Data classification must match the explicitly approved purpose.';
  if (!Array.isArray(resourceTypes)
    || resourceTypes.length === 0
    || resourceTypes.some((type) => !VALID_FHIR_RESOURCE_TYPES.has(type))
    || new Set(resourceTypes).size !== resourceTypes.length) {
    return 'Resource types must be a non-empty list of supported FHIR resource types.';
  }
  if (!Array.isArray(operations)
    || operations.length === 0
    || operations.some((operation) => !VALID_FHIR_OPERATIONS.has(operation))
    || new Set(operations).size !== operations.length) {
    return 'Operations must be a non-empty list of supported FHIR operations.';
  }
  if (purpose !== 'RESEARCH'
    && operations.some((operation) => operation !== 'PERSIST_RESOURCE')) {
    return 'Safety and historical authorizations may only persist raw resources until a separate workflow is implemented.';
  }
  if (operations.includes('MAP_OBSERVATION_TO_LAB')
    && (purpose !== 'RESEARCH' || !resourceTypes.includes('Observation'))) {
    return 'Observation-to-laboratory mapping is available only for explicitly authorized research imports.';
  }
  if (operations.includes('MAP_PARTICIPANT')
    && (purpose !== 'RESEARCH'
      || !resourceTypes.includes('Patient')
      || !resourceTypes.includes('ResearchSubject'))) {
    return 'Participant mapping requires research purpose and both Patient and ResearchSubject resource types.';
  }
  if (typeof effectiveFrom !== 'string' || !Number.isFinite(Date.parse(effectiveFrom))) {
    return 'A valid effectiveFrom timestamp is required.';
  }
  if (effectiveTo !== undefined
    && effectiveTo !== null
    && (typeof effectiveTo !== 'string' || !Number.isFinite(Date.parse(effectiveTo))
      || Date.parse(effectiveTo) < Date.parse(effectiveFrom))) {
    return 'effectiveTo must be a valid timestamp on or after effectiveFrom.';
  }
  return null;
}
