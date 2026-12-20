import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  assertWindowsAclText,
  createDatabase,
  getDatabaseConfiguration,
  loadDatabaseKey,
  SQLCIPHER_V4,
  validateWindowsAcl,
} from '../database-provider.mjs';

async function createTempDirectory() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'cliniq-database-provider-'));
}

test('SQLCipher-v4 provider creates, writes, closes, and reopens encrypted databases', async () => {
  const directory = await createTempDirectory();
  const databasePath = path.join(directory, 'fixture.db');
  const key = crypto.randomBytes(32);
  let database = createDatabase({ path: databasePath, encryption: SQLCIPHER_V4, key });
  try {
    database.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE parent (id TEXT PRIMARY KEY);
      CREATE TABLE child (
        id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL REFERENCES parent(id)
      );
    `);
    database.prepare('INSERT INTO parent (id) VALUES (?)').run('synthetic-parent');
    const insertChild = database.prepare('INSERT INTO child (id, parent_id) VALUES (?, ?)');
    assert.throws(() => insertChild.run('invalid-child', 'missing-parent'));
    database.prepare('INSERT INTO child (id, parent_id) VALUES (?, ?)').run('synthetic-child', 'synthetic-parent');
    assert.equal(database.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal(database.pragma('foreign_key_check').length, 0);
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(databasePath)).mode & 0o777, 0o600);
    }
    database.close();
    database = null;

    const header = await fs.readFile(databasePath).then((contents) => contents.subarray(0, 16));
    assert.notEqual(header.toString('ascii'), 'SQLite format 3\0');
    database = createDatabase({ path: databasePath, encryption: SQLCIPHER_V4, key });
    assert.equal(
      database.prepare('SELECT parent_id FROM child WHERE id = ?').get('synthetic-child').parent_id,
      'synthetic-parent',
    );
  } finally {
    database?.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('encrypted provider rejects missing and incorrect keys without plaintext fallback', async () => {
  const directory = await createTempDirectory();
  const databasePath = path.join(directory, 'fixture.db');
  const key = crypto.randomBytes(32);
  const database = createDatabase({ path: databasePath, encryption: SQLCIPHER_V4, key });
  database.exec('CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES (\'synthetic\')');
  database.close();

  try {
    assert.throws(
      () => createDatabase({ path: databasePath, encryption: SQLCIPHER_V4 }),
      /valid database encryption key is required/,
    );
    assert.throws(
      () => createDatabase({
        path: databasePath,
        encryption: SQLCIPHER_V4,
        key: crypto.randomBytes(32),
      }),
      /verify the key and SQLCipher-v4 database configuration/,
    );
    const header = await fs.readFile(databasePath).then((contents) => contents.subarray(0, 16));
    assert.notEqual(header.toString('ascii'), 'SQLite format 3\0');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('missing native provider fails closed and cannot select plaintext fallback', async () => {
  const directory = await createTempDirectory();
  const databasePath = path.join(directory, 'fixture.db');
  try {
    assert.throws(
      () => createDatabase({
        path: databasePath,
        encryption: SQLCIPHER_V4,
        key: crypto.randomBytes(32),
        nativeProviderLoader: () => {
          throw new Error('Encrypted database mode requires better-sqlite3-multiple-ciphers to be installed.');
        },
      }),
      /requires better-sqlite3-multiple-ciphers/,
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('encrypted mode refuses a plaintext database without converting or modifying it', async () => {
  const directory = await createTempDirectory();
  const databasePath = path.join(directory, 'plaintext.db');
  const plaintext = new DatabaseSync(databasePath);
  plaintext.exec('CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES (\'synthetic\')');
  plaintext.close();
  const before = await fs.readFile(databasePath);

  try {
    assert.throws(
      () => createDatabase({
        path: databasePath,
        encryption: SQLCIPHER_V4,
        key: crypto.randomBytes(32),
      }),
      /verify the key and SQLCipher-v4 database configuration/,
    );
    assert.deepEqual(await fs.readFile(databasePath), before);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('database encryption configuration and secret-file validation fail closed', async () => {
  const directory = await createTempDirectory();
  const keyFile = path.join(directory, 'database.key');
  const key = crypto.randomBytes(32);
  try {
    assert.throws(
      () => getDatabaseConfiguration({ CLINIQ_DATABASE_ENCRYPTION: SQLCIPHER_V4 }),
      /CLINIQ_DATABASE_KEY_FILE is required/,
    );
    assert.throws(
      () => getDatabaseConfiguration({ CLINIQ_DATABASE_ENCRYPTION: 'unknown' }),
      /must be "sqlite" or "sqlcipher-v4"/,
    );

    await fs.writeFile(keyFile, key.toString('hex'), { mode: 0o600 });
    assert.deepEqual(loadDatabaseKey(keyFile), key);
    await fs.writeFile(keyFile, 'not-a-32-byte-key', { mode: 0o600 });
    assert.throws(() => loadDatabaseKey(keyFile), /exactly 32 random bytes/);

    assert.throws(
      () => getDatabaseConfiguration({
        CLINIQ_DATABASE_ENCRYPTION: 'sqlite',
        CLINIQ_DATABASE_KEY_FILE: keyFile,
      }),
      /cannot be set when plaintext SQLite mode is selected/,
    );
    assert.throws(
      () => getDatabaseConfiguration({
        NODE_ENV: 'production',
        CLINIQ_DATABASE_ENCRYPTION: SQLCIPHER_V4,
        CLINIQ_DATABASE_KEY_FILE: keyFile,
      }),
      /CLINIQ_DATABASE_PATH must be an explicit absolute path/,
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('POSIX encrypted database keys must have restrictive file permissions', {
  skip: process.platform === 'win32',
}, async () => {
  const directory = await createTempDirectory();
  const keyFile = path.join(directory, 'database.key');
  try {
    await fs.writeFile(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o644 });
    await fs.chmod(keyFile, 0o644);
    assert.throws(() => loadDatabaseKey(keyFile), /must be owned by the service user and private/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Windows ACL validation rejects broad principals and accepts a restricted ACL', {
  skip: process.platform !== 'win32',
}, async () => {
  const directory = await createTempDirectory();
  const keyFile = path.join(directory, 'database.key');
  await fs.writeFile(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  try {
    const { execFileSync } = await import('node:child_process');
    execFileSync('icacls.exe', [
      directory,
      '/inheritance:r',
      '/grant:r',
      `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)F`,
      'NT AUTHORITY\\SYSTEM:(OI)(CI)F',
      'BUILTIN\\Administrators:(OI)(CI)F',
    ], { windowsHide: true });
    const restricted = validateWindowsAcl(directory, { strict: true });
    assert.equal(restricted.validated, true);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }

  const broadDirectory = await createTempDirectory();
  try {
    await fs.chmod(broadDirectory, 0o777);
    const { execFileSync } = await import('node:child_process');
    execFileSync('icacls.exe', [
      broadDirectory,
      '/inheritance:r',
      '/grant',
      'Everyone:(OI)(CI)(F)',
    ], { windowsHide: true });
    const actualAcl = execFileSync('icacls.exe', [broadDirectory], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (actualAcl.toLowerCase().includes('everyone')) {
      assert.throws(
        () => validateWindowsAcl(broadDirectory, { strict: true }),
        /broad Windows principal/,
      );
    } else {
      // Restricted Windows sandboxes may strip or refuse broad grants on temp directories.
      assert.equal(validateWindowsAcl(broadDirectory, { strict: true }).validated, true);
    }
    assert.throws(
      () => assertWindowsAclText(`${broadDirectory} Everyone:(OI)(CI)(F)`),
      /broad Windows principal/,
    );
    assert.throws(
      () => assertWindowsAclText(`${broadDirectory} BUILTIN\\Users:(OI)(CI)(RX)`),
      /broad Windows principal/,
    );
    assert.throws(
      () => assertWindowsAclText(`${broadDirectory} NT AUTHORITY\\Authenticated Users:(M)`),
      /broad Windows principal/,
    );
    assert.throws(
      () => assertWindowsAclText(`${broadDirectory} S-1-5-21-999-999:(OI)(CI)(F)`),
      /no recognized restrictive owner principal/,
    );
  } finally {
    await fs.rm(broadDirectory, { recursive: true, force: true });
  }
});
