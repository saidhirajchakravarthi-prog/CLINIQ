import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { handleApiRequest } from '../api.mjs';
import { FhirImportValidationError, importFhirResourceOrBundle } from '../connectors/fhir.mjs';
import { db } from '../db.mjs';

function seedActiveConsentFixture(participantId, studyId, actorId) {
  const consentType = 'GENERAL_RESEARCH';
  const documentId = `TEST-CONSENT-DOC-${studyId}`;
  const documentVersionId = `TEST-CONSENT-VERSION-${studyId}`;
  const consentId = `TEST-CONSENT-${participantId}`;
  const contentHash = crypto.createHash('sha256').update(documentId).digest('hex');
  const now = '2026-01-01T00:00:00.000Z';

  db.prepare(`
    INSERT INTO clinical_documents (
      document_id, study_id, document_type, title, status,
      current_version, created_by, created_at, updated_at
    ) VALUES (?, ?, 'Consent', ?, 'active', 1, ?, ?, ?)
  `).run(documentId, studyId, `Consent ${studyId}`, actorId, now, now);
  db.prepare(`
    INSERT INTO document_versions (
      document_id, version, content_hash, uploaded_by, uploaded_at
    ) VALUES (?, 1, ?, ?, ?)
  `).run(documentId, contentHash, actorId, now);
  db.prepare(`
    INSERT INTO study_consent_types (
      study_id, consent_type, protocol_reference, confirmed_by, confirmed_at
    ) VALUES (?, ?, 'TEST-PROTOCOL-REFERENCE', ?, ?)
  `).run(studyId, consentType, actorId, now);
  db.prepare(`
    INSERT INTO study_consent_versions (
      document_version_id, study_id, consent_type, document_id,
      document_version, content_hash, approval_status, managed_by, managed_at
    ) VALUES (?, ?, ?, ?, 1, ?, 'APPROVED', ?, ?)
  `).run(documentVersionId, studyId, consentType, documentId, contentHash, actorId, now);
  db.prepare(`
    INSERT INTO consent_version_approvals (
      approval_id, study_id, document_id, document_version_id, document_version,
      content_hash, approved_by, approved_at, status
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'APPROVED')
  `).run(`TEST-APPROVAL-${studyId}`, studyId, documentId, documentVersionId,
    contentHash, actorId, now);
  db.prepare(`
    INSERT INTO consent_version_events (
      event_id, study_id, document_version_id, event_type, status, actor_id, occurred_at
    ) VALUES (?, ?, ?, 'VERSION_APPROVED', 'APPROVED', ?, ?)
  `).run(`TEST-VERSION-EVENT-${studyId}`, studyId, documentVersionId, actorId, now);
  db.prepare(`
    UPDATE study_consent_types SET current_document_version_id = ?
    WHERE study_id = ? AND consent_type = ?
  `).run(documentVersionId, studyId, consentType);
  const requirement = db.prepare(`
    INSERT INTO study_consent_requirements (
      study_id, operation, consent_type, protocol_reference, confirmed_by, confirmed_at
    ) VALUES (?, ?, ?, 'TEST-PROTOCOL-REFERENCE', ?, ?)
  `);
  for (const operation of ['VISIT_CREATE', 'LAB_CREATE', 'EDC_SUBMISSION']) {
    requirement.run(studyId, operation, consentType, actorId, now);
  }
  db.prepare(`
    INSERT INTO participant_consents (
      consent_id, participant_id, study_id, consent_type, document_version_id,
      metadata_json, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?)
  `).run(consentId, participantId, studyId, consentType, documentVersionId, actorId, now, now);
  db.prepare(`
    INSERT INTO participant_consent_current (participant_id, study_id, consent_type, consent_id)
    VALUES (?, ?, ?, ?)
  `).run(participantId, studyId, consentType, consentId);
  db.prepare(`
    INSERT INTO participant_consent_events (
      event_id, consent_id, event_type, to_status, actor_id, occurred_at,
      evidence_reference, details_json
    ) VALUES (?, ?, 'EXPLICIT_CONSENT_RECORDED', 'CONSENTED', ?, ?,
      'test-fixture://explicit-consent', '{"explicitConsentAttested":true}')
  `).run(`TEST-CONSENT-EVENT-${participantId}`, consentId, actorId, now);
}

test('health endpoint reports API status without implementation details', async () => {
  const response = await handleApiRequest('/api/health', 'GET');
  assert.equal(response.status, 200);
  assert.equal(response.data.status, 'healthy');
  assert.equal('stack' in response.data, false);
});

test('readiness endpoint reports database and audit integrity only to authorized principals', async () => {
  const anonymous = await handleApiRequest('/api/health/readiness', 'GET');
  assert.equal(anonymous.status, 401);

  const previousToken = process.env.CLINIQ_ADMIN_TOKEN;
  process.env.CLINIQ_ADMIN_TOKEN = 'readiness-admin-token';
  try {
    const authorized = await handleApiRequest('/api/health/readiness', 'GET', null, {
      authorization: 'Bearer readiness-admin-token',
    });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.data.status, 'ready');
    assert.equal(authorized.data.databaseIntegrity, true);
    assert.equal(authorized.data.foreignKeyViolations, 0);
    assert.equal(authorized.data.auditTrail.valid, true);
  } finally {
    if (previousToken === undefined) delete process.env.CLINIQ_ADMIN_TOKEN;
    else process.env.CLINIQ_ADMIN_TOKEN = previousToken;
  }
});

test('public dashboard statistics are calculated from stored records', async () => {
  const response = await handleApiRequest('/api/dashboard/stats', 'GET');
  assert.equal(response.status, 200);
  assert.equal(typeof response.data.metrics.registeredStudiesRetrieved, 'number');
  assert.equal(typeof response.data.metrics.imagingCollectionsRetrieved, 'number');
  assert.equal(typeof response.data.metrics.imagingSeriesRetrieved, 'number');
  assert.ok(Array.isArray(response.data.sources));
  assert.ok(Array.isArray(response.data.statusDistribution));
  assert.ok(Array.isArray(response.data.conditionDistribution));
  assert.ok(Array.isArray(response.data.imagingModalityDistribution));
  assert.ok(Array.isArray(response.data.recentPublications));
  assert.ok(Array.isArray(response.data.recentImagingCollections));
});

test('participant details and FHIR imports are denied without the configured token', async () => {
  const previousToken = process.env.CLINIQ_CLINICAL_DATA_TOKEN;
  delete process.env.CLINIQ_CLINICAL_DATA_TOKEN;
  try {
    const participants = await handleApiRequest('/api/participants', 'GET');
    const importResponse = await handleApiRequest(
      '/api/participants/import-fhir',
      'POST',
      { resourceType: 'Patient', id: 'example' },
    );
    assert.equal(participants.status, 403);
    assert.equal(importResponse.status, 401);
  } finally {
    if (previousToken === undefined) delete process.env.CLINIQ_CLINICAL_DATA_TOKEN;
    else process.env.CLINIQ_CLINICAL_DATA_TOKEN = previousToken;
  }
});

test('invalid pagination and synchronization batch sizes are rejected before work starts', async () => {
  const pagination = await handleApiRequest('/api/trials?pageSize=0', 'GET');
  const batch = await handleApiRequest(
    '/api/data-sources/clinicaltrials_gov/sync?pageSize=26',
    'POST',
  );
  assert.equal(pagination.status, 400);
  assert.equal(batch.status, 400);
});

test('trial detail endpoint validates public registry identifiers', async () => {
  const response = await handleApiRequest('/api/trials/not-an-nct-id', 'GET');
  assert.equal(response.status, 400);
});

test('trial filters use stored condition, intervention, and country metadata', async () => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO clinical_trials (
        nct_id, title, status, conditions_json, locations_json, raw_json,
        source_updated_at, source_url, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'NCT99999999',
      'Filter contract test study',
      'RECRUITING',
      JSON.stringify(['Filter Test Condition']),
      JSON.stringify([{ country: 'Filter Test Country' }]),
      JSON.stringify({
        protocolSection: {
          armsInterventionsModule: {
            interventions: [{ name: 'Filter Test Intervention', type: 'DRUG' }],
          },
        },
      }),
      '2026-01-01',
      'https://clinicaltrials.gov/study/NCT99999999',
      '2026-01-01T00:00:00.000Z',
    );
    db.prepare(`
      INSERT INTO ctri_trials (
        ctri_id, title, status, locations_json, import_source, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'CTRI/2026/01/000001',
      'Filter contract test CTRI study',
      'Recruiting',
      JSON.stringify([{ country: 'Filter Test Country' }]),
      'test fixture',
      '2026-01-01T00:00:00.000Z',
    );

    for (const filter of [
      'condition=Filter%20Test%20Condition',
      'intervention=Filter%20Test%20Intervention',
      'country=Filter%20Test%20Country',
    ]) {
      const response = await handleApiRequest(`/api/trials?pageSize=10&${filter}`, 'GET');
      assert.equal(response.status, 200);
      assert.ok(response.data.trials.some((trial) => trial.nct_id === 'NCT99999999'));
    }

    const records = await handleApiRequest('/api/trials?pageSize=10&q=Filter%20Test', 'GET');
    const testStudy = records.data.trials.find((trial) => trial.nct_id === 'NCT99999999');
    assert.deepEqual(testStudy.interventions, [{ name: 'Filter Test Intervention', type: 'DRUG' }]);
    assert.deepEqual(testStudy.countries, ['Filter Test Country']);

    const ctriResponse = await handleApiRequest(
      '/api/ctri-trials?limit=10&country=Filter%20Test%20Country&q=Filter%20contract',
      'GET',
    );
    assert.equal(ctriResponse.status, 200);
    assert.equal(ctriResponse.data.total, 1);
    assert.equal(ctriResponse.data.trials[0].ctri_id, 'CTRI/2026/01/000001');
  } finally {
    db.exec('ROLLBACK');
  }
});

test('publication search returns matching source records and a total', async () => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO publications (
        pmid, title, authors_json, journal, pub_date, doi, abstract,
        source_url, query_term, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      '99999999',
      'Filter contract test publication',
      JSON.stringify(['Test Author']),
      'Test Journal',
      '2026',
      '10.1234/filter-test',
      null,
      'https://pubmed.ncbi.nlm.nih.gov/99999999/',
      'test',
      '2026-01-01T00:00:00.000Z',
    );
    const response = await handleApiRequest(
      '/api/publications?q=Filter%20contract%20test&limit=10',
      'GET',
    );
    assert.equal(response.status, 200);
    assert.equal(response.data.total, 1);
    assert.equal(response.data.publications[0].pmid, '99999999');
    assert.deepEqual(response.data.publications[0].authors, ['Test Author']);
  } finally {
    db.exec('ROLLBACK');
  }
});

test('imaging collection response identifies series without collection metadata', async () => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO imaging_series (series_uid, collection_id, ingested_at)
      VALUES (?, ?, ?)
    `).run('1.2.826.0.1.3680043.10.999.1', 'orphan-series-fixture', '2026-01-01T00:00:00.000Z');

    const response = await handleApiRequest('/api/imaging/collections', 'GET');
    assert.equal(response.status, 200);
    assert.ok(response.data.seriesOnlyCollectionIds.includes('orphan-series-fixture'));
    assert.ok(!response.data.collections.some((collection) => collection.collection_id === 'orphan-series-fixture'));
  } finally {
    db.exec('ROLLBACK');
  }
});

