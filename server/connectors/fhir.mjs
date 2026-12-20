import crypto from 'node:crypto';
import { db } from '../db.mjs';
import { finishSyncHistory, startSyncHistory } from '../services/syncHistory.mjs';
import { normalizeStudyId } from '../services/consent.mjs';

const FHIR_SOURCE_URL = 'https://hl7.org/fhir/R4/';
const VALID_BUNDLE_TYPES = new Set([
  'document',
  'message',
  'transaction',
  'transaction-response',
  'batch',
  'batch-response',
  'history',
  'searchset',
  'collection',
]);
const VALID_RESEARCH_SUBJECT_STATUSES = new Set([
  'candidate',
  'eligible',
  'follow-up',
  'ineligible',
  'on-study',
  'off-study',
  'withdrawn',
]);
const VALID_OBSERVATION_STATUSES = new Set([
  'registered',
  'preliminary',
  'final',
  'amended',
  'corrected',
  'cancelled',
  'entered-in-error',
  'unknown',
]);

export class FhirImportValidationError extends Error {}

function validateResource(resource) {
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
    return 'Resource must be a JSON object.';
  }
  if (typeof resource.resourceType !== 'string' || !/^[A-Z][A-Za-z0-9]+$/.test(resource.resourceType)) {
    return 'resourceType must be a valid FHIR resource type name.';
  }
  if (resource.id !== undefined && (
    typeof resource.id !== 'string'
    || !/^[A-Za-z0-9.-]{1,64}$/.test(resource.id)
  )) {
    return 'Resource id must be 1-64 characters using letters, digits, dot, or hyphen.';
  }
  if (resource.resourceType === 'Patient') {
    if (resource.gender !== undefined && !['male', 'female', 'other', 'unknown'].includes(resource.gender)) {
      return 'Patient.gender must be a FHIR administrative gender code.';
    }
    if (resource.birthDate !== undefined) {
      const date = resource.birthDate;
      if (typeof date !== 'string' || !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(date)) {
        return 'Patient.birthDate must be a FHIR date.';
      }
      if (date.length === 10) {
        const parsedDate = new Date(`${date}T00:00:00Z`);
        if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
          return 'Patient.birthDate is not a valid calendar date.';
        }
      }
    }
  }
  if (resource.resourceType === 'Observation') {
    if (
      !VALID_OBSERVATION_STATUSES.has(resource.status)
      || !resource.code
      || typeof resource.code !== 'object'
      || (typeof resource.code.text !== 'string' && !Array.isArray(resource.code.coding))
    ) {
      return 'Observation requires a valid status and a coded code.';
    }
  }
  if (resource.resourceType === 'ResearchSubject') {
    if (
      !VALID_RESEARCH_SUBJECT_STATUSES.has(resource.status)
      || typeof resource.study?.reference !== 'string'
      || !resource.study.reference
      || typeof resource.individual?.reference !== 'string'
      || !resource.individual.reference
    ) {
      return 'ResearchSubject requires a valid status, study.reference, and individual.reference.';
    }
  }
  return null;
}

