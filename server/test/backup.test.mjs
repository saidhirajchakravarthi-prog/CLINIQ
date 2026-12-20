import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  createEncryptedBackup,
  decryptBackupImage,
  getBackupKey,
  restoreEncryptedBackup,
  restoreEncryptedBackupToEncryptedDatabase,
  verifyEncryptedBackup,
} from '../services/backup.mjs';
import { createDatabase, SQLCIPHER_V4 } from '../database-provider.mjs';

const fixtureKey = crypto.randomBytes(32);

async function createTempDirectory() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'cliniq-backup-test-'));
}

function createFixtureDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE synthetic_fixture (record_id TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO synthetic_fixture VALUES ('fixture-1', 'synthetic-only');
  `);
  return database;
}

test('encrypted backup round-trips and validates the SQLite snapshot', async () => {
  const directory = await createTempDirectory();
  const database = createFixtureDatabase();
  try {
    const backupPath = path.join(directory, 'fixture.cliniq-backup');
    const created = await createEncryptedBackup({
      database,
      outputPath: backupPath,
      key: fixtureKey,
    });
    const encrypted = await fs.readFile(backupPath);
    const image = decryptBackupImage(encrypted, fixtureKey);
    const restoredMemory = new DatabaseSync(':memory:');
    try {
      restoredMemory.deserialize(image);
      assert.equal(
        restoredMemory.prepare('SELECT value FROM synthetic_fixture WHERE record_id = ?')
          .get('fixture-1').value,
        'synthetic-only',
      );
      assert.equal(restoredMemory.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
      restoredMemory.close();
    }

    const verified = await verifyEncryptedBackup({ inputPath: backupPath, key: fixtureKey });
    assert.equal(verified.valid, true);
    assert.equal(verified.sizeBytes, created.sizeBytes);
    assert.notEqual(encrypted.subarray(0, 16).toString('ascii'), 'SQLite format 3\0');
    assert.deepEqual(
      (await fs.readdir(directory)).sort(),
      ['fixture.cliniq-backup'],
      'backup creation must not leave a plaintext snapshot beside the encrypted backup',
    );
    await assert.rejects(
      createEncryptedBackup({ database, outputPath: backupPath, key: fixtureKey }),
      { code: 'EEXIST' },
      'backup creation must not overwrite an existing backup',
    );
  } finally {
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('backup decryption rejects incorrect keys and authentication-tag tampering', async () => {
  const directory = await createTempDirectory();
  const database = createFixtureDatabase();
  try {
    const backupPath = path.join(directory, 'fixture.cliniq-backup');
    await createEncryptedBackup({ database, outputPath: backupPath, key: fixtureKey });
    const encrypted = await fs.readFile(backupPath);
    assert.throws(
      () => decryptBackupImage(encrypted, crypto.randomBytes(32)),
      /authentication or SQLite integrity validation failed/,
    );

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0x01;
    assert.throws(
      () => decryptBackupImage(tampered, fixtureKey),
      /authentication or SQLite integrity validation failed/,
    );
  } finally {
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('restore validates the backup and writes only to a new isolated database', async () => {
  const directory = await createTempDirectory();
  const database = createFixtureDatabase();
  try {
    const backupPath = path.join(directory, 'fixture.cliniq-backup');
    const restorePath = path.join(directory, 'isolated-restore.db');
    await createEncryptedBackup({ database, outputPath: backupPath, key: fixtureKey });
    const restored = await restoreEncryptedBackup({
      inputPath: backupPath,
      outputPath: restorePath,
      key: fixtureKey,
    });
    assert.equal(restored.path, restorePath);

    const restoredDatabase = new DatabaseSync(restorePath, { readOnly: true });
    try {
      assert.equal(
        restoredDatabase.prepare('SELECT value FROM synthetic_fixture').get().value,
        'synthetic-only',
      );
      assert.equal(restoredDatabase.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(restoredDatabase.prepare('PRAGMA foreign_key_check').all().length, 0);
    } finally {
      restoredDatabase.close();
    }

    await assert.rejects(
      restoreEncryptedBackup({ inputPath: backupPath, outputPath: restorePath, key: fixtureKey }),
      { code: 'EEXIST' },
    );
    const sentinelPath = path.join(directory, 'existing.db');
    await fs.writeFile(sentinelPath, 'must remain untouched');
    await assert.rejects(
      restoreEncryptedBackup({ inputPath: backupPath, outputPath: sentinelPath, key: fixtureKey }),
      { code: 'EEXIST' },
    );
    assert.equal(await fs.readFile(sentinelPath, 'utf8'), 'must remain untouched');
  } finally {
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('AES backup restores directly into a verified encrypted database without plaintext files', async () => {
  const directory = await createTempDirectory();
  const backupKey = crypto.randomBytes(32);
  const databaseKey = crypto.randomBytes(32);
  const sourcePath = path.join(directory, 'source-encrypted.db');
  const backupPath = path.join(directory, 'fixture.cliniq-backup');
  const restorePath = path.join(directory, 'restored-encrypted.db');
  let database = createDatabase({
    path: sourcePath,
    encryption: SQLCIPHER_V4,
    key: databaseKey,
  });
  try {
    database.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE parent (id TEXT PRIMARY KEY);
      CREATE TABLE child (
        child_id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_id TEXT NOT NULL REFERENCES parent(id),
        value TEXT NOT NULL
      );
      CREATE TABLE write_log (entry TEXT NOT NULL);
      CREATE INDEX child_parent_idx ON child(parent_id);
      CREATE VIEW child_values AS SELECT value FROM child;
      CREATE TRIGGER child_insert_log AFTER INSERT ON child
      BEGIN INSERT INTO write_log VALUES (NEW.value); END;
      INSERT INTO parent VALUES ('synthetic-parent');
    `);
    database.prepare('INSERT INTO child (parent_id, value) VALUES (?, ?)')
      .run('synthetic-parent', 'synthetic-value');
    database.prepare('INSERT INTO child (parent_id, value) VALUES (?, ?)')
      .run('synthetic-parent', 'deleted-value');
    database.prepare('DELETE FROM child WHERE value = ?').run('deleted-value');

    await createEncryptedBackup({ database, outputPath: backupPath, key: backupKey });
    database.close();
    database = null;

    const restored = await restoreEncryptedBackupToEncryptedDatabase({
      inputPath: backupPath,
      outputPath: restorePath,
      key: backupKey,
      databaseKey,
    });
    assert.equal(restored.path, restorePath);

    const restoredHeader = (await fs.readFile(restorePath)).subarray(0, 16);
    assert.notEqual(restoredHeader.toString('ascii'), 'SQLite format 3\0');
    const reopened = createDatabase({
      path: restorePath,
      encryption: SQLCIPHER_V4,
      key: databaseKey,
    });
    try {
      assert.equal(reopened.pragma('integrity_check', { simple: true }), 'ok');
      assert.equal(reopened.pragma('foreign_key_check').length, 0);
      assert.equal(reopened.prepare('SELECT value FROM child_values').get().value, 'synthetic-value');
      assert.equal(reopened.prepare('SELECT COUNT(*) AS count FROM write_log').get().count, 2);
      assert.equal(
        reopened.prepare('INSERT INTO child (parent_id, value) VALUES (?, ?) RETURNING child_id')
          .get('synthetic-parent', 'next-value').child_id,
        3,
      );
    } finally {
      reopened.close();
    }

    assert.deepEqual((await fs.readdir(directory)).sort(), [
      'fixture.cliniq-backup',
      'restored-encrypted.db',
      'source-encrypted.db',
    ]);
    await assert.rejects(
      restoreEncryptedBackupToEncryptedDatabase({
        inputPath: backupPath,
        outputPath: restorePath,
        key: backupKey,
        databaseKey,
      }),
      { code: 'EEXIST' },
    );
    assert.throws(
      () => createDatabase({
        path: restorePath,
        encryption: SQLCIPHER_V4,
        key: crypto.randomBytes(32),
      }),
      /verify the key and SQLCipher-v4 database configuration/,
    );
  } finally {
    database?.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('backup operations fail closed when key configuration is missing or malformed', async () => {
  const previousKey = process.env.CLINIQ_BACKUP_KEY;
  const directory = await createTempDirectory();
  const database = createFixtureDatabase();
  try {
    delete process.env.CLINIQ_BACKUP_KEY;
    assert.throws(() => getBackupKey(), /CLINIQ_BACKUP_KEY is required/);
    await assert.rejects(
      createEncryptedBackup({
        database,
        outputPath: path.join(directory, 'missing-key.cliniq-backup'),
      }),
      /CLINIQ_BACKUP_KEY is required/,
    );
    assert.throws(() => getBackupKey('not-a-key'), /Base64 for exactly 32 random bytes/);
    process.env.CLINIQ_BACKUP_KEY = 'not-a-key';
    await assert.rejects(
      createEncryptedBackup({
        database,
        outputPath: path.join(directory, 'invalid-key.cliniq-backup'),
      }),
      /Base64 for exactly 32 random bytes/,
    );
    const validKey = crypto.randomBytes(32).toString('base64');
    assert.equal(getBackupKey(validKey).length, 32);
  } finally {
    if (previousKey === undefined) delete process.env.CLINIQ_BACKUP_KEY;
    else process.env.CLINIQ_BACKUP_KEY = previousKey;
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('backup files have restrictive POSIX permissions when supported', {
  skip: process.platform === 'win32',
}, async () => {
  const directory = await createTempDirectory();
  const database = createFixtureDatabase();
  try {
    const backupPath = path.join(directory, 'fixture.cliniq-backup');
    await createEncryptedBackup({ database, outputPath: backupPath, key: fixtureKey });
    const directoryMode = (await fs.stat(directory)).mode & 0o777;
    const fileMode = (await fs.stat(backupPath)).mode & 0o777;
    assert.equal(directoryMode & 0o077, 0);
    assert.equal(fileMode & 0o077, 0);

    const permissiveDirectory = path.join(directory, 'permissive');
    await fs.mkdir(permissiveDirectory, { mode: 0o700 });
    await fs.chmod(permissiveDirectory, 0o755);
    await assert.rejects(
      createEncryptedBackup({
        database,
        outputPath: path.join(permissiveDirectory, 'rejected.cliniq-backup'),
        key: fixtureKey,
      }),
      /permissions must exclude group and other users/,
    );
  } finally {
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