test('server bearer principals enable role-protected operational APIs', async () => {
  const previousToken = process.env.CLINIQ_ADMIN_TOKEN;
  process.env.CLINIQ_ADMIN_TOKEN = 'test-admin-token';
  db.exec('BEGIN IMMEDIATE');
  try {
    const headers = { authorization: 'Bearer test-admin-token' };
    assert.equal((await handleApiRequest('/api/ai/findings', 'GET')).status, 401);
    assert.equal((await handleApiRequest('/api/sync-history', 'GET')).status, 401);
    const me = await handleApiRequest('/api/me', 'GET', null, headers);
    assert.equal(me.status, 200);
    assert.equal(me.data.role, 'Administrator');

    const site = await handleApiRequest('/api/sites', 'POST', {
      siteId: 'TEST-SITE-1',
      name: 'Test Research Site',
      status: 'active',
    }, headers);
    assert.equal(site.status, 201);

    const participant = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'TEST-PARTICIPANT-1',
      studyId: 'NCT99999999',
      status: 'Enrolled',
    }, headers);
    assert.equal(participant.status, 200);

    const visit = await handleApiRequest('/api/participants/visits', 'POST', {
      visitId: 'TEST-VISIT-1',
      participantId: 'TEST-PARTICIPANT-1',
      studyId: 'NCT99999999',
      visitName: 'Baseline',
      visitNumber: 1,
      status: 'Scheduled',
    }, headers);
    assert.equal(visit.status, 403);

    const adverse = await handleApiRequest('/api/safety/adverse-events', 'POST', {
      aeId: 'TEST-AE-1',
      participantId: 'TEST-PARTICIPANT-1',
      studyId: 'NCT99999999',
      term: 'Test event',
      severity: 'Mild',
      reportedDate: '2026-01-01',
    }, headers);
    assert.equal(adverse.status, 201);

    const form = await handleApiRequest('/api/edc/forms', 'POST', {
      formId: 'TEST-FORM-1',
      studyId: 'NCT99999999',
      title: 'Test Form',
      version: '1.0',
      schema: { fields: [{ name: 'test', type: 'string' }] },
    }, headers);
    assert.equal(form.status, 201);

    const document = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'TEST-DOC-1',
      studyId: 'NCT99999999',
      documentType: 'Protocol',
      title: 'Test Protocol',
      contentHash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    }, headers);
    assert.equal(document.status, 201);

    const settings = await handleApiRequest('/api/organization/settings', 'PUT', {
      organizationId: 'TEST-ORG',
      settings: { timezone: 'UTC' },
    }, headers);
    assert.equal(settings.status, 200);

    const audit = await handleApiRequest('/api/audit-trail/verify', 'GET', null, headers);
    assert.equal(audit.status, 200);
    assert.equal(typeof audit.data.valid, 'boolean');
  } finally {
    db.exec('ROLLBACK');
    if (previousToken === undefined) delete process.env.CLINIQ_ADMIN_TOKEN;
    else process.env.CLINIQ_ADMIN_TOKEN = previousToken;
  }
});

