import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db } from '../db.mjs';
import { logAuditEvent } from './audit.mjs';

const scrypt = promisify(crypto.scrypt);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_EMAIL_FAILURES = 5;
const LOGIN_MAX_IP_FAILURES = 25;
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DUMMY_HASH = 'scrypt$32768$8$1$YWJjZGVmZ2hpamtsbW5vcA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function nowIso() {
  return new Date().toISOString();
}

function hashOpaqueToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validEmail(value) {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) return false;
  for (const character of password) {
    const code = character.charCodeAt(0);
    if (code < 32 || (code >= 127 && code <= 159)) return false;
  }
  return true;
}

export async function hashPassword(password) {
  if (!validatePassword(password)) {
    throw new TypeError('Password must be 12-128 characters and contain no control characters.');
  }
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 32, SCRYPT_OPTIONS);
  return `scrypt$${SCRYPT_OPTIONS.N}$${SCRYPT_OPTIONS.r}$${SCRYPT_OPTIONS.p}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string') return false;
  const parts = encodedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nText, rText, pText, saltText, hashText] = parts;
  const N = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (N !== SCRYPT_OPTIONS.N || r !== SCRYPT_OPTIONS.r || p !== SCRYPT_OPTIONS.p) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(saltText, 'base64url');
    expected = Buffer.from(hashText, 'base64url');
  } catch {
    return false;
  }
  if (salt.length !== 16 || expected.length !== 32) return false;
  const actual = await scrypt(password, salt, expected.length, SCRYPT_OPTIONS);
  return crypto.timingSafeEqual(actual, expected);
}

function getLoginLimitKeys(email, ipAddress) {
  const emailDigest = hashOpaqueToken(`email:${email}`);
  const ipDigest = hashOpaqueToken(`ip:${ipAddress || 'unknown'}`);
  return [
    { key: hashOpaqueToken(`email:${emailDigest}`), maxFailures: LOGIN_MAX_EMAIL_FAILURES },
    { key: hashOpaqueToken(`ip:${ipDigest}`), maxFailures: LOGIN_MAX_IP_FAILURES },
  ];
}

function isRateLimited(keys, now) {
  const find = db.prepare('SELECT locked_until FROM auth_login_limits WHERE key_hash = ?');
  return keys.some((key) => {
    const row = find.get(key.key);
    return row?.locked_until && Date.parse(row.locked_until) > now.getTime();
  });
}

function recordFailedLogin(keys, now) {
  const nowText = now.toISOString();
  const resetAt = new Date(now.getTime() + LOGIN_WINDOW_MS).toISOString();
  const staleCutoff = new Date(now.getTime() - LOGIN_WINDOW_MS).toISOString();
  const statement = db.prepare(`
    INSERT INTO auth_login_limits (key_hash, failed_attempts, window_started_at, locked_until)
    VALUES (?, 1, ?, NULL)
    ON CONFLICT(key_hash) DO UPDATE SET
      failed_attempts = CASE
        WHEN auth_login_limits.window_started_at <= ? THEN 1
        ELSE auth_login_limits.failed_attempts + 1
      END,
      window_started_at = CASE
        WHEN auth_login_limits.window_started_at <= ? THEN ?
        ELSE auth_login_limits.window_started_at
      END,
      locked_until = CASE
        WHEN auth_login_limits.window_started_at <= ? THEN NULL
        WHEN auth_login_limits.failed_attempts + 1 >= ? THEN ?
        ELSE auth_login_limits.locked_until
      END
  `);
  for (const { key, maxFailures } of keys) {
    statement.run(key, nowText, staleCutoff, staleCutoff, nowText, staleCutoff, maxFailures, resetAt);
  }
}

function clearLoginLimits(keys) {
  const remove = db.prepare('DELETE FROM auth_login_limits WHERE key_hash = ?');
  for (const { key } of keys) remove.run(key);
}

function loadUserPrincipal(userId) {
  const user = db.prepare(`
    SELECT user_id, organization_id, email, display_name, status
    FROM users WHERE user_id = ?
  `).get(userId);
  if (!user || user.status !== 'active') return null;
  const roleRows = db.prepare(`
    SELECT r.role_id, r.name
    FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id
    WHERE ur.user_id = ?
    ORDER BY r.name
  `).all(userId);
  const permissionRows = db.prepare(`
    SELECT DISTINCT p.name
    FROM user_roles ur
    JOIN role_permissions rp ON rp.role_id = ur.role_id
    JOIN permissions p ON p.permission_id = rp.permission_id
    WHERE ur.user_id = ?
  `).all(userId);
  return {
    id: user.user_id,
    name: user.display_name,
    email: user.email,
    organizationId: user.organization_id,
    role: roleRows.map((role) => role.name).join(', ') || 'Unassigned',
    roles: roleRows.map((role) => ({ id: role.role_id, name: role.name })),
    permissions: new Set(permissionRows.map((permission) => permission.name)),
  };
}

export async function authenticateUser(emailInput, password, ipAddress = 'unknown') {
  const email = emailInput.trim().toLowerCase();
  const now = new Date();
  const keys = getLoginLimitKeys(email, ipAddress);
  if (isRateLimited(keys, now)) return { success: false, limited: true };

  const user = db.prepare(`
    SELECT user_id, email, display_name, status, password_hash
    FROM users WHERE email = ?
  `).get(email);
  const hash = user?.password_hash || DUMMY_HASH;
  const passwordMatches = await verifyPassword(password, hash);
  if (!user || user.status !== 'active' || !user.password_hash || !passwordMatches) {
    recordFailedLogin(keys, now);
    logAuditEvent({
      actorId: user?.user_id || 'USER-UNKNOWN',
      actorName: 'Authentication Service',
      actorRole: 'System',
      action: 'LOGIN_FAILED',
      entityType: 'AUTHENTICATION',
      entityId: keys[0].key,
      details: { reason: 'invalid_credentials_or_account_unavailable' },
    });
    return { success: false, limited: isRateLimited(keys, now) };
  }

  clearLoginLimits(keys);
  const createdAt = nowIso();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const sessionId = crypto.randomBytes(32).toString('base64url');
  const sessionHash = hashOpaqueToken(sessionId);
  db.prepare(`
    INSERT INTO auth_sessions (session_hash, user_id, created_at, expires_at, revoked_at, last_used_at)
    VALUES (?, ?, ?, ?, NULL, ?)
  `).run(sessionHash, user.user_id, createdAt, expiresAt, createdAt);
  db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE user_id = ?')
    .run(createdAt, createdAt, user.user_id);
  logAuditEvent({
    actorId: user.user_id,
    actorName: user.display_name,
    actorRole: 'User',
    action: 'LOGIN_SUCCEEDED',
    entityType: 'AUTHENTICATION',
    entityId: user.user_id,
  });
  return {
    success: true,
    sessionId,
    expiresAt,
    principal: loadUserPrincipal(user.user_id),
  };
}

function getCookieValue(headers, cookieName) {
  const cookieHeader = headers.cookie;
  if (typeof cookieHeader !== 'string') return null;
  for (const segment of cookieHeader.split(';')) {
    const separator = segment.indexOf('=');
    if (separator < 0 || segment.slice(0, separator).trim() !== cookieName) continue;
    return segment.slice(separator + 1).trim() || null;
  }
  return null;
}

export function getSessionIdFromHeaders(headers) {
  const value = getCookieValue(headers, 'cliniq_session');
  return value && /^[A-Za-z0-9_-]{40,50}$/.test(value) ? value : null;
}

export function resolveSession(headers) {
  const sessionId = getSessionIdFromHeaders(headers);
  if (!sessionId) return null;
  const sessionHash = hashOpaqueToken(sessionId);
  const now = nowIso();
  const row = db.prepare(`
    SELECT session_hash, user_id, expires_at, revoked_at
    FROM auth_sessions WHERE session_hash = ?
  `).get(sessionHash);
  if (!row || row.revoked_at || row.expires_at <= now) return null;
  const principal = loadUserPrincipal(row.user_id);
  if (!principal) return null;
  db.prepare('UPDATE auth_sessions SET last_used_at = ? WHERE session_hash = ?')
    .run(now, sessionHash);
  return principal;
}

export function revokeSession(headers, actor = null) {
  const sessionId = getSessionIdFromHeaders(headers);
  if (!sessionId) return false;
  const sessionHash = hashOpaqueToken(sessionId);
  const result = db.prepare(`
    UPDATE auth_sessions SET revoked_at = ?
    WHERE session_hash = ? AND revoked_at IS NULL
  `).run(nowIso(), sessionHash);
  if (result.changes > 0) {
    logAuditEvent({
      actorId: actor?.id || 'USER-UNKNOWN',
      actorName: actor?.name || 'Authentication Service',
      actorRole: actor?.role || 'System',
      action: 'LOGOUT',
      entityType: 'AUTHENTICATION_SESSION',
      entityId: sessionHash,
    });
  }
  return result.changes > 0;
}

export async function changeUserPassword(userId, currentPassword, newPassword) {
  if (!validatePassword(newPassword)) return false;
  const user = db.prepare('SELECT password_hash, status FROM users WHERE user_id = ?').get(userId);
  if (!user || user.status !== 'active' || !await verifyPassword(currentPassword, user.password_hash)) {
    return false;
  }
  const hash = await hashPassword(newPassword);
  const now = nowIso();
  db.exec('SAVEPOINT change_user_password');
  try {
    db.prepare('UPDATE users SET password_hash = ?, password_salt = NULL, updated_at = ? WHERE user_id = ?')
      .run(hash, now, userId);
    db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, userId);
    db.exec('RELEASE change_user_password');
  } catch (error) {
    db.exec('ROLLBACK TO change_user_password');
    db.exec('RELEASE change_user_password');
    throw error;
  }
  logAuditEvent({
    actorId: userId,
    actorName: 'Authenticated User',
    actorRole: 'User',
    action: 'PASSWORD_CHANGED',
    entityType: 'USER',
    entityId: userId,
  });
  return true;
}

export function createPasswordResetToken(emailInput) {
  const email = validEmail(emailInput) ? emailInput.trim().toLowerCase() : '';
  const user = email
    ? db.prepare('SELECT user_id FROM users WHERE email = ? AND status = ?').get(email, 'active')
    : null;
  const identity = user?.user_id || hashOpaqueToken(email || 'invalid-email');
  const tokenRecord = user ? (() => {
    const now = new Date();
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashOpaqueToken(token);
    db.prepare(`
      UPDATE password_reset_tokens SET used_at = ?
      WHERE user_id = ? AND used_at IS NULL
    `).run(now.toISOString(), user.user_id);
    db.prepare(`
      INSERT INTO password_reset_tokens (token_hash, user_id, created_at, expires_at, used_at)
      VALUES (?, ?, ?, ?, NULL)
    `).run(tokenHash, user.user_id, now.toISOString(), new Date(now.getTime() + RESET_TTL_MS).toISOString());
    return { tokenForDelivery: token, userId: user.user_id };
  })() : null;
  logAuditEvent({
    actorId: user?.user_id || 'USER-UNKNOWN',
    actorName: 'Authentication Service',
    actorRole: 'System',
    action: 'PASSWORD_RESET_REQUESTED',
    entityType: 'USER',
    entityId: identity,
  });
  return tokenRecord;
}

export function dispatchPasswordReset(tokenRecord) {
  const eventName = 'cliniq:password-reset';
  if (process.listenerCount(eventName) === 0) return false;
  try {
    process.emit(eventName, {
      userId: tokenRecord?.userId || null,
      token: tokenRecord?.tokenForDelivery || null,
    });
  } catch {
    console.error('Password reset delivery handler failed.');
  }
  return true;
}

export async function resetUserPassword(token, newPassword) {
  if (
    typeof token !== 'string'
    || !/^[A-Za-z0-9_-]{40,50}$/.test(token)
    || !validatePassword(newPassword)
  ) return false;
  const tokenHash = hashOpaqueToken(token);
  const row = db.prepare(`
    SELECT token_hash, user_id FROM password_reset_tokens
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
  `).get(tokenHash, nowIso());
  if (!row) return false;
  const passwordHash = await hashPassword(newPassword);
  const now = nowIso();
  db.exec('SAVEPOINT reset_user_password');
  try {
    const consumed = db.prepare(`
      UPDATE password_reset_tokens SET used_at = ?
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
    `).run(now, tokenHash, now);
    if (consumed.changes !== 1) {
      db.exec('ROLLBACK TO reset_user_password');
      db.exec('RELEASE reset_user_password');
      return false;
    }
    db.prepare('UPDATE users SET password_hash = ?, password_salt = NULL, updated_at = ? WHERE user_id = ?')
      .run(passwordHash, now, row.user_id);
    db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, row.user_id);
    db.prepare(`
      UPDATE password_reset_tokens SET used_at = ?
      WHERE user_id = ? AND used_at IS NULL
    `).run(now, row.user_id);
    db.exec('RELEASE reset_user_password');
  } catch (error) {
    db.exec('ROLLBACK TO reset_user_password');
    db.exec('RELEASE reset_user_password');
    throw error;
  }
  logAuditEvent({
    actorId: row.user_id,
    actorName: 'Authentication Service',
    actorRole: 'System',
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'USER',
    entityId: row.user_id,
  });
  return true;
}

export function principalHasPermission(principal, permission) {
  return Boolean(principal?.permissions?.has(permission));
}

export function getAccessibleStudyIds(principal) {
  if (!principal) return [];
  if (principal.permissions?.has('admin') || principal.globalClinicalAccess) return null;
  const rows = db.prepare(`
    SELECT study_id
    FROM user_study_access
    WHERE user_id = ?
  `).all(principal.id);
  return [...new Set(rows.map((row) => normalizeStudyId(row.study_id)))];
}

export function canAccessStudy(principal, studyId) {
  if (typeof studyId !== 'string' || !studyId) return false;
  const accessibleStudies = getAccessibleStudyIds(principal);
  return accessibleStudies === null || accessibleStudies.includes(normalizeStudyId(studyId));
}

function normalizeStudyId(studyId) {
  const marker = '/ResearchStudy/';
  const markerIndex = studyId.lastIndexOf(marker);
  if (markerIndex >= 0) return studyId.slice(markerIndex + marker.length).split(/[/?#]/, 1)[0];
  if (studyId.startsWith('ResearchStudy/')) {
    return studyId.slice('ResearchStudy/'.length).split(/[/?#]/, 1)[0];
  }
  return studyId;
}

export function sessionCookie(sessionId, { secure = process.env.NODE_ENV === 'production' } = {}) {
  return `cliniq_session=${sessionId}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure ? '; Secure' : ''}`;
}

export function expiredSessionCookie({ secure = process.env.NODE_ENV === 'production' } = {}) {
  return `cliniq_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function getAuthConstants() {
  return {
    sessionTtlMs: SESSION_TTL_MS,
    loginWindowMs: LOGIN_WINDOW_MS,
    loginMaxEmailFailures: LOGIN_MAX_EMAIL_FAILURES,
    loginMaxIpFailures: LOGIN_MAX_IP_FAILURES,
  };
}
