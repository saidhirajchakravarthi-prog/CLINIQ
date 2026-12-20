import { createRequire } from 'node:module';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
export const SQLCIPHER_V4 = 'sqlcipher-v4';
export const SQLITE = 'sqlite';

class DatabaseProviderUnavailableError extends Error {}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function assertWindowsAclText(output) {
  if (typeof output !== 'string' || !output.trim()) {
    throw new Error('Windows ACL validation could not be completed.');
  }
  const aclText = output.toLowerCase();
  const broadGroups = [
    'everyone',
    'builtin\\users',
    'authenticated users',
    'users)',
  ];
  if (broadGroups.some((group) => aclText.includes(group))) {
    throw new Error('The protected path grants access to a broad Windows principal.');
  }
  const username = process.env.USERNAME ? escapeRegex(process.env.USERNAME.toLowerCase()) : null;
  const hasAdmin = /(^|[\s\\])administrators(\)|:|\s*\()/.test(aclText);
  const hasSystem = /(^|[\s\\])(system|nt authority\\system)(\)|:|\s*\()/.test(aclText);
  const hasOwnerUser = username
    ? new RegExp(`(^|[\\s\\\\])${username}(\\)|:|\\s*\\()`).test(aclText)
    : false;
  if (!hasAdmin && !hasSystem && !hasOwnerUser) {
    throw new Error('The protected path has no recognized restrictive owner principal.');
  }
}

export function validateWindowsAcl(targetPath, { strict = false } = {}) {
  if (process.platform !== 'win32') return { validated: true, platform: 'posix' };
  if (!strict) return { validated: false, platform: 'windows', reason: 'windows ACL validation is opt-in' };

  const resolved = path.resolve(targetPath);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('The protected path could not be inspected.');
  }
  if (!stat.isFile() && !stat.isDirectory()) {
    throw new Error('The protected path must be a regular file or directory.');
  }

  let output;
  try {
    output = execFileSync('icacls.exe', [resolved], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error('Windows ACL validation could not be completed.');
  }

  assertWindowsAclText(output);
  return { validated: true, platform: 'windows', acl: '[redacted]' };
}

function getCipherDatabaseConstructor() {
  // Try direct require first (works in CJS context)
  try {
    return require('better-sqlite3-multiple-ciphers');
  } catch (error) {
    // If require is not defined (ESM context without createRequire fallback),
    // try using the internal require via createRequire
  }

  // Try using createRequire for ESM interop (works in ESM context)
  try {
    const require = createRequire(import.meta.url);
    return require('better-sqlite3-multiple-ciphers');
  } catch (error2) {
    if (error2.code === 'MODULE_NOT_FOUND' && error2.message.includes('better-sqlite3-multiple-ciphers')) {
      throw new DatabaseProviderUnavailableError(
        'Encrypted database mode requires better-sqlite3-multiple-ciphers to be installed.',
        { cause: error2 },
      );
    }
    throw new DatabaseProviderUnavailableError(
      'The encrypted database native provider failed to load for this platform or Node.js runtime.',
      { cause: error2 },
    );
  }
}

export function loadDatabaseKey(keyFile) {
  if (typeof keyFile !== 'string' || !keyFile) {
    throw new Error('CLINIQ_DATABASE_KEY_FILE is required for encrypted database mode.');
  }

  let contents;
  try {
    contents = fs.readFileSync(keyFile, 'utf8').trim();
  } catch {
    throw new Error('The configured database encryption key file could not be read.');
  }

  if (process.platform !== 'win32') {
    let stat;
    try {
      stat = fs.statSync(keyFile);
    } catch {
      throw new Error('The configured database encryption key file could not be checked.');
    }
    if ((stat.mode & 0o077) !== 0
      || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
      throw new Error('The database encryption key file must be owned by the service user and private.');
    }
  } else if (process.env.NODE_ENV === 'production'
    || process.env.CLINIQ_DATABASE_REQUIRE_PRIVATE_ACL === '1') {
    validateWindowsAcl(keyFile, { strict: true });
  }

  if (!/^[a-fA-F0-9]{64}$/.test(contents)) {
    throw new Error('The database encryption key file must contain exactly 32 random bytes as hexadecimal.');
  }
  return Buffer.from(contents, 'hex');
}

export function createDatabase({
  path,
  encryption = SQLITE,
  key,
  readOnly = false,
  fileMustExist = false,
  nativeProviderLoader,
} = {}) {
  if (encryption !== SQLITE && encryption !== SQLCIPHER_V4) {
    throw new Error('CLINIQ_DATABASE_ENCRYPTION must be "sqlite" or "sqlcipher-v4".');
  }
  if (encryption === SQLCIPHER_V4 && (!Buffer.isBuffer(key) || key.length !== 32)) {
    throw new Error('A valid database encryption key is required for encrypted database mode.');
  }
  if (encryption === SQLITE && key !== undefined) {
    throw new Error('A database encryption key cannot be configured when plaintext SQLite mode is selected.');
  }

  let database;
  try {
    if (encryption === SQLITE) {
      database = new DatabaseSync(path, { readOnly });
    } else {
      const CipherDatabase = typeof nativeProviderLoader === 'function'
        ? nativeProviderLoader()
        : getCipherDatabaseConstructor();
      database = new CipherDatabase(path, { readonly: readOnly, fileMustExist });
      database.pragma("cipher='sqlcipher'");
      database.pragma('legacy=4');
      database.pragma(`key='${key.toString('hex')}'`);
      database.prepare('SELECT count(*) AS count FROM sqlite_master').get();
    }
    if (process.platform !== 'win32' && !readOnly && typeof path === 'string' && path !== ':memory:') {
      fs.chmodSync(path, 0o600);
    }
    return database;
  } catch (error) {
    if (database && database.isOpen !== false && database.open !== false) database.close();
    if (error instanceof DatabaseProviderUnavailableError) throw error;
    if (encryption === SQLCIPHER_V4 && !error.message.includes('requires better-sqlite3')) {
      throw new Error('Encrypted database could not be opened; verify the key and SQLCipher-v4 database configuration.');
    }
    throw error;
  }
}

export function createDatabaseFromImage(image) {
  const CipherDatabase = getCipherDatabaseConstructor();
  return new CipherDatabase(image);
}

export function getDatabaseConfiguration(environment = process.env) {
  const encryption = environment.CLINIQ_DATABASE_ENCRYPTION || SQLITE;
  if (encryption !== SQLITE && encryption !== SQLCIPHER_V4) {
    throw new Error('CLINIQ_DATABASE_ENCRYPTION must be "sqlite" or "sqlcipher-v4".');
  }
  if (encryption === SQLITE) {
    if (environment.CLINIQ_DATABASE_KEY_FILE) {
      throw new Error('CLINIQ_DATABASE_KEY_FILE cannot be set when plaintext SQLite mode is selected.');
    }
    return { encryption };
  }
  if (environment.NODE_ENV === 'production'
    && (!environment.CLINIQ_DATABASE_PATH || !path.isAbsolute(environment.CLINIQ_DATABASE_PATH))) {
    throw new Error('CLINIQ_DATABASE_PATH must be an explicit absolute path in production encrypted mode.');
  }
  if (environment.CLINIQ_DATABASE_REQUIRE_PRIVATE_ACL === '1'
    && process.platform === 'win32'
    && environment.CLINIQ_DATABASE_PATH) {
    validateWindowsAcl(path.dirname(path.resolve(environment.CLINIQ_DATABASE_PATH)), { strict: true });
  }
  return {
    encryption,
    key: loadDatabaseKey(environment.CLINIQ_DATABASE_KEY_FILE),
  };
}