test('database authentication covers sessions, lockout, password lifecycle, and role permissions', async () => {
  const previousAdminToken = process.env.CLINIQ_ADMIN_TOKEN;
  const previousTrustedOrigins = process.env.CLINIQ_TRUSTED_ORIGINS;
  process.env.CLINIQ_ADMIN_TOKEN = 'auth-test-admin-token';
  process.env.CLINIQ_TRUSTED_ORIGINS = 'https://trusted.example.test';
  const adminHeaders = { authorization: 'Bearer auth-test-admin-token' };
  const initialPassword = 'Correct Horse Battery 42!';
  let resetToken;
  const resetListener = ({ token }) => {
    if (token) resetToken = token;
  };
  db.exec('SAVEPOINT auth_test');
  try {
    const accounts = [
      ['researcher@example.test', 'Research User', 'ROLE-RESEARCHER', 'AUTH-RESEARCHER'],
      ['investigator@example.test', 'Investigator User', 'ROLE-INVESTIGATOR', 'AUTH-INVESTIGATOR'],
      ['datamanager@example.test', 'Data Manager', 'ROLE-DATA-MANAGER', 'AUTH-DATA-MANAGER'],
      ['viewer@example.test', 'Read Only User', 'ROLE-VIEWER', 'AUTH-VIEWER'],
      ['disabled@example.test', 'Disabled User', 'ROLE-VIEWER', 'AUTH-DISABLED'],
    ];
    const permissionAdmins = [
      ['permissions-admin-one@example.test', 'Permission Admin One', 'AUTH-PERMISSION-ADMIN-ONE'],
      ['permissions-admin-two@example.test', 'Permission Admin Two', 'AUTH-PERMISSION-ADMIN-TWO'],
    ];
    for (const [email, displayName, roleId, userId] of accounts) {
      const provisioned = await handleApiRequest('/api/users', 'POST', {
        userId,
        email,
        displayName,
        password: initialPassword,
        roleIds: [roleId],
        status: email === 'disabled@example.test' ? 'disabled' : 'active',
      }, adminHeaders);
      assert.equal(provisioned.status, 201);
      assert.equal('password_hash' in provisioned.data, false);
      assert.equal('password_salt' in provisioned.data, false);
      const credential = db.prepare('SELECT password_hash, password_salt FROM users WHERE user_id = ?')
        .get(userId);
      assert.match(credential.password_hash, /^scrypt\$32768\$8\$1\$/);
      assert.notEqual(credential.password_hash, initialPassword);
      assert.equal(credential.password_salt, null);
    }

    const existingStudyGrant = db.prepare(`
      SELECT 1
      FROM user_study_access
      WHERE user_id = ? AND study_id = ?
    `).get('AUTH-INVESTIGATOR', 'STUDY-ALPHA');

    if (!existingStudyGrant) {
      db.prepare(`
        INSERT INTO user_study_access
          (user_id, study_id, granted_by, granted_at)
        VALUES (?, ?, ?, ?)
      `).run(
        'AUTH-INVESTIGATOR',
        'STUDY-ALPHA',
        'AUTH-PERMISSION-ADMIN-ONE',
        '2026-01-01T00:00:00.000Z'
      );
    }
    for (const [email, displayName, userId] of permissionAdmins) {
      const provisioned = await handleApiRequest('/api/users', 'POST', {
        userId,
        email,
        displayName,
        password: initialPassword,
        roleIds: ['ROLE-ADMIN'],
        status: 'active',
      }, adminHeaders);
      assert.equal(provisioned.status, 201);
    }

    const resetWithoutDelivery = await handleApiRequest('/api/auth/password-reset/request', 'POST', {
      email: 'datamanager@example.test',
    });
    const unknownResetWithoutDelivery = await handleApiRequest('/api/auth/password-reset/request', 'POST', {
      email: 'unknown-reset@example.test',
    });
    assert.equal(resetWithoutDelivery.status, 503);
    assert.deepEqual(resetWithoutDelivery.data, unknownResetWithoutDelivery.data);
    process.on('cliniq:password-reset', resetListener);

    const unknown = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'unknown@example.test',
      password: initialPassword,
    }, { 'x-client-ip': '192.0.2.21' });
    const disabled = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'disabled@example.test',
      password: initialPassword,
    }, { 'x-client-ip': '192.0.2.22' });
    const badPassword = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'researcher@example.test',
      password: 'Definitely Wrong Password',
    }, { 'x-client-ip': '192.0.2.23' });
    assert.equal(unknown.status, 401);
    assert.equal(disabled.status, 401);
    assert.deepEqual(unknown.data, badPassword.data);
    const rejectedLoginOrigin = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'researcher@example.test',
      password: initialPassword,
    }, {
      origin: 'https://attacker.example',
      'x-client-ip': '192.0.2.24',
    });
    assert.equal(rejectedLoginOrigin.status, 403);

    const logins = {};
    for (const [email] of accounts.slice(0, 4)) {
      const response = await handleApiRequest('/api/auth/login', 'POST', {
        email,
        password: initialPassword,
      }, { 'x-client-ip': `192.0.2.${30 + Object.keys(logins).length}` });
      assert.equal(response.status, 200);
      assert.equal(JSON.stringify(response.data).includes('password_hash'), false);
      assert.equal(JSON.stringify(response.data).includes('sessionId'), false);
      assert.equal(typeof response.data.csrfToken, 'string');
      const cookie = response.headers['Set-Cookie'];
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Strict/);
      const sessionId = cookie.match(/^cliniq_session=([^;]+)/)[1];
      const userId = accounts.find(([accountEmail]) => accountEmail === email)[3];
      const storedSession = db.prepare('SELECT session_hash FROM auth_sessions WHERE user_id = ?')
        .get(userId);
      assert.equal(storedSession.session_hash, crypto.createHash('sha256').update(sessionId).digest('hex'));
      logins[email] = {
        headers: { cookie: `cliniq_session=${sessionId}` },
        sessionId,
        csrfToken: response.data.csrfToken,
      };
    }
    for (const [email, , userId] of permissionAdmins) {
      const response = await handleApiRequest('/api/auth/login', 'POST', {
        email,
        password: initialPassword,
      }, { 'x-client-ip': `192.0.2.${30 + Object.keys(logins).length}` });
      assert.equal(response.status, 200);
      const sessionId = response.headers['Set-Cookie'].match(/^cliniq_session=([^;]+)/)[1];
      logins[email] = {
        headers: { cookie: `cliniq_session=${sessionId}` },
        sessionId,
        csrfToken: response.data.csrfToken,
        userId,
      };
    }
    const withCsrf = (login) => ({
      ...login.headers,
      'x-csrf-token': login.csrfToken,
      origin: 'https://trusted.example.test',
    });

    const researcherMe = await handleApiRequest('/api/me', 'GET', null, logins['researcher@example.test'].headers);
    assert.equal(researcherMe.status, 200);
    const getCsrf = await handleApiRequest('/api/auth/csrf', 'GET', null, logins['researcher@example.test'].headers);
    assert.equal(getCsrf.status, 200);
    assert.equal(getCsrf.data.csrfToken, logins['researcher@example.test'].csrfToken);
    assert.equal((await handleApiRequest('/api/health', 'GET', null, {})).status, 200);
    assert.deepEqual(researcherMe.data.roles.map((role) => role.name), ['Researcher']);
    const researcherClinical = await handleApiRequest('/api/participants', 'GET', null, logins['researcher@example.test'].headers);
    assert.equal(researcherClinical.status, 403);
    const investigatorClinical = await handleApiRequest('/api/participants', 'GET', null, logins['investigator@example.test'].headers);
    const dataManagerClinical = await handleApiRequest('/api/participants', 'GET', null, logins['datamanager@example.test'].headers);
    assert.equal(investigatorClinical.status, 200);
    assert.equal(dataManagerClinical.status, 200);
    assert.equal(dataManagerClinical.data.participants.length, 0);
    const viewerWrite = await handleApiRequest('/api/sites', 'POST', {
      name: 'Should not be created',
    }, withCsrf(logins['viewer@example.test']));
    assert.equal(viewerWrite.status, 403);

    const selfGrant = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/studies',
      'PUT',
      { studyIds: ['STUDY-BETA'] },
      withCsrf(logins['investigator@example.test']),
    );
    assert.equal(selfGrant.status, 403);

    const grant = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/studies',
      'PUT',
      { studyIds: ['STUDY-ALPHA', "STUDY-BETA') OR 1=1 --"] },
      adminHeaders,
    );
    assert.equal(grant.status, 200);
    assert.deepEqual(grant.data.studyIds, ['STUDY-ALPHA', "STUDY-BETA') OR 1=1 --"]);

    const dataManagerGrant = await handleApiRequest(
      '/api/users/AUTH-DATA-MANAGER/studies',
      'PUT',
      { studyIds: ['STUDY-ALPHA', 'STUDY-BETA'] },
      adminHeaders,
    );
    assert.equal(dataManagerGrant.status, 200);
    const viewerStudyGrant = await handleApiRequest(
      '/api/users/AUTH-VIEWER/studies',
      'PUT',
      { studyIds: ['STUDY-ALPHA'] },
      adminHeaders,
    );
    assert.equal(viewerStudyGrant.status, 200);
    for (const [, , userId] of permissionAdmins) {
      const studyGrant = await handleApiRequest(
        `/api/users/${userId}/studies`,
        'PUT',
        { studyIds: ['STUDY-ALPHA'] },
        adminHeaders,
      );
      assert.equal(studyGrant.status, 200);
    }

    const requesterHeaders = withCsrf(logins['permissions-admin-one@example.test']);
    const approverHeaders = withCsrf(logins['permissions-admin-two@example.test']);
    const selfAssignment = await handleApiRequest(
      '/api/users/AUTH-PERMISSION-ADMIN-ONE/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', permissions: ['consent.read'] },
      requesterHeaders,
    );
    assert.equal(selfAssignment.status, 403);
    const unbackedAdminAssignment = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', permissions: ['consent.read'] },
      adminHeaders,
    );
    assert.equal(unbackedAdminAssignment.status, 403);
    const missingTargetStudyAccess = await handleApiRequest(
      '/api/users/AUTH-RESEARCHER/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', permissions: ['consent.read'] },
      requesterHeaders,
    );
    assert.equal(missingTargetStudyAccess.status, 409);

    const investigatorPermissionRequest = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/study-permissions',
      'PUT',
      {
        studyId: 'STUDY-ALPHA',
        bundles: ['recorder', 'withdrawer', 'manager', 'corrector'],
        permissions: ['fhir.authorization.manage', 'fhir.import.research'],
      },
      requesterHeaders,
    );
    assert.equal(investigatorPermissionRequest.status, 202);
    assert.equal(db.prepare(`
      SELECT COUNT(*) AS count FROM user_study_scoped_permissions
      WHERE user_id = 'AUTH-INVESTIGATOR'
    `).get().count, 0);
    const duplicatePermissionRequest = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/study-permissions',
      'PUT',
      {
        studyId: 'STUDY-ALPHA',
        bundles: ['recorder'],
      },
      requesterHeaders,
    );
    assert.equal(duplicatePermissionRequest.status, 409);
    assert.equal(duplicatePermissionRequest.data.error, 'A permission request is already pending for this user and study.');
    const requesterCannotApprove = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(investigatorPermissionRequest.data.requestId)}/approve`,
      'POST',
      {},
      requesterHeaders,
    );
    assert.equal(requesterCannotApprove.status, 403);
    const permissionRequestQueue = await handleApiRequest(
      '/api/study-permission-requests?studyId=STUDY-ALPHA',
      'GET',
      null,
      logins['permissions-admin-two@example.test'].headers,
    );
    assert.ok(permissionRequestQueue.data.requests.some(
      (request) => request.requestId === investigatorPermissionRequest.data.requestId,
    ));
    const investigatorPermissionApproval = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(investigatorPermissionRequest.data.requestId)}/approve`,
      'POST',
      {},
      approverHeaders,
    );
    assert.equal(investigatorPermissionApproval.status, 200);
    assert.equal(investigatorPermissionApproval.data.approvedBy, 'AUTH-PERMISSION-ADMIN-TWO');
    const permissionApprovalAudit = db.prepare(`
      SELECT details_json FROM audit_trail
      WHERE action = 'APPROVE_STUDY_SCOPED_PERMISSION_REQUEST'
        AND entity_id = ?
    `).get(investigatorPermissionRequest.data.requestId);
    const permissionApprovalDetails = JSON.parse(permissionApprovalAudit.details_json);
    assert.equal(permissionApprovalDetails.requester, 'AUTH-PERMISSION-ADMIN-ONE');
    assert.equal(permissionApprovalDetails.approver, 'AUTH-PERMISSION-ADMIN-TWO');
    assert.equal(permissionApprovalDetails.targetUser, 'AUTH-INVESTIGATOR');
    assert.equal(permissionApprovalDetails.studyId, 'STUDY-ALPHA');
    assert.ok(permissionApprovalDetails.requestedAt);
    assert.ok(permissionApprovalDetails.decidedAt);
    assert.ok(permissionApprovalDetails.permissions.some((entry) => entry.action === 'GRANT'));

    const targetCannotApprove = await handleApiRequest(
      '/api/users/AUTH-PERMISSION-ADMIN-TWO/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', permissions: ['consent.read'] },
      requesterHeaders,
    );
    assert.equal(targetCannotApprove.status, 202);
    const targetAdminApproval = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(targetCannotApprove.data.requestId)}/approve`,
      'POST',
      {},
      approverHeaders,
    );
    assert.equal(targetAdminApproval.status, 403);
    const removeTargetAccess = await handleApiRequest(
      '/api/users/AUTH-PERMISSION-ADMIN-TWO/studies',
      'PUT',
      { studyIds: [] },
      adminHeaders,
    );
    assert.equal(removeTargetAccess.status, 200);
    assert.equal(db.prepare(`
      SELECT status FROM study_scoped_permission_requests WHERE request_id = ?
    `).get(targetCannotApprove.data.requestId).status, 'CANCELLED');

    const dataManagerPermissionRequest = await handleApiRequest(
      '/api/users/AUTH-DATA-MANAGER/study-permissions',
      'PUT',
      {
        studyId: 'STUDY-ALPHA',
        bundles: ['approver'],
        permissions: ['fhir.authorization.manage'],
      },
      approverHeaders,
    );
    assert.equal(dataManagerPermissionRequest.status, 202);
    const dataManagerPermissionApproval = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(dataManagerPermissionRequest.data.requestId)}/approve`,
      'POST',
      {},
      requesterHeaders,
    );
    assert.equal(dataManagerPermissionApproval.status, 200);
    const viewerPermissionRequest = await handleApiRequest(
      '/api/users/AUTH-VIEWER/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', bundles: ['viewer'] },
      requesterHeaders,
    );
    assert.equal(viewerPermissionRequest.status, 202);
    const viewerPermissionApproval = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(viewerPermissionRequest.data.requestId)}/approve`,
      'POST',
      {},
      approverHeaders,
    );
    assert.equal(viewerPermissionApproval.status, 200);
    const investigatorWriteHeaders = withCsrf(logins['investigator@example.test']);
    const dataManagerWriteHeaders = withCsrf(logins['datamanager@example.test']);

    for (const [participantId, studyId] of [
      ['AUTH-PARTICIPANT-A', 'STUDY-ALPHA'],
      ['AUTH-PARTICIPANT-B', 'STUDY-BETA'],
    ]) {
      assert.equal((await handleApiRequest('/api/participants', 'POST', {
        participantId, studyId, status: 'Enrolled',
      }, adminHeaders)).status, 200);
      seedActiveConsentFixture(participantId, studyId, 'AUTH-INVESTIGATOR');
    }

    for (const [participantId, studyId] of [
      ['AUTH-PARTICIPANT-A', 'STUDY-ALPHA'],
      ['AUTH-PARTICIPANT-B', 'STUDY-BETA'],
    ]) {
      const studyHeaders = studyId === 'STUDY-ALPHA'
        ? investigatorWriteHeaders
        : dataManagerWriteHeaders;
      assert.equal((await handleApiRequest('/api/participants/labs', 'POST', {
        labId: `LAB-${participantId}`,
        participantId, testName: 'Test lab', value: 1, collectedAt: '2026-01-01',
      }, studyHeaders)).status, 201);
      assert.equal((await handleApiRequest('/api/participants/visits', 'POST', {
        visitId: `VISIT-${participantId}`,
        participantId, studyId, visitName: 'Baseline', status: 'Scheduled',
      }, studyHeaders)).status, 201);
      assert.equal((await handleApiRequest('/api/safety/adverse-events', 'POST', {
        aeId: `AE-${participantId}`,
        participantId, studyId, term: 'Test event', severity: 'Mild', reportedDate: '2026-01-01',
      }, studyHeaders)).status, 201);
      assert.equal((await handleApiRequest('/api/edc/forms', 'POST', {
        formId: `FORM-${participantId}`,
        studyId, title: 'Scoped Form', version: '1', schema: { fields: [] },
      }, adminHeaders)).status, 201);
      assert.equal((await handleApiRequest('/api/edc/submissions', 'POST', {
        submissionId: `SUB-${participantId}`,
        formId: `FORM-${participantId}`,
        participantId,
        responses: { value: 'protected' },
      }, studyHeaders)).status, 201);
    }

    const unscopedSite = await handleApiRequest('/api/sites', 'POST', {
      siteId: 'AUTH-UNSCOPED-SITE',
      name: 'Unscoped admin site',
    }, adminHeaders);
    assert.equal(unscopedSite.status, 201);
    const adminSiteUpdate = await handleApiRequest('/api/sites/AUTH-UNSCOPED-SITE', 'PATCH', {
      name: 'Updated unscoped admin site',
    }, adminHeaders);
    assert.equal(adminSiteUpdate.status, 200);
    const deniedUnscopedSiteUpdate = await handleApiRequest('/api/sites/AUTH-UNSCOPED-SITE', 'PATCH', {
      name: 'Unauthorized site update',
    }, investigatorWriteHeaders);
    const missingSiteUpdate = await handleApiRequest('/api/sites/AUTH-MISSING-SITE', 'PATCH', {
      name: 'Missing site update',
    }, investigatorWriteHeaders);
    assert.equal(deniedUnscopedSiteUpdate.status, 404);
    assert.deepEqual(deniedUnscopedSiteUpdate.data, missingSiteUpdate.data);

    const scopedSite = await handleApiRequest('/api/sites', 'POST', {
      siteId: 'AUTH-SCOPED-SITE',
      studyId: 'STUDY-ALPHA',
      name: 'Scoped site',
    }, adminHeaders);
    assert.equal(scopedSite.status, 201);
    const investigatorSiteUpdate = await handleApiRequest('/api/sites/AUTH-SCOPED-SITE', 'PATCH', {
      name: 'Updated scoped site',
    }, investigatorWriteHeaders);
    assert.equal(investigatorSiteUpdate.status, 200);
    const deniedStudyTransfer = await handleApiRequest('/api/sites/AUTH-SCOPED-SITE', 'PATCH', {
      studyId: null,
    }, investigatorWriteHeaders);
    assert.equal(deniedStudyTransfer.status, 404);
    const crossStudySite = await handleApiRequest('/api/sites', 'POST', {
      siteId: 'AUTH-CROSS-STUDY-SITE',
      studyId: 'STUDY-BETA',
      name: 'Other study site',
    }, adminHeaders);
    assert.equal(crossStudySite.status, 201);
    const deniedCrossStudySiteUpdate = await handleApiRequest('/api/sites/AUTH-CROSS-STUDY-SITE', 'PATCH', {
      name: 'Unauthorized cross-study site update',
    }, investigatorWriteHeaders);
    assert.equal(deniedCrossStudySiteUpdate.status, 404);

    const unscopedDocument = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'AUTH-UNSCOPED-DOCUMENT',
      documentType: 'Protocol',
      title: 'Unscoped admin protocol',
    }, adminHeaders);
    assert.equal(unscopedDocument.status, 201);
    const adminDocumentVersion = await handleApiRequest(
      '/api/documents/AUTH-UNSCOPED-DOCUMENT/versions',
      'POST',
      { contentHash: 'a'.repeat(64) },
      adminHeaders,
    );
    assert.equal(adminDocumentVersion.status, 201);
    const deniedUnscopedDocumentVersion = await handleApiRequest(
      '/api/documents/AUTH-UNSCOPED-DOCUMENT/versions',
      'POST',
      { contentHash: 'b'.repeat(64) },
      investigatorWriteHeaders,
    );
    const missingDocumentVersion = await handleApiRequest(
      '/api/documents/AUTH-MISSING-DOCUMENT/versions',
      'POST',
      { contentHash: 'b'.repeat(64) },
      investigatorWriteHeaders,
    );
    assert.equal(deniedUnscopedDocumentVersion.status, 404);
    assert.deepEqual(deniedUnscopedDocumentVersion.data, missingDocumentVersion.data);

    const scopedDocument = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'AUTH-SCOPED-DOCUMENT',
      studyId: 'STUDY-ALPHA',
      documentType: 'Protocol',
      title: 'Scoped protocol',
    }, adminHeaders);
    assert.equal(scopedDocument.status, 201);
    const investigatorDocumentVersion = await handleApiRequest(
      '/api/documents/AUTH-SCOPED-DOCUMENT/versions',
      'POST',
      { contentHash: 'c'.repeat(64) },
      investigatorWriteHeaders,
    );
    assert.equal(investigatorDocumentVersion.status, 201);
    const crossStudyDocument = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'AUTH-CROSS-STUDY-DOCUMENT',
      studyId: 'STUDY-BETA',
      documentType: 'Protocol',
      title: 'Other study protocol',
    }, adminHeaders);
    assert.equal(crossStudyDocument.status, 201);
    const deniedCrossStudyDocumentVersion = await handleApiRequest(
      '/api/documents/AUTH-CROSS-STUDY-DOCUMENT/versions',
      'POST',
      { contentHash: 'd'.repeat(64) },
      investigatorWriteHeaders,
    );
    assert.equal(deniedCrossStudyDocumentVersion.status, 404);

    const csrfHeaders = withCsrf(logins['investigator@example.test']);
    let csrfProbeCount = 0;
    const csrfProbe = (headers) => handleApiRequest('/api/participants/labs', 'POST', {
      labId: `CSRF-LAB-PROBE-${++csrfProbeCount}`,
      participantId: 'AUTH-PARTICIPANT-A',
      testName: 'CSRF probe',
      value: 1,
      collectedAt: '2026-01-01',
    }, headers);
    assert.equal((await csrfProbe({
      ...logins['investigator@example.test'].headers,
      origin: 'https://trusted.example.test',
    })).status, 403);
    assert.equal((await csrfProbe({ ...csrfHeaders, 'x-csrf-token': 'invalid-token' })).status, 403);
    assert.equal((await csrfProbe({ ...csrfHeaders, origin: 'https://attacker.example' })).status, 403);
    const withoutOrigin = { ...csrfHeaders };
    delete withoutOrigin.origin;
    assert.equal((await csrfProbe(withoutOrigin)).status, 403);
    const conflictingReferer = {
      ...csrfHeaders,
      referer: 'https://attacker.example/request',
    };
    assert.equal((await csrfProbe(conflictingReferer)).status, 403);
    const noCsrfTrustedOrigin = process.env.CLINIQ_TRUSTED_ORIGINS;
    process.env.CLINIQ_TRUSTED_ORIGINS = '*';
    assert.equal((await csrfProbe(csrfHeaders)).status, 403);
    process.env.CLINIQ_TRUSTED_ORIGINS = noCsrfTrustedOrigin;
    const forgedBearer = {
      ...logins['investigator@example.test'].headers,
      authorization: 'Bearer arbitrary-value',
      origin: 'https://trusted.example.test',
    };
    assert.equal((await csrfProbe(forgedBearer)).status, 403);
    const validCsrf = await csrfProbe(csrfHeaders);
    assert.equal(validCsrf.status, 201);
    const refererOnly = { ...csrfHeaders, referer: 'https://trusted.example.test/app' };
    delete refererOnly.origin;
    assert.equal((await csrfProbe(refererOnly)).status, 201);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const missingCsrf = await handleApiRequest('/api/csrf-method-probe', method, {}, {
        ...logins['investigator@example.test'].headers,
        origin: 'https://trusted.example.test',
      });
      assert.equal(missingCsrf.status, 403, `${method} must enforce CSRF`);
    }

    const beforeReassignment = db.prepare(`
      SELECT study_id FROM authorized_participants WHERE participant_id = 'AUTH-PARTICIPANT-A'
    `).get();
    const dependentRecordCounts = {
      visits: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_visits WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      labs: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_labs WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      adverseEvents: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_adverse_events WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      edcSubmissions: db.prepare(`
        SELECT COUNT(*) AS count FROM edc_submissions WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
    };
    const rejectedParticipantTransfer = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'AUTH-PARTICIPANT-A',
      studyId: 'STUDY-BETA',
      status: 'Transferred',
    }, adminHeaders);
    assert.equal(rejectedParticipantTransfer.status, 409);
    const preservedParticipantUpdate = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'AUTH-PARTICIPANT-A',
      status: 'Updated without studyId',
    }, adminHeaders);
    assert.equal(preservedParticipantUpdate.status, 200);
    assert.equal(preservedParticipantUpdate.data.study_id, beforeReassignment.study_id);
    assert.deepEqual({
      visits: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_visits WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      labs: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_labs WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      adverseEvents: db.prepare(`
        SELECT COUNT(*) AS count FROM authorized_adverse_events WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
      edcSubmissions: db.prepare(`
        SELECT COUNT(*) AS count FROM edc_submissions WHERE participant_id = 'AUTH-PARTICIPANT-A'
      `).get().count,
    }, dependentRecordCounts);

    const scopedParticipants = await handleApiRequest(
      '/api/participants',
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.ok(scopedParticipants.data.participants.some((row) => row.participant_id === 'AUTH-PARTICIPANT-A'));
    assert.ok(!scopedParticipants.data.participants.some((row) => row.participant_id === 'AUTH-PARTICIPANT-B'));
    const crossStudyLab = await handleApiRequest('/api/participants/labs?participantId=AUTH-PARTICIPANT-B', 'GET', null, logins['investigator@example.test'].headers);
    const crossStudyVisit = await handleApiRequest('/api/participants/visits?participantId=AUTH-PARTICIPANT-B', 'GET', null, logins['investigator@example.test'].headers);
    const crossStudyLabWrite = await handleApiRequest('/api/participants/labs', 'POST', {
      participantId: 'AUTH-PARTICIPANT-B',
      testName: 'Unauthorized lab',
      value: 2,
      collectedAt: '2026-01-01',
    }, withCsrf(logins['investigator@example.test']));
    const crossStudyParticipantWrite = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'AUTH-PARTICIPANT-C',
      studyId: 'STUDY-BETA',
      status: 'Enrolled',
    }, withCsrf(logins['investigator@example.test']));
    const crossStudyVisitWrite = await handleApiRequest('/api/participants/visits', 'POST', {
      participantId: 'AUTH-PARTICIPANT-B',
      studyId: 'STUDY-BETA',
      visitName: 'Unauthorized',
      status: 'Scheduled',
    }, withCsrf(logins['investigator@example.test']));
    const crossStudySafetyWrite = await handleApiRequest('/api/safety/adverse-events', 'POST', {
      participantId: 'AUTH-PARTICIPANT-B',
      studyId: 'STUDY-BETA',
      term: 'Unauthorized',
      severity: 'Mild',
      reportedDate: '2026-01-01',
    }, withCsrf(logins['investigator@example.test']));
    assert.equal(crossStudyLab.status, 404);
    assert.equal(crossStudyVisit.status, 404);
    assert.equal(crossStudyLabWrite.status, 404);
    assert.equal(crossStudyParticipantWrite.status, 404);
    assert.equal(crossStudyVisitWrite.status, 404);
    assert.equal(crossStudySafetyWrite.status, 404);
    const crossStudyFhir = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: 'UNVERIFIED-AUTHORIZATION',
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'test-source',
      resource: {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Patient', id: 'AUTH-FHIR-PATIENT' } },
          {
            resource: {
              resourceType: 'ResearchSubject',
              status: 'on-study',
              study: { reference: 'ResearchStudy/STUDY-BETA' },
              individual: { reference: 'Patient/AUTH-FHIR-PATIENT' },
            },
          },
        ],
      },
    }, withCsrf(logins['investigator@example.test']));
    assert.equal(crossStudyFhir.status, 403);
    const mismatchedFhir = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: 'UNVERIFIED-AUTHORIZATION',
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'test-source',
      resource: {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Patient', id: 'AUTH-PARTICIPANT-B' } },
          {
            resource: {
              resourceType: 'ResearchSubject',
              status: 'on-study',
              study: { reference: 'ResearchStudy/STUDY-ALPHA' },
              individual: { reference: 'Patient/AUTH-PARTICIPANT-B' },
            },
          },
          {
            resource: {
              resourceType: 'Observation',
              status: 'final',
              code: { text: 'Mismatched study observation' },
              subject: { reference: 'Patient/AUTH-PARTICIPANT-B' },
              effectiveDateTime: '2026-01-01T00:00:00Z',
              valueQuantity: { value: 7, unit: 'x' },
            },
          },
        ],
      },
    }, withCsrf(logins['investigator@example.test']));
    assert.equal(mismatchedFhir.status, 403);

    const scopedVisits = await handleApiRequest('/api/participants/visits?studyId=STUDY-ALPHA', 'GET', null, logins['investigator@example.test'].headers);
    const hiddenStudyVisits = await handleApiRequest('/api/participants/visits?studyId=STUDY-BETA', 'GET', null, logins['investigator@example.test'].headers);
    const scopedEvents = await handleApiRequest('/api/safety/adverse-events', 'GET', null, logins['investigator@example.test'].headers);
    const scopedLabs = await handleApiRequest('/api/participants/labs', 'GET', null, logins['investigator@example.test'].headers);
    const scopedForms = await handleApiRequest('/api/edc/forms', 'GET', null, logins['investigator@example.test'].headers);
    const scopedSubmissions = await handleApiRequest('/api/edc/submissions', 'GET', null, logins['investigator@example.test'].headers);
    const crossStudySubmission = await handleApiRequest('/api/edc/submissions', 'POST', {
      formId: 'FORM-AUTH-PARTICIPANT-A',
      participantId: 'AUTH-PARTICIPANT-B',
      responses: { value: 'unauthorized' },
    }, withCsrf(logins['investigator@example.test']));
    assert.ok(scopedVisits.data.visits.some((row) => row.visit_id === 'VISIT-AUTH-PARTICIPANT-A'));
    assert.equal(hiddenStudyVisits.status, 404);
    assert.ok(scopedEvents.data.adverseEvents.some((row) => row.ae_id === 'AE-AUTH-PARTICIPANT-A'));
    assert.ok(!scopedEvents.data.adverseEvents.some((row) => row.ae_id === 'AE-AUTH-PARTICIPANT-B'));
    assert.ok(scopedLabs.data.labs.some((row) => row.lab_id === 'LAB-AUTH-PARTICIPANT-A'));
    assert.ok(!scopedLabs.data.labs.some((row) => row.lab_id === 'LAB-AUTH-PARTICIPANT-B'));
    assert.ok(scopedForms.data.forms.some((row) => row.form_id === 'FORM-AUTH-PARTICIPANT-A'));
    assert.ok(!scopedForms.data.forms.some((row) => row.form_id === 'FORM-AUTH-PARTICIPANT-B'));
    assert.ok(scopedSubmissions.data.submissions.some((row) => row.submission_id === 'SUB-AUTH-PARTICIPANT-A'));
    assert.ok(!scopedSubmissions.data.submissions.some((row) => row.submission_id === 'SUB-AUTH-PARTICIPANT-B'));
    assert.equal(crossStudySubmission.status, 404);

    const newConsentParticipant = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'AUTH-CONSENT-NEW',
      studyId: 'STUDY-ALPHA',
      status: 'Enrolled',
    }, adminHeaders);
    assert.equal(newConsentParticipant.status, 200);

    const adminConsentRead = await handleApiRequest(
      '/api/consent/types?studyId=STUDY-ALPHA',
      'GET',
      null,
      adminHeaders,
    );
    assert.equal(adminConsentRead.status, 403);
    const adminConsentCreate = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      adminHeaders,
    );
    assert.equal(adminConsentCreate.status, 404);
    const viewerConsentRead = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'GET',
      null,
      logins['viewer@example.test'].headers,
    );
    assert.equal(viewerConsentRead.status, 200);
    assert.equal(viewerConsentRead.data.total, 0);
    const viewerConsentCreate = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      withCsrf(logins['viewer@example.test']),
    );
    assert.equal(viewerConsentCreate.status, 403);

    const unauthorizedConsentCreate = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      withCsrf(logins['researcher@example.test']),
    );
    assert.equal(unauthorizedConsentCreate.status, 404);
    const crossStudyConsentRead = await handleApiRequest(
      '/api/participants/AUTH-PARTICIPANT-B/consents',
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    const crossStudyConsentCreate = await handleApiRequest(
      '/api/participants/AUTH-PARTICIPANT-B/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-BETA',
      },
      investigatorWriteHeaders,
    );
    assert.equal(crossStudyConsentRead.status, 404);
    assert.equal(crossStudyConsentCreate.status, 404);

    const mismatchedConsentStudy = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        studyId: 'STUDY-BETA',
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      investigatorWriteHeaders,
    );
    const unknownConsentVersion = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'UNKNOWN-CONSENT-VERSION',
      },
      investigatorWriteHeaders,
    );
    const fabricatedConsentStatus = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
        status: 'CONSENTED',
      },
      investigatorWriteHeaders,
    );
    assert.equal(mismatchedConsentStudy.status, 404);
    assert.equal(unknownConsentVersion.status, 409);
    assert.equal(fabricatedConsentStatus.status, 400);

    const pendingConsent = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      investigatorWriteHeaders,
    );
    assert.equal(pendingConsent.status, 201);
    assert.equal(pendingConsent.data.status, 'PENDING');
    const consentId = pendingConsent.data.consent.consent_id;
    const missingConsentEvidence = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/record`,
      'POST',
      { evidenceReference: 'test-source-reference' },
      investigatorWriteHeaders,
    );
    assert.equal(missingConsentEvidence.status, 400);
    const explicitConsent = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/record`,
      'POST',
      {
        explicitConsentAttested: true,
        evidenceReference: 'test-source-reference',
      },
      investigatorWriteHeaders,
    );
    const duplicateConsentEvent = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/record`,
      'POST',
      {
        explicitConsentAttested: true,
        evidenceReference: 'test-source-reference',
      },
      investigatorWriteHeaders,
    );
    assert.equal(explicitConsent.status, 200);
    assert.equal(explicitConsent.data.status, 'CONSENTED');
    const metadataCorrection = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/metadata`,
      'PATCH',
      {
        metadata: { sourceReference: 'corrected-test-reference' },
        reason: 'Correct source-reference metadata.',
      },
      investigatorWriteHeaders,
    );
    assert.equal(metadataCorrection.status, 200);
    assert.equal(duplicateConsentEvent.status, 409);
    const consentHistory = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/history`,
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.equal(consentHistory.status, 200);
    assert.deepEqual(consentHistory.data.events.map((event) => event.to_status), [
      'PENDING',
      'CONSENTED',
      'CONSENTED',
    ]);

    const missingWithdrawalAttestation = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/withdraw`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(missingWithdrawalAttestation.status, 400);
    const withdrawal = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/withdraw`,
      'POST',
      { explicitWithdrawalAttested: true, reason: 'Participant request' },
      investigatorWriteHeaders,
    );
    assert.equal(withdrawal.status, 200);
    assert.equal(withdrawal.data.status, 'WITHDRAWN');
    const withdrawnLab = await handleApiRequest('/api/participants/labs', 'POST', {
      participantId: 'AUTH-CONSENT-NEW',
      testName: 'Post-withdrawal research lab',
      value: 1,
      collectedAt: '2026-01-02',
    }, investigatorWriteHeaders);
    assert.equal(withdrawnLab.status, 403);
    const withdrawnVisit = await handleApiRequest('/api/participants/visits', 'POST', {
      participantId: 'AUTH-CONSENT-NEW',
      studyId: 'STUDY-ALPHA',
      visitName: 'Post-withdrawal visit',
      status: 'Scheduled',
    }, investigatorWriteHeaders);
    assert.equal(withdrawnVisit.status, 403);
    const withdrawnSubmission = await handleApiRequest('/api/edc/submissions', 'POST', {
      formId: 'FORM-AUTH-PARTICIPANT-A',
      participantId: 'AUTH-CONSENT-NEW',
      responses: { value: 'post-withdrawal' },
    }, investigatorWriteHeaders);
    assert.equal(withdrawnSubmission.status, 403);
    const postWithdrawalSafety = await handleApiRequest('/api/safety/adverse-events', 'POST', {
      participantId: 'AUTH-CONSENT-NEW',
      studyId: 'STUDY-ALPHA',
      term: 'Safety follow-up',
      severity: 'Mild',
      reportedDate: '2026-01-02',
    }, investigatorWriteHeaders);
    assert.equal(postWithdrawalSafety.status, 201);
    const preservedWithdrawalHistory = await handleApiRequest(
      `/api/consents/${encodeURIComponent(consentId)}/history`,
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.deepEqual(
      preservedWithdrawalHistory.data.events.map((event) => event.to_status),
      ['PENDING', 'CONSENTED', 'CONSENTED', 'WITHDRAWN'],
    );

    const secondPendingAfterWithdrawal = await handleApiRequest(
      '/api/participants/AUTH-CONSENT-NEW/consents',
      'POST',
      {
        consentType: 'GENERAL_RESEARCH',
        documentVersionId: 'TEST-CONSENT-VERSION-STUDY-ALPHA',
      },
      investigatorWriteHeaders,
    );
    assert.equal(secondPendingAfterWithdrawal.status, 201);
    assert.equal(secondPendingAfterWithdrawal.data.consent.previous_consent_id, consentId);

    const consentV2Document = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'AUTH-CONSENT-DOC-V2',
      studyId: 'STUDY-ALPHA',
      documentType: 'Consent',
      title: 'Protocol-confirmed consent version 2',
      contentHash: '2'.repeat(64),
    }, adminHeaders);
    assert.equal(consentV2Document.status, 201);
    const consentV2Registration = await handleApiRequest('/api/consent/versions', 'POST', {
      studyId: 'STUDY-ALPHA',
      consentType: 'GENERAL_RESEARCH',
      documentId: 'AUTH-CONSENT-DOC-V2',
      documentVersion: 1,
    }, investigatorWriteHeaders);
    assert.equal(consentV2Registration.status, 201);
    const consentV2Id = consentV2Registration.data.documentVersionId;
    const pendingUnapprovedVersion = await handleApiRequest(
      '/api/participants/AUTH-PARTICIPANT-A/consents',
      'POST',
      { consentType: 'GENERAL_RESEARCH', documentVersionId: consentV2Id },
      investigatorWriteHeaders,
    );
    assert.equal(pendingUnapprovedVersion.status, 409);
    const selfApprovedVersion = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/approve`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(selfApprovedVersion.status, 403);
    const approvedConsentV2 = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/approve`,
      'POST',
      {},
      dataManagerWriteHeaders,
    );
    assert.equal(approvedConsentV2.status, 200);
    const activationWithoutDetermination = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/activate`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(activationWithoutDetermination.status, 409);
    const v2Determination = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/determine`,
      'POST',
      { requiresReconsent: true, reason: 'Protocol review requires reconsent.' },
      investigatorWriteHeaders,
    );
    assert.equal(v2Determination.status, 201);
    const activateV2 = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/activate`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(activateV2.status, 200);
    const consentVersionHistory = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV2Id)}/history`,
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.equal(consentVersionHistory.status, 200);
    assert.ok(consentVersionHistory.data.events.some((event) => event.event_type === 'VERSION_APPROVED'));
    assert.ok(consentVersionHistory.data.determinations.some((item) => item.requires_reconsent === 1));
    const participantAConsentList = await handleApiRequest(
      '/api/participants/AUTH-PARTICIPANT-A/consents',
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.equal(
      participantAConsentList.data.consents.find((consent) => consent.consent_id === 'TEST-CONSENT-AUTH-PARTICIPANT-A').status,
      'RECONSENT_REQUIRED',
    );
    const reconsentPending = await handleApiRequest(
      '/api/participants/AUTH-PARTICIPANT-A/consents',
      'POST',
      { consentType: 'GENERAL_RESEARCH', documentVersionId: consentV2Id },
      investigatorWriteHeaders,
    );
    assert.equal(reconsentPending.status, 201);
    assert.equal(reconsentPending.data.consent.previous_consent_id, 'TEST-CONSENT-AUTH-PARTICIPANT-A');
    const reconsentRecorded = await handleApiRequest(
      `/api/consents/${encodeURIComponent(reconsentPending.data.consent.consent_id)}/record`,
      'POST',
      { explicitConsentAttested: true, evidenceReference: 'test-reconsent-source' },
      investigatorWriteHeaders,
    );
    assert.equal(reconsentRecorded.status, 200);

    const consentV3Document = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'AUTH-CONSENT-DOC-V3',
      studyId: 'STUDY-ALPHA',
      documentType: 'Consent',
      title: 'Protocol-confirmed consent version 3',
      contentHash: '3'.repeat(64),
    }, adminHeaders);
    assert.equal(consentV3Document.status, 201);
    const consentV3Registration = await handleApiRequest('/api/consent/versions', 'POST', {
      studyId: 'STUDY-ALPHA',
      consentType: 'GENERAL_RESEARCH',
      documentId: 'AUTH-CONSENT-DOC-V3',
      documentVersion: 1,
    }, investigatorWriteHeaders);
    assert.equal(consentV3Registration.status, 201);
    const consentV3Id = consentV3Registration.data.documentVersionId;
    const approvedConsentV3 = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV3Id)}/approve`,
      'POST',
      {},
      dataManagerWriteHeaders,
    );
    assert.equal(approvedConsentV3.status, 200);
    const v3Determination = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV3Id)}/determine`,
      'POST',
      { requiresReconsent: false, reason: 'Protocol review did not require reconsent.' },
      investigatorWriteHeaders,
    );
    assert.equal(v3Determination.status, 201);
    const activateV3 = await handleApiRequest(
      `/api/consent/versions/${encodeURIComponent(consentV3Id)}/activate`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(activateV3.status, 200);
    const applicableConsentLab = await handleApiRequest('/api/participants/labs', 'POST', {
      participantId: 'AUTH-PARTICIPANT-A',
      testName: 'Consent-applicable lab',
      value: 2,
      collectedAt: '2026-01-03',
    }, investigatorWriteHeaders);
    assert.equal(applicableConsentLab.status, 201);
    const consentAuditEvents = db.prepare(`
      SELECT action FROM audit_trail
      WHERE entity_id IN (?, ?, ?) AND action IN (
        'CREATE_PARTICIPANT_CONSENT',
        'RECORD_EXPLICIT_CONSENT',
        'CORRECT_CONSENT_METADATA',
        'WITHDRAW_PARTICIPANT_CONSENT',
        'APPROVE_CONSENT_VERSION',
        'DETERMINE_RECONSENT_REQUIREMENT',
        'ACTIVATE_CONSENT_VERSION'
      )
    `).all(consentId, consentV2Id, consentV3Id);
    assert.ok(consentAuditEvents.some((event) => event.action === 'CREATE_PARTICIPANT_CONSENT'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'RECORD_EXPLICIT_CONSENT'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'CORRECT_CONSENT_METADATA'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'WITHDRAW_PARTICIPANT_CONSENT'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'APPROVE_CONSENT_VERSION'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'DETERMINE_RECONSENT_REQUIREMENT'));
    assert.ok(consentAuditEvents.some((event) => event.action === 'ACTIVATE_CONSENT_VERSION'));

    const invalidFhirAuthorization = await handleApiRequest('/api/fhir/authorizations', 'POST', {
      studyId: 'STUDY-ALPHA',
      sourceSystem: 'Test FHIR Gateway',
      sourceIdentity: 'AUTH-INVESTIGATOR',
      purpose: 'RESEARCH',
      issuingAuthority: 'Test authority',
      supportingReference: 'Test protocol authorization',
      resourceTypes: ['Patient', 'ResearchSubject', 'Observation'],
      operations: ['PERSIST_RESOURCE', 'MAP_PARTICIPANT', 'MAP_OBSERVATION_TO_LAB'],
      dataClassification: 'SAFETY_REPORTING',
      legalBasisReference: 'Test legal-basis record',
      effectiveFrom: new Date().toISOString(),
    }, investigatorWriteHeaders);
    assert.equal(invalidFhirAuthorization.status, 400);
    const fhirAuthorizationResponse = await handleApiRequest('/api/fhir/authorizations', 'POST', {
      studyId: 'STUDY-ALPHA',
      sourceSystem: 'Test FHIR Gateway',
      sourceIdentity: 'AUTH-INVESTIGATOR',
      purpose: 'RESEARCH',
      issuingAuthority: 'Test authority',
      supportingReference: 'Test protocol authorization',
      resourceTypes: ['Patient', 'ResearchSubject', 'Observation'],
      operations: ['PERSIST_RESOURCE', 'MAP_PARTICIPANT', 'MAP_OBSERVATION_TO_LAB'],
      dataClassification: 'RESEARCH',
      legalBasisReference: 'Test legal-basis record',
      effectiveFrom: new Date(Date.now() - 60000).toISOString(),
    }, investigatorWriteHeaders);
    assert.equal(fhirAuthorizationResponse.status, 201);
    const fhirAuthorizationId = fhirAuthorizationResponse.data.authorizationId;
    const selfVerifiedFhirAuthorization = await handleApiRequest(
      `/api/fhir/authorizations/${encodeURIComponent(fhirAuthorizationId)}/verify`,
      'POST',
      {},
      investigatorWriteHeaders,
    );
    assert.equal(selfVerifiedFhirAuthorization.status, 409);
    const verifiedFhirAuthorization = await handleApiRequest(
      `/api/fhir/authorizations/${encodeURIComponent(fhirAuthorizationId)}/verify`,
      'POST',
      {},
      dataManagerWriteHeaders,
    );
    assert.equal(verifiedFhirAuthorization.status, 200);
    const verifiedFhirHistory = await handleApiRequest(
      `/api/fhir/authorizations/${encodeURIComponent(fhirAuthorizationId)}/history`,
      'GET',
      null,
      logins['investigator@example.test'].headers,
    );
    assert.equal(verifiedFhirHistory.status, 200);
    assert.deepEqual(verifiedFhirHistory.data.events.map((event) => event.status), [
      'PENDING_VERIFICATION',
      'VERIFIED',
    ]);
    const unverifiedFhirImport = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: 'UNKNOWN-FHIR-AUTHORIZATION',
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'Test FHIR Gateway',
      resource: {
        resourceType: 'Patient',
        id: 'UNAUTHORIZED-FHIR-PATIENT',
      },
    }, investigatorWriteHeaders);
    assert.equal(unverifiedFhirImport.status, 403);
    const crossStudyFhirImport = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: fhirAuthorizationId,
      studyId: 'STUDY-BETA',
      purpose: 'RESEARCH',
      sourceSystem: 'Test FHIR Gateway',
      resource: {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [{
          resource: {
            resourceType: 'Patient',
            id: 'CROSS-STUDY-FHIR-PATIENT',
          },
        }],
      },
    }, investigatorWriteHeaders);
    assert.equal(crossStudyFhirImport.status, 403);
    db.exec('SAVEPOINT reject_fhir_participant_transfer');
    try {
      assert.throws(() => importFhirResourceOrBundle({
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Patient', id: 'AUTH-PARTICIPANT-B' } },
          {
            resource: {
              resourceType: 'ResearchSubject',
              status: 'on-study',
              study: { reference: 'ResearchStudy/STUDY-ALPHA' },
              individual: { reference: 'Patient/AUTH-PARTICIPANT-B' },
            },
          },
        ],
      }, 'Test FHIR Gateway', {
        authorizationId: fhirAuthorizationId,
        studyId: 'STUDY-ALPHA',
        purpose: 'RESEARCH',
        dataClassification: 'RESEARCH',
        sourceIdentity: 'AUTH-INVESTIGATOR',
        actorId: 'AUTH-INVESTIGATOR',
        operations: ['PERSIST_RESOURCE', 'MAP_PARTICIPANT'],
      }), FhirImportValidationError);
      assert.equal(db.prepare(`
        SELECT study_id FROM authorized_participants
        WHERE participant_id = 'AUTH-PARTICIPANT-B'
      `).get().study_id, 'STUDY-BETA');
    } finally {
      db.exec('ROLLBACK TO reject_fhir_participant_transfer');
      db.exec('RELEASE reject_fhir_participant_transfer');
    }
    const authorizedFhirImport = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: fhirAuthorizationId,
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'Test FHIR Gateway',
      resource: {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Patient', id: 'AUTH-FHIR-PARTICIPANT' } },
          {
            resource: {
              resourceType: 'ResearchSubject',
              status: 'on-study',
              study: { reference: 'ResearchStudy/STUDY-ALPHA' },
              individual: { reference: 'Patient/AUTH-FHIR-PARTICIPANT' },
            },
          },
        ],
      },
    }, investigatorWriteHeaders);
    assert.equal(authorizedFhirImport.status, 200);
    assert.equal(authorizedFhirImport.data.mappedParticipants, 1);
    assert.equal(db.prepare(`
      SELECT study_id FROM authorized_participants
      WHERE participant_id = 'AUTH-FHIR-PARTICIPANT'
    `).get().study_id, 'STUDY-ALPHA');
    const authorizedObservationImport = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: fhirAuthorizationId,
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'Test FHIR Gateway',
      resource: {
        resourceType: 'Observation',
        id: 'AUTH-FHIR-OBSERVATION',
        status: 'final',
        code: { text: 'Authorized research observation' },
        subject: { reference: 'Patient/AUTH-PARTICIPANT-A' },
        effectiveDateTime: '2026-01-03T00:00:00Z',
        valueQuantity: { value: 3, unit: 'x' },
      },
    }, investigatorWriteHeaders);
    assert.equal(authorizedObservationImport.status, 200);
    assert.equal(authorizedObservationImport.data.mappedObservations, 1);
    const withdrawnParticipantFhirImport = await handleApiRequest('/api/participants/import-fhir', 'POST', {
      authorizationId: fhirAuthorizationId,
      studyId: 'STUDY-ALPHA',
      purpose: 'RESEARCH',
      sourceSystem: 'Test FHIR Gateway',
      resource: {
        resourceType: 'Observation',
        id: 'WITHDRAWN-FHIR-OBSERVATION',
        status: 'final',
        code: { text: 'Withdrawn participant observation' },
        subject: { reference: 'Patient/AUTH-CONSENT-NEW' },
        effectiveDateTime: '2026-01-03T00:00:00Z',
        valueQuantity: { value: 4, unit: 'x' },
      },
    }, investigatorWriteHeaders);
    assert.equal(withdrawnParticipantFhirImport.status, 403);
    assert.equal(db.prepare(`
      SELECT 1 FROM fhir_resources WHERE resource_id = 'WITHDRAWN-FHIR-OBSERVATION'
    `).get(), undefined);
    const fhirAuditEvent = db.prepare(`
      SELECT action FROM audit_trail
      WHERE action = 'IMPORT_FHIR_BUNDLE' AND details_json LIKE ?
    `).get(`%${fhirAuthorizationId}%`);
    assert.ok(fhirAuditEvent);

    const secondSessionLogin = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'investigator@example.test',
      password: initialPassword,
    }, { 'x-client-ip': '192.0.2.39' });
    assert.equal(secondSessionLogin.status, 200);
    assert.notEqual(secondSessionLogin.data.csrfToken, logins['investigator@example.test'].csrfToken);
    const secondSessionCookie = secondSessionLogin.headers['Set-Cookie'].match(/^cliniq_session=([^;]+)/)[1];
    const oldSessionToken = await handleApiRequest('/api/csrf-session-probe', 'POST', {}, {
      cookie: `cliniq_session=${secondSessionCookie}`,
      'x-csrf-token': logins['investigator@example.test'].csrfToken,
      origin: 'https://trusted.example.test',
    });
    const newSessionToken = await handleApiRequest('/api/csrf-session-probe', 'POST', {}, {
      cookie: `cliniq_session=${secondSessionCookie}`,
      'x-csrf-token': secondSessionLogin.data.csrfToken,
      origin: 'https://trusted.example.test',
    });
    assert.equal(oldSessionToken.status, 403);
    assert.equal(newSessionToken.status, 404);

    const researcherSessionHash = crypto.createHash('sha256')
      .update(logins['researcher@example.test'].sessionId)
      .digest('hex');
    db.prepare('UPDATE auth_sessions SET expires_at = ? WHERE session_hash = ?')
      .run('2000-01-01T00:00:00.000Z', researcherSessionHash);
    const expired = await handleApiRequest('/api/me', 'GET', null, logins['researcher@example.test'].headers);
    assert.equal(expired.status, 401);

    const expiredCsrf = await handleApiRequest('/api/auth/csrf', 'GET', null, logins['researcher@example.test'].headers);
    assert.equal(expiredCsrf.status, 401);
    const expiredMutation = await handleApiRequest('/api/participants/labs', 'POST', {}, {
      ...logins['researcher@example.test'].headers,
      'x-csrf-token': logins['researcher@example.test'].csrfToken,
      origin: 'https://trusted.example.test',
    });
    assert.equal(expiredMutation.status, 401);

    const logout = await handleApiRequest(
      '/api/auth/logout',
      'POST',
      null,
      withCsrf(logins['investigator@example.test']),
    );
    assert.equal(logout.status, 200);
    assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
    const revoked = await handleApiRequest('/api/me', 'GET', null, logins['investigator@example.test'].headers);
    assert.equal(revoked.status, 401);

    const changeLogin = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'datamanager@example.test',
      password: initialPassword,
    }, { 'x-client-ip': '192.0.2.40' });
    const changeCookie = changeLogin.headers['Set-Cookie'].match(/^cliniq_session=([^;]+)/)[1];
    const changeHeaders = withCsrf({
      headers: { cookie: `cliniq_session=${changeCookie}` },
      csrfToken: changeLogin.data.csrfToken,
    });
    const wrongCurrentPassword = await handleApiRequest('/api/auth/password/change', 'POST', {
      currentPassword: 'Incorrect Current Password',
      newPassword: 'Changed Password 2026!',
    }, changeHeaders);
    assert.equal(wrongCurrentPassword.status, 400);
    const changed = await handleApiRequest('/api/auth/password/change', 'POST', {
      currentPassword: initialPassword,
      newPassword: 'Changed Password 2026!',
    }, changeHeaders);
    assert.equal(changed.status, 200);
    assert.match(changed.headers['Set-Cookie'], /Max-Age=0/);
    const rejectedOldPassword = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'datamanager@example.test',
      password: initialPassword,
    }, { 'x-client-ip': '192.0.2.41' });
    assert.equal(rejectedOldPassword.status, 401);

    const resetRequest = await handleApiRequest('/api/auth/password-reset/request', 'POST', {
      email: 'datamanager@example.test',
    });
    assert.equal(resetRequest.status, 202);
    assert.equal(JSON.stringify(resetRequest).includes(resetToken), false);
    assert.ok(resetToken);
    const unknownResetRequest = await handleApiRequest('/api/auth/password-reset/request', 'POST', {
      email: 'unknown-reset@example.test',
    });
    assert.equal(unknownResetRequest.status, resetRequest.status);
    assert.deepEqual(unknownResetRequest.data, resetRequest.data);
    const resetComplete = await handleApiRequest('/api/auth/password-reset/complete', 'POST', {
      token: resetToken,
      password: 'Reset Password 2026!',
    });
    assert.equal(resetComplete.status, 200);
    const reusedResetToken = await handleApiRequest('/api/auth/password-reset/complete', 'POST', {
      token: resetToken,
      password: 'Another Reset 2026!',
    });
    assert.equal(reusedResetToken.status, 400);
    await handleApiRequest('/api/auth/password-reset/request', 'POST', {
      email: 'datamanager@example.test',
    });
    const expiredTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    db.prepare('UPDATE password_reset_tokens SET expires_at = ? WHERE token_hash = ?')
      .run('2000-01-01T00:00:00.000Z', expiredTokenHash);
    const expiredReset = await handleApiRequest('/api/auth/password-reset/complete', 'POST', {
      token: resetToken,
      password: 'Expired Token Password 2026!',
    });
    assert.equal(expiredReset.status, 400);
    const resetLogin = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'datamanager@example.test',
      password: 'Reset Password 2026!',
    }, { 'x-client-ip': '192.0.2.42' });
    assert.equal(resetLogin.status, 200);

    let rateResponse;
    for (let attempt = 0; attempt < 5; attempt++) {
      rateResponse = await handleApiRequest('/api/auth/login', 'POST', {
        email: 'rate-limit@example.test',
        password: 'Wrong Password 2026!',
      }, { 'x-client-ip': '192.0.2.99' });
    }
    assert.equal(rateResponse.status, 429);

    const revokeInvestigatorPermissions = await handleApiRequest(
      '/api/users/AUTH-INVESTIGATOR/study-permissions',
      'PUT',
      { studyId: 'STUDY-ALPHA', permissions: [] },
      approverHeaders,
    );
    assert.equal(revokeInvestigatorPermissions.status, 202);
    assert.ok(revokeInvestigatorPermissions.data.permissions.every(
      (permission) => permission.action === 'REVOKE',
    ));
    const revokeInvestigatorApproval = await handleApiRequest(
      `/api/study-permission-requests/${encodeURIComponent(revokeInvestigatorPermissions.data.requestId)}/approve`,
      'POST',
      {},
      requesterHeaders,
    );
    assert.equal(revokeInvestigatorApproval.status, 200);
    assert.equal(db.prepare(`
      SELECT COUNT(*) AS count FROM user_study_scoped_permissions
      WHERE user_id = 'AUTH-INVESTIGATOR' AND study_id = 'STUDY-ALPHA'
    `).get().count, 0);
    const revocationAudit = db.prepare(`
      SELECT details_json FROM audit_trail
      WHERE action = 'APPROVE_STUDY_SCOPED_PERMISSION_REQUEST'
        AND entity_id = ?
    `).get(revokeInvestigatorPermissions.data.requestId);
    assert.ok(JSON.parse(revocationAudit.details_json).permissions.every(
      (permission) => permission.action === 'REVOKE',
    ));
  } finally {
    process.removeListener('cliniq:password-reset', resetListener);
    db.exec('ROLLBACK TO auth_test');
    db.exec('RELEASE auth_test');
    if (previousAdminToken === undefined) delete process.env.CLINIQ_ADMIN_TOKEN;
    else process.env.CLINIQ_ADMIN_TOKEN = previousAdminToken;
    if (previousTrustedOrigins === undefined) delete process.env.CLINIQ_TRUSTED_ORIGINS;
    else process.env.CLINIQ_TRUSTED_ORIGINS = previousTrustedOrigins;
  }
});