function ageAt(dateOfBirth, atDate) {
  const birth = new Date(`${dateOfBirth}T00:00:00Z`);
  if (!Number.isFinite(birth.getTime())) return null;
  let age = atDate.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = atDate.getUTCMonth() < birth.getUTCMonth()
    || (atDate.getUTCMonth() === birth.getUTCMonth() && atDate.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age--;
  return age >= 0 && age <= 130 ? age : null;
}

function getResourceKey(resource) {
  if (resource.id) return `${resource.resourceType}/${resource.id}`;
  const digest = crypto.createHash('sha256').update(JSON.stringify(resource)).digest('hex').slice(0, 24);
  return `local-${digest}`;
}

export function importFhirResourceOrBundle(payload, sourceSystem = 'FHIR Gateway', authorizationContext) {
  if (!authorizationContext?.authorizationId
    || !authorizationContext.studyId
    || !authorizationContext.actorId
    || !Array.isArray(authorizationContext.operations)) {
    throw new FhirImportValidationError('A verified study authorization context is required');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new FhirImportValidationError('Invalid FHIR payload: expected a JSON object');
  }

  let entries;
  if (payload.resourceType === 'Bundle') {
    if (!VALID_BUNDLE_TYPES.has(payload.type) || !Array.isArray(payload.entry)) {
      throw new FhirImportValidationError('FHIR Bundle requires a valid type and an entry array');
    }
    entries = payload.entry.map((entry) => entry?.resource);
  } else if (typeof payload.resourceType === 'string') {
    entries = [payload];
  } else {
    throw new FhirImportValidationError('Payload is neither a FHIR Bundle nor a FHIR Resource');
  }
  if (entries.length > 500) {
    throw new FhirImportValidationError('FHIR import is limited to 500 resources per request');
  }

  const resources = [];
  const validationErrors = [];
  for (const [index, resource] of entries.entries()) {
    const error = validateResource(resource);
    if (error) validationErrors.push({ index, error });
    else resources.push(resource);
  }
  if (validationErrors.length > 0) {
    throw new FhirImportValidationError(`FHIR payload failed structural validation at resource ${validationErrors[0].index}`);
  }
  if (authorizationContext.operations.includes('MAP_OBSERVATION_TO_LAB')) {
    const invalidObservationIndex = resources.findIndex((resource) => (
      resource.resourceType === 'Observation'
      && (typeof resource.subject?.reference !== 'string'
        || !Number.isFinite(resource.valueQuantity?.value)
        || typeof (resource.effectiveDateTime || resource.issued) !== 'string')
    ));
    if (invalidObservationIndex >= 0) {
      throw new FhirImportValidationError(`Observation at resource ${invalidObservationIndex} is incomplete for laboratory mapping`);
    }
  }

  const history = startSyncHistory({
    sourceId: 'fhir_r4_import',
    sourceUrl: FHIR_SOURCE_URL,
    operation: 'import',
  });
  const now = new Date().toISOString();
  const patientResources = new Map(
    resources
      .filter((resource) => resource.resourceType === 'Patient' && resource.id)
      .map((resource) => [`Patient/${resource.id}`, resource]),
  );
  const upsertFhir = db.prepare(`
    INSERT INTO fhir_resources (
      resource_id, resource_type, source_system, raw_json, validation_status, imported_at
    ) VALUES (?, ?, ?, ?, 'VALID', ?)
    ON CONFLICT(resource_id) DO NOTHING
  `);
  const insertParticipant = db.prepare(`
    INSERT INTO authorized_participants (
      participant_id, study_id, cohort, gender, age, enrollment_date,
      status, consent_version, consent_date, created_at, updated_at
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, NULL, ?, ?)
    ON CONFLICT(participant_id) DO NOTHING
  `);
  const insertLab = db.prepare(`
    INSERT INTO authorized_labs (
      lab_id, participant_id, test_name, value, unit, reference_range, flag, collected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(lab_id) DO NOTHING
  `);
  const insertAuthorization = db.prepare(`
    INSERT INTO fhir_resource_authorizations (
      resource_id, authorization_id, study_id, purpose, data_classification,
      source_identity, imported_by, operation, imported_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let insertedCount = 0;
  let mappedParticipants = 0;
  let mappedObservations = 0;
  let duplicateCount = 0;
  db.exec('SAVEPOINT import_fhir_resources');
  try {
    for (const resource of resources) {
      const resourceKey = getResourceKey(resource);
      const priorAuthorization = db.prepare(`
        SELECT authorization_id, study_id, purpose, data_classification, source_identity
        FROM fhir_resource_authorizations
        WHERE resource_id = ?
      `).get(resourceKey);
      const result = upsertFhir.run(
        resourceKey,
        resource.resourceType,
        sourceSystem,
        JSON.stringify(resource),
        now,
      );
      if (result.changes === 0) {
        if (!priorAuthorization
          || priorAuthorization.authorization_id !== authorizationContext.authorizationId
          || normalizeStudyId(priorAuthorization.study_id) !== normalizeStudyId(authorizationContext.studyId)
          || priorAuthorization.purpose !== authorizationContext.purpose
          || priorAuthorization.data_classification !== authorizationContext.dataClassification
          || priorAuthorization.source_identity !== authorizationContext.sourceIdentity) {
          throw new FhirImportValidationError('The FHIR resource was previously imported under a different or unverifiable authorization');
        }
        duplicateCount++;
        continue;
      }
      insertedCount++;
      insertAuthorization.run(
        resourceKey,
        authorizationContext.authorizationId,
        authorizationContext.studyId,
        authorizationContext.purpose,
        authorizationContext.dataClassification,
        authorizationContext.sourceIdentity,
        authorizationContext.actorId,
        authorizationContext.operations.join(','),
        now,
      );

      if (authorizationContext.operations.includes('MAP_PARTICIPANT')
        && resource.resourceType === 'ResearchSubject') {
        const patientReference = resource.individual.reference;
        const patient = patientResources.get(patientReference);
        const patientId = patientReference.startsWith('Patient/')
          ? patientReference.slice('Patient/'.length)
          : null;
        const studyId = authorizationContext.studyId;
        const existingParticipant = patientId
          ? db.prepare(`
            SELECT study_id FROM authorized_participants WHERE participant_id = ?
          `).get(patientId)
          : null;
        if (existingParticipant
          && normalizeStudyId(existingParticipant.study_id) !== normalizeStudyId(studyId)) {
          throw new FhirImportValidationError(
            'ResearchSubject cannot be mapped to an authorized participant in the target study',
          );
        }
        if (patient && patientId) {
          const age = patient.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate)
            ? ageAt(patient.birthDate, new Date())
            : null;
          const result = insertParticipant.run(
            patientId,
            studyId,
            patient.gender || null,
            age,
            resource.period?.start || null,
            resource.status,
            now,
            now,
          );
          mappedParticipants += result.changes > 0 ? 1 : 0;
        } else if (patientId && !existingParticipant) {
            throw new FhirImportValidationError('ResearchSubject cannot be mapped to an authorized participant in the target study');
        }
      }
    }

    for (const resource of resources) {
      const resourceKey = getResourceKey(resource);
      if (authorizationContext.operations.includes('MAP_OBSERVATION_TO_LAB')
        && resource.resourceType === 'Observation') {
        const patientReference = resource.subject?.reference;
        const patientId = typeof patientReference === 'string'
          && patientReference.startsWith('Patient/')
          ? patientReference.slice('Patient/'.length)
          : null;
        const participant = patientId
          ? db.prepare(`
            SELECT participant_id, study_id FROM authorized_participants WHERE participant_id = ?
          `).get(patientId)
          : null;
        const testName = resource.code.text || resource.code.coding?.find((coding) => coding.display)?.display;
        const value = resource.valueQuantity?.value;
        const collectedAt = resource.effectiveDateTime || resource.issued;
        if (
          participant
          && normalizeStudyId(participant.study_id) === normalizeStudyId(authorizationContext.studyId)
          && typeof testName === 'string'
          && testName.trim()
          && Number.isFinite(value)
          && typeof collectedAt === 'string'
        ) {
          const flag = resource.interpretation?.[0]?.text
            || resource.interpretation?.[0]?.coding?.[0]?.display
            || null;
          const result = insertLab.run(
            resourceKey,
            participant.participant_id,
            testName,
            value,
            resource.valueQuantity.unit || null,
            resource.referenceRange?.[0]?.text || null,
            flag,
            collectedAt,
          );
          mappedObservations += result.changes > 0 ? 1 : 0;
        } else {
          throw new FhirImportValidationError('Observation cannot be mapped to a participant and laboratory record in the target study');
        }
      }
    }
    db.exec('RELEASE import_fhir_resources');
  } catch (error) {
    db.exec('ROLLBACK TO import_fhir_resources');
    db.exec('RELEASE import_fhir_resources');
    finishSyncHistory(history.syncId, { status: 'failed', errorMessage: error.message });
    throw error;
  }

  const count = db.prepare('SELECT COUNT(*) AS count FROM fhir_resources').get().count;
  const sourceStatus = validationErrors.length > 0
    ? 'Failed validation'
    : insertedCount > 0
      ? 'Imported'
      : 'Import required';
  db.prepare(`
    UPDATE data_sources
    SET status = ?, last_attempt = ?, last_sync = CASE WHEN ? = 'Imported' THEN ? ELSE last_sync END,
        records_retrieved = ?, records_validated = ?, records_rejected = ?,
        error_message = NULL
    WHERE id = 'fhir_r4_import'
  `).run(sourceStatus, now, sourceStatus, now, count, count, validationErrors.length);
  finishSyncHistory(history.syncId, {
    status: 'succeeded',
    recordsRetrieved: entries.length,
    recordsInserted: insertedCount,
    recordsSkipped: duplicateCount + validationErrors.length,
  });

  return {
    success: validationErrors.length === 0,
    totalProcessed: entries.length,
    validResources: resources.length,
    importedResources: insertedCount,
    duplicateResources: duplicateCount,
    rejectedResources: validationErrors.length,
    mappedParticipants,
    mappedObservations,
    validationErrors: validationErrors.slice(0, 20),
    importedAt: now,
    validationProfile: 'Structural FHIR R4 checks; full profile validation is not configured.',
  };
}