test('clinical CRUD completeness, pagination compatibility, amendment history, and regulatory status workflows', async () => {
  const previousAdminToken = process.env.CLINIQ_ADMIN_TOKEN;
  process.env.CLINIQ_ADMIN_TOKEN = 'crud-admin-token';
  const adminHeaders = { authorization: 'Bearer crud-admin-token' };

  db.exec('SAVEPOINT crud_completeness_test');
  try {
    const userId = 'CRUD-USER-1';
    const userCreate = await handleApiRequest('/api/users', 'POST', {
      userId,
      email: 'crud-investigator@example.test',
      displayName: 'CRUD Investigator',
      password: 'CrudPassword2026!',
      roleIds: ['ROLE-INVESTIGATOR'],
    }, adminHeaders);
    assert.equal(userCreate.status, 201);
    const studyGrant = await handleApiRequest(`/api/users/${userId}/studies`, 'PUT', {
      studyIds: ['STUDY-CRUD'],
    }, adminHeaders);
    assert.equal(studyGrant.status, 200);

    const login = await handleApiRequest('/api/auth/login', 'POST', {
      email: 'crud-investigator@example.test',
      password: 'CrudPassword2026!',
    }, { 'x-client-ip': '192.0.2.88' });
    assert.equal(login.status, 200);
    const sessionId = login.headers['Set-Cookie'].match(/^cliniq_session=([^;]+)/)[1];
    const clinicalReadHeaders = { cookie: `cliniq_session=${sessionId}` };
    const clinicalHeaders = {
      ...clinicalReadHeaders,
      'x-csrf-token': login.data.csrfToken,
      origin: 'http://localhost:5173',
    };

    const participantCreate = await handleApiRequest('/api/participants', 'POST', {
      participantId: 'CRUD-PART-1',
      studyId: 'STUDY-CRUD',
      cohort: 'Arm A',
      age: 42,
      status: 'Enrolled',
    }, clinicalHeaders);
    assert.equal(participantCreate.status, 200);
    seedActiveConsentFixture('CRUD-PART-1', 'STUDY-CRUD', userId);

    // Participant GET/PATCH & study-transfer protection
    const participantGet = await handleApiRequest('/api/participants/CRUD-PART-1', 'GET', null, clinicalHeaders);
    assert.equal(participantGet.status, 200);
    assert.equal(participantGet.data.participant_id, 'CRUD-PART-1');

    const participantTransferDenied = await handleApiRequest('/api/participants/CRUD-PART-1', 'PATCH', {
      studyId: 'STUDY-OTHER',
      status: 'Active',
    }, clinicalHeaders);
    assert.equal(participantTransferDenied.status, 409);

    const participantPatched = await handleApiRequest('/api/participants/CRUD-PART-1', 'PATCH', {
      cohort: 'Arm B',
      age: 43,
      status: 'Active',
    }, clinicalHeaders);
    assert.equal(participantPatched.status, 200);
    assert.equal(participantPatched.data.cohort, 'Arm B');
    assert.equal(participantPatched.data.age, 43);

    // Research site GET/PATCH
    const siteCreate = await handleApiRequest('/api/sites', 'POST', {
      siteId: 'CRUD-SITE-1',
      studyId: 'STUDY-CRUD',
      name: 'CRUD Medical Center',
      status: 'active',
    }, clinicalHeaders);
    assert.equal(siteCreate.status, 201);
    const siteGet = await handleApiRequest('/api/sites/CRUD-SITE-1', 'GET', null, clinicalHeaders);
    assert.equal(siteGet.status, 200);
    assert.equal(siteGet.data.site_id, 'CRUD-SITE-1');

    // Labs: POST + multi-field PATCH (including numeric 0) + unique amendment IDs + missing reason rejection
    const labCreate = await handleApiRequest('/api/participants/labs', 'POST', {
      labId: 'CRUD-LAB-1',
      participantId: 'CRUD-PART-1',
      testName: 'Hemoglobin',
      value: 13.4,
      unit: 'g/dL',
      flag: 'Normal',
      collectedAt: '2026-02-01T10:00:00Z',
    }, clinicalHeaders);
    assert.equal(labCreate.status, 201);

    const labMissingReason = await handleApiRequest('/api/participants/labs/CRUD-LAB-1', 'PATCH', {
      value: 0,
      flag: 'Low',
    }, clinicalHeaders);
    assert.equal(labMissingReason.status, 400);

    const labPatch = await handleApiRequest('/api/participants/labs/CRUD-LAB-1', 'PATCH', {
      value: 0,
      flag: 'Low',
      unit: 'mmol/L',
      reason: 'Corrected analyzer unit and baseline zero reading',
    }, clinicalHeaders);
    assert.equal(labPatch.status, 200);
    assert.equal(labPatch.data.value, 0);
    assert.equal(labPatch.data.flag, 'Low');
    assert.equal(labPatch.data.unit, 'mmol/L');
    assert.equal(labPatch.data.amendments.length, 3);
    assert.equal(new Set(labPatch.data.amendments.map((a) => a.amendment_id)).size, 3);

    // Visits: POST + multi-field PATCH + unique amendment IDs
    const visitCreate = await handleApiRequest('/api/participants/visits', 'POST', {
      visitId: 'CRUD-VISIT-1',
      participantId: 'CRUD-PART-1',
      studyId: 'STUDY-CRUD',
      visitName: 'Baseline',
      visitNumber: 1,
      status: 'Scheduled',
    }, clinicalHeaders);
    assert.equal(visitCreate.status, 201);

    const visitPatch = await handleApiRequest('/api/participants/visits/CRUD-VISIT-1', 'PATCH', {
      status: 'Completed',
      completedDate: '2026-02-02',
      notes: 'Completed on schedule',
      reason: 'Visit completion recorded',
    }, clinicalHeaders);
    assert.equal(visitPatch.status, 200);
    assert.equal(visitPatch.data.status, 'Completed');
    assert.equal(visitPatch.data.completed_date, '2026-02-02');
    assert.equal(visitPatch.data.amendments.length, 3);
    assert.equal(new Set(visitPatch.data.amendments.map((a) => a.amendment_id)).size, 3);

    // Adverse events: POST + multi-field PATCH (including isSerious + expectedness)
    const aeCreate = await handleApiRequest('/api/safety/adverse-events', 'POST', {
      aeId: 'CRUD-AE-1',
      participantId: 'CRUD-PART-1',
      studyId: 'STUDY-CRUD',
      term: 'Fatigue',
      severity: 'Mild',
      isSerious: false,
      expectedness: 'Expected',
      reportedDate: '2026-02-03',
    }, clinicalHeaders);
    assert.equal(aeCreate.status, 201);

    const aePatch = await handleApiRequest('/api/safety/adverse-events/CRUD-AE-1', 'PATCH', {
      severity: 'Moderate',
      isSerious: true,
      outcome: 'Recovering',
      reason: 'Clinical follow-up upgraded severity and seriousness',
    }, clinicalHeaders);
    assert.equal(aePatch.status, 200);
    assert.equal(aePatch.data.severity, 'Moderate');
    assert.equal(aePatch.data.is_serious, 1);
    assert.equal(aePatch.data.outcome, 'Recovering');
    assert.equal(aePatch.data.amendments.length, 3);
    assert.equal(new Set(aePatch.data.amendments.map((a) => a.amendment_id)).size, 3);

    // EDC Forms & Submissions: POST + GET detail + PATCH + Lock enforcement
    const formCreate = await handleApiRequest('/api/edc/forms', 'POST', {
      formId: 'CRUD-FORM-1',
      studyId: 'STUDY-CRUD',
      title: 'Vitals CRF',
      version: '1.0',
      schema: { fields: ['bp', 'hr'] },
    }, clinicalHeaders);
    assert.equal(formCreate.status, 201);

    const formPatch = await handleApiRequest('/api/edc/forms/CRUD-FORM-1', 'PATCH', {
      title: 'Vital Signs CRF',
      version: '1.1',
    }, clinicalHeaders);
    assert.equal(formPatch.status, 200);
    assert.equal(formPatch.data.title, 'Vital Signs CRF');
    assert.equal(formPatch.data.version, '1.1');

    const subCreate = await handleApiRequest('/api/edc/submissions', 'POST', {
      submissionId: 'CRUD-SUB-1',
      formId: 'CRUD-FORM-1',
      participantId: 'CRUD-PART-1',
      responses: { bp: '120/80', hr: 72 },
    }, clinicalHeaders);
    assert.equal(subCreate.status, 201);

    const subPatch = await handleApiRequest('/api/edc/submissions/CRUD-SUB-1', 'PATCH', {
      responses: { bp: '118/78', hr: 70 },
      status: 'Resolved',
      reason: 'Site verified blood pressure transcription',
    }, clinicalHeaders);
    assert.equal(subPatch.status, 200);
    assert.deepEqual(subPatch.data.responses, { bp: '118/78', hr: 70 });
    assert.equal(subPatch.data.status, 'Resolved');
    assert.equal(subPatch.data.amendments.length, 2);
    assert.equal(new Set(subPatch.data.amendments.map((a) => a.amendment_id)).size, 2);

    const subLock = await handleApiRequest('/api/edc/submissions/CRUD-SUB-1', 'PATCH', {
      status: 'Locked',
      reason: 'Database lock after SDV',
    }, clinicalHeaders);
    assert.equal(subLock.status, 200);
    assert.equal(subLock.data.status, 'Locked');

    const lockedPatchRejected = await handleApiRequest('/api/edc/submissions/CRUD-SUB-1', 'PATCH', {
      responses: { bp: '130/90', hr: 80 },
      reason: 'Should be blocked once locked',
    }, clinicalHeaders);
    assert.equal(lockedPatchRejected.status, 409);

    // Documents: metadata PATCH preserves historical versions
    const docCreate = await handleApiRequest('/api/documents', 'POST', {
      documentId: 'CRUD-DOC-1',
      studyId: 'STUDY-CRUD',
      documentType: 'Protocol',
      title: 'Protocol Draft',
      contentHash: 'e'.repeat(64),
    }, clinicalHeaders);
    assert.equal(docCreate.status, 201);
    const docV2 = await handleApiRequest('/api/documents/CRUD-DOC-1/versions', 'POST', {
      contentHash: 'f'.repeat(64),
      changeNote: 'Safety section update',
    }, clinicalHeaders);
    assert.equal(docV2.status, 201);

    const docPatch = await handleApiRequest('/api/documents/CRUD-DOC-1', 'PATCH', {
      title: 'Protocol Final',
      status: 'active',
    }, clinicalHeaders);
    assert.equal(docPatch.status, 200);
    assert.equal(docPatch.data.title, 'Protocol Final');
    assert.equal(docPatch.data.status, 'active');
    assert.equal(docPatch.data.current_version, 2);
    assert.equal(docPatch.data.versions.length, 2);
    assert.equal(docPatch.data.versions[0].content_hash, 'e'.repeat(64));
    assert.equal(docPatch.data.versions[1].content_hash, 'f'.repeat(64));

    // Regulatory submissions: POST + GET detail + status transitions + invalid transition rejection
    const regCreate = await handleApiRequest('/api/regulatory/submissions', 'POST', {
      submissionId: 'CRUD-REG-1',
      studyId: 'STUDY-CRUD',
      authority: 'FDA',
      submissionType: 'IND Amendment',
      referenceNumber: 'IND-12345',
    }, clinicalHeaders);
    assert.equal(regCreate.status, 201);

    const regSubmit = await handleApiRequest('/api/regulatory/submissions/CRUD-REG-1', 'PATCH', {
      status: 'submitted',
      submittedAt: '2026-02-05T09:00:00Z',
      reason: 'Submitted initial IND amendment package',
    }, clinicalHeaders);
    assert.equal(regSubmit.status, 200);
    assert.equal(regSubmit.data.status, 'submitted');
    assert.equal(regSubmit.data.statusHistory.length, 2);
    assert.equal(regSubmit.data.statusHistory[0].to_status, 'draft');
    assert.equal(regSubmit.data.statusHistory[1].from_status, 'draft');
    assert.equal(regSubmit.data.statusHistory[1].to_status, 'submitted');

    const regApprove = await handleApiRequest('/api/regulatory/submissions/CRUD-REG-1', 'PATCH', {
      status: 'approved',
      decisionAt: '2026-02-20T15:00:00Z',
      reason: 'FDA approval letter received',
    }, clinicalHeaders);
    assert.equal(regApprove.status, 200);
    assert.equal(regApprove.data.statusHistory.length, 3);

    const regInvalidTransition = await handleApiRequest('/api/regulatory/submissions/CRUD-REG-1', 'PATCH', {
      status: 'draft',
      reason: 'Cannot revert approved regulatory decision',
    }, clinicalHeaders);
    assert.equal(regInvalidTransition.status, 409);

    // Pagination + dual-key response compatibility checks
    const listChecks = [
      ['/api/participants?studyId=STUDY-CRUD&limit=10&offset=0', 'participants'],
      ['/api/participants/labs?participantId=CRUD-PART-1&limit=10&offset=0', 'labs'],
      ['/api/participants/visits?studyId=STUDY-CRUD&limit=10&offset=0', 'visits'],
      ['/api/safety/adverse-events?participantId=CRUD-PART-1&limit=10&offset=0', 'adverseEvents'],
      ['/api/edc/forms?studyId=STUDY-CRUD&limit=10&offset=0', 'forms'],
      ['/api/edc/submissions?participantId=CRUD-PART-1&limit=10&offset=0', 'submissions'],
      ['/api/sites?studyId=STUDY-CRUD&limit=10&offset=0', 'sites'],
      ['/api/documents?studyId=STUDY-CRUD&documentType=Protocol&limit=10&offset=0', 'documents'],
      ['/api/regulatory/submissions?studyId=STUDY-CRUD&limit=10&offset=0', 'submissions'],
    ];
    for (const [endpoint, entityKey] of listChecks) {
      const response = await handleApiRequest(endpoint, 'GET', null, clinicalReadHeaders);
      assert.equal(response.status, 200, `${endpoint} should return 200`);
      assert.ok(Array.isArray(response.data[entityKey]), `${endpoint} must include ${entityKey}`);
      assert.ok(Array.isArray(response.data.items), `${endpoint} must include items`);
      assert.equal(response.data[entityKey].length, 1);
      assert.equal(response.data.items.length, 1);
      assert.equal(response.data.total, 1);
      assert.equal(response.data.limit, 10);
      assert.equal(response.data.offset, 0);
      assert.equal(response.data.hasMore, false);
    }
    const allStudyDocuments = await handleApiRequest('/api/documents?studyId=STUDY-CRUD&limit=10&offset=0', 'GET', null, clinicalReadHeaders);
    assert.equal(allStudyDocuments.status, 200);
    assert.equal(allStudyDocuments.data.documents.length, 2);
    assert.equal(allStudyDocuments.data.items.length, 2);
    assert.equal(allStudyDocuments.data.total, 2);

    // Empty successful response check vs unauthorized error check
    const emptyFilteredLabs = await handleApiRequest('/api/participants/labs?testName=NoSuchLab999', 'GET', null, clinicalHeaders);
    assert.equal(emptyFilteredLabs.status, 200);
    assert.deepEqual(emptyFilteredLabs.data.labs, []);
    assert.deepEqual(emptyFilteredLabs.data.items, []);
    assert.equal(emptyFilteredLabs.data.total, 0);

    const unauthenticatedSites = await handleApiRequest('/api/sites', 'GET');
    assert.equal(unauthenticatedSites.status, 401);

    // Consent withdrawal still blocks lab/visit PATCH while allowing AE PATCH
    db.prepare(`
      INSERT INTO participant_consent_events (
        event_id, consent_id, event_type, from_status, to_status, actor_id, occurred_at, reason
      ) VALUES (?, ?, 'CONSENT_WITHDRAWN', 'CONSENTED', 'WITHDRAWN', ?, ?, 'Withdrawn for test')
    `).run(`CEVT-WITHDRAW-${Date.now()}`, 'TEST-CONSENT-CRUD-PART-1', userId, '2026-02-21T00:00:00Z');

    const blockedLabPatch = await handleApiRequest('/api/participants/labs/CRUD-LAB-1', 'PATCH', {
      value: 12,
      reason: 'Should fail after consent withdrawal',
    }, clinicalHeaders);
    assert.equal(blockedLabPatch.status, 403);

    const blockedVisitPatch = await handleApiRequest('/api/participants/visits/CRUD-VISIT-1', 'PATCH', {
      notes: 'Should fail after consent withdrawal',
      reason: 'Should fail after consent withdrawal',
    }, clinicalHeaders);
    assert.equal(blockedVisitPatch.status, 403);

    const allowedAePatch = await handleApiRequest('/api/safety/adverse-events/CRUD-AE-1', 'PATCH', {
      outcome: 'Resolved',
      reason: 'Safety follow-up after withdrawal remains permitted',
    }, clinicalHeaders);
    assert.equal(allowedAePatch.status, 200);

    // Verify amendment immutability triggers
    assert.throws(
      () => db.prepare("UPDATE lab_amendments SET reason = 'tamper'").run(),
      /immutable/,
    );
    assert.throws(
      () => db.prepare('DELETE FROM regulatory_submission_status_history').run(),
      /immutable/,
    );
  } finally {
    db.exec('ROLLBACK TO crud_completeness_test');
    db.exec('RELEASE crud_completeness_test');
    if (previousAdminToken === undefined) delete process.env.CLINIQ_ADMIN_TOKEN;
    else process.env.CLINIQ_ADMIN_TOKEN = previousAdminToken;
  }
});

test('protocol deviations and Ayurveda batch/participant traceability workflows', async () => {
  const previousAdminToken = process.env.CLINIQ_ADMIN_TOKEN;
  process.env.CLINIQ_ADMIN_TOKEN = 'traceability-admin-token';
  const headers = { authorization: 'Bearer traceability-admin-token' };
  db.exec('SAVEPOINT traceability_test');
  try {
    const now = '2026-03-01T00:00:00.000Z';
    db.prepare(`
      INSERT INTO authorized_participants (
        participant_id, study_id, cohort, gender, age, enrollment_date, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'Enrolled', ?, ?)
    `).run('TRACE-PART-1', 'TRACE-STUDY-1', 'Ayurveda', null, 45, '2026-03-01', now, now);
    db.prepare(`
      INSERT INTO authorized_visits (
        visit_id, participant_id, study_id, visit_name, visit_number, status
      ) VALUES (?, ?, ?, 'Baseline', 1, 'Scheduled')
    `).run('TRACE-VISIT-1', 'TRACE-PART-1', 'TRACE-STUDY-1');
    seedActiveConsentFixture('TRACE-PART-1', 'TRACE-STUDY-1', 'ENV-ADMIN');
    const formulation = await handleApiRequest('/api/formulations', 'POST', {
      formulationId: 'TRACE-FORM-1',
      studyId: 'TRACE-STUDY-1',
      name: 'Test Ayurveda formulation',
      baseIngredients: [{ ingredientId: 'ING-1', quantity: '10', unit: 'g' }],
    }, headers);
    assert.equal(formulation.status, 201);

    const batch = await handleApiRequest('/api/batch-lots', 'POST', {
      batchId: 'TRACE-BATCH-1',
      formulationId: 'TRACE-FORM-1',
      lotNumber: 'LOT-TRACE-1',
      manufacturingDate: '2026-03-01',
      expiryDate: '2027-03-01',
      status: 'active',
    }, headers);
    assert.equal(batch.status, 201);

    const dose = await handleApiRequest('/api/formulation-batch-traceability', 'POST', {
      administrationId: 'TRACE-DOSE-1',
      participantId: 'TRACE-PART-1',
      studyId: 'TRACE-STUDY-1',
      visitId: 'TRACE-VISIT-1',
      batchId: 'TRACE-BATCH-1',
      dose: '10 g',
      route: 'Oral',
      administeredAt: '2026-03-02T09:00:00.000Z',
    }, headers);
    assert.equal(dose.status, 201);
    assert.equal(dose.data.lot_number, 'LOT-TRACE-1');
    assert.equal(dose.data.visit_id, 'TRACE-VISIT-1');

    const trace = await handleApiRequest(
      '/api/formulation-batch-traceability?participantId=TRACE-PART-1',
      'GET',
      null,
      headers,
    );
    assert.equal(trace.status, 200);
    assert.equal(trace.data.administrations.length, 1);
    assert.equal(trace.data.administrations[0].batch_id, 'TRACE-BATCH-1');

    const recalledBatch = await handleApiRequest('/api/batch-lots/TRACE-BATCH-1', 'PATCH', {
      status: 'recalled',
    }, headers);
    assert.equal(recalledBatch.status, 200);
    const recalledDose = await handleApiRequest('/api/formulation-batch-traceability', 'POST', {
      administrationId: 'TRACE-DOSE-RECALLED',
      participantId: 'TRACE-PART-1',
      studyId: 'TRACE-STUDY-1',
      visitId: 'TRACE-VISIT-1',
      batchId: 'TRACE-BATCH-1',
      dose: '10 g',
      route: 'Oral',
      administeredAt: '2026-03-06T09:00:00.000Z',
    }, headers);
    assert.equal(recalledDose.status, 409);

    const deviation = await handleApiRequest('/api/protocol-deviations', 'POST', {
      deviationId: 'TRACE-PD-1',
      studyId: 'TRACE-STUDY-1',
      participantId: 'TRACE-PART-1',
      visitId: 'TRACE-VISIT-1',
      description: 'Visit completed outside the scheduled window',
      severity: 'warning',
      reportedAt: '2026-03-03T10:00:00.000Z',
      evidenceReference: 'test-fixture://visit-window',
    }, headers);
    assert.equal(deviation.status, 201);
    const resolvedDeviation = await handleApiRequest('/api/protocol-deviations/TRACE-PD-1', 'PATCH', {
      status: 'resolved',
      correctiveAction: 'Visit window exception documented',
      evidenceReference: 'test-fixture://resolution',
    }, headers);
    assert.equal(resolvedDeviation.status, 200);
    assert.equal(resolvedDeviation.data.status, 'resolved');

    const provenance = await handleApiRequest('/api/batch-lots/provenance', 'POST', {
      batchId: 'TRACE-BATCH-1',
      ingredientName: 'Test ingredient',
      supplierName: 'Test supplier',
      traceabilityId: 'TRACE-ING-1',
    }, headers);
    assert.equal(provenance.status, 201);

    const batchQuality = await handleApiRequest('/api/batch-lots/TRACE-BATCH-1', 'PATCH', {
      qualityEvent: {
        eventType: 'Identity',
        status: 'passed',
        evidenceReference: 'test-fixture://quality',
      },
    }, headers);
    assert.equal(batchQuality.status, 200);

    const expiryAlerts = await handleApiRequest('/api/batch-lots/expiry?days=365', 'GET', null, headers);
    assert.equal(expiryAlerts.status, 200);
    assert.ok(expiryAlerts.data.alerts.some((alert) => alert.batch_id === 'TRACE-BATCH-1'));

    const adverse = await handleApiRequest('/api/safety/adverse-events', 'POST', {
      aeId: 'TRACE-AE-1',
      participantId: 'TRACE-PART-1',
      studyId: 'TRACE-STUDY-1',
      term: 'Test adverse event',
      severity: 'Mild',
      reportedDate: '2026-03-04',
    }, headers);
    assert.equal(adverse.status, 201);
    const followup = await handleApiRequest('/api/safety/adverse-events/TRACE-AE-1/followups', 'POST', {
      followupAt: '2026-03-05T09:00:00.000Z',
      outcome: 'Recovered',
      notes: 'Test follow-up',
    }, headers);
    assert.equal(followup.status, 201);

    assert.equal(
      db.prepare("SELECT 1 FROM schema_migrations WHERE migration_id = 'phase2-clinical-traceability-v1'").get() ? 1 : 0,
      1,
    );

    const ndctImport = await handleApiRequest('/api/trials/import-ndct', 'POST', [{
      ndctId: 'TEST-NDCT-1',
      title: 'TEST NDCT structured record',
      studyType: 'Interventional',
      phase: 'Phase 2',
      status: 'Recruiting',
      sponsorName: 'TEST Sponsor',
      locations: [{ country: 'India' }],
    }], headers);
    assert.equal(ndctImport.status, 200);
    assert.equal(ndctImport.data.count, 1);
    const ndctList = await handleApiRequest('/api/ndct-trials?q=TEST-NDCT', 'GET', null, headers);
    assert.equal(ndctList.status, 200);
    assert.equal(ndctList.data.trials.length, 1);
    const ndctInvalid = await handleApiRequest('/api/trials/import-ndct', 'POST', [{
      ndctId: '',
      title: '',
      status: '',
    }], headers);
    assert.equal(ndctInvalid.status, 200);
    assert.equal(ndctInvalid.data.rejected, 1);

    const cdiscImport = await handleApiRequest('/api/cdisc/odm/import', 'POST', {
      odmVersion: '1.3.2',
      standard: 'CDISC ODM',
      forms: [{
        OID: 'TEST-ODM-FORM-1',
        studyId: 'TRACE-STUDY-1',
        name: 'TEST ODM Form',
        version: '1.0',
        schema: { fields: [{ name: 'test_field', type: 'text' }] },
      }],
    }, headers);
    assert.equal(cdiscImport.status, 200);
    assert.equal(cdiscImport.data.inserted, 1);
    const cdiscMalformed = await handleApiRequest('/api/cdisc/odm/import', 'POST', {
      odmVersion: '1.2',
      standard: 'CDISC ODM',
      forms: [],
    }, headers);
    assert.equal(cdiscMalformed.status, 400);
    const cdiscInvalidForm = await handleApiRequest('/api/cdisc/odm/import', 'POST', {
      odmVersion: '1.3.2',
      standard: 'CDISC ODM',
      forms: [{ OID: '', studyId: 'OTHER-STUDY', name: '', version: '', schema: [] }],
    }, headers);
    assert.equal(cdiscInvalidForm.status, 200);
    assert.equal(cdiscInvalidForm.data.rejected, 1);

    const accrual = await handleApiRequest('/api/accrual-summary?studyId=TRACE-STUDY-1', 'GET', null, headers);
    assert.equal(accrual.status, 200);
    assert.equal(accrual.data.totalEnrolled, 1);
    assert.equal(accrual.data.activelyRecruiting, 1);
    const retention = await handleApiRequest('/api/analytics/retention', 'GET', null, headers);
    assert.equal(retention.status, 200);
    assert.equal(typeof retention.data.retentionRate, 'number');
    const compliance = await handleApiRequest('/api/analytics/protocol-compliance', 'GET', null, headers);
    assert.equal(compliance.status, 200);
    assert.equal(typeof compliance.data.complianceRate, 'number');
    const ayurvedaAnalytics = await handleApiRequest('/api/analytics/ayurveda-traceability', 'GET', null, headers);
    assert.equal(ayurvedaAnalytics.status, 200);
    assert.ok(Array.isArray(ayurvedaAnalytics.data.formulations));
    const formulationComparison = await handleApiRequest('/api/formulations/compare?ids=TRACE-FORM-1', 'GET', null, headers);
    assert.equal(formulationComparison.status, 200);
    assert.equal(formulationComparison.data.formulations.length, 1);

    const fhirExport = await handleApiRequest('/api/fhir/Patient/TRACE-PART-1', 'GET', null, headers);
    assert.equal(fhirExport.status, 200);
    assert.equal(fhirExport.data.resourceType, 'Bundle');
    assert.ok(fhirExport.data.entry.some((entry) => entry.resource.resourceType === 'Patient'));
    assert.ok(fhirExport.data.entry.some((entry) => entry.resource.resourceType === 'ResearchSubject'));
    assert.equal(
      fhirExport.data.entry
        .filter((entry) => entry.resource.resourceType === 'Observation')
        .every((entry) => entry.resource.subject?.reference === 'Patient/TRACE-PART-1'),
      true,
    );
    const fhirMissing = await handleApiRequest('/api/fhir/Patient/NOT-IN-SCOPE', 'GET', null, headers);
    assert.equal(fhirMissing.status, 404);
  } finally {
    db.exec('ROLLBACK TO traceability_test');
    db.exec('RELEASE traceability_test');
    if (previousAdminToken === undefined) delete process.env.CLINIQ_ADMIN_TOKEN;
    else process.env.CLINIQ_ADMIN_TOKEN = previousAdminToken;
  }
});