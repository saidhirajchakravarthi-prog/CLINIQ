import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createDatabase,
  createDatabaseFromImage,
  SQLCIPHER_V4,
  validateWindowsAcl,
} from '../database-provider.mjs';

const FORMAT_MAGIC = Buffer.from('CLINIQ-ENC-BACKUP-v1\n', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');

function resolveKey(key) {
  if (key === undefined) return getBackupKey();
  if (Buffer.isBuffer(key) && key.length === 32) return key;
  if (typeof key === 'string') return parseBackupKey(key);
  throw new TypeError('Backup key must be a 32-byte Buffer or Base64 string.');
}

function asDatabaseImage(image) {
  if (Buffer.isBuffer(image)) return image;
  if (image instanceof Uint8Array) {
    return Buffer.from(image.buffer, image.byteOffset, image.byteLength);
  }
  throw new Error('Backup payload is not a SQLite database image.');
}

export function parseBackupKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new Error('CLINIQ_BACKUP_KEY must be Base64 for exactly 32 random bytes.');
  }
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('CLINIQ_BACKUP_KEY must be Base64 for exactly 32 random bytes.');
  }
  return key;
}

export function getBackupKey(value = process.env.CLINIQ_BACKUP_KEY) {
  if (value === undefined || value === '') {
    throw new Error('CLINIQ_BACKUP_KEY is required for backup and restore operations.');
  }
  return parseBackupKey(value);
}

function validateDatabaseImage(image) {
  image = asDatabaseImage(image);
  if (!Buffer.isBuffer(image) || image.length < 100 || !image.subarray(0, 16).equals(SQLITE_HEADER)) {
    throw new Error('Backup payload is not a SQLite database image.');
  }

  const database = new DatabaseSync(':memory:');
  try {
    database.deserialize(image);
    const integrity = database.prepare('PRAGMA integrity_check').get()?.integrity_check;
    if (integrity !== 'ok') throw new Error('SQLite integrity check failed.');
    const foreignKeyViolations = database.prepare('PRAGMA foreign_key_check').all();
    if (foreignKeyViolations.length > 0) throw new Error('SQLite foreign-key check failed.');
  } finally {
    database.close();
  }
}

function encryptDatabaseImage(image, key) {
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(FORMAT_MAGIC);
  const ciphertext = Buffer.concat([cipher.update(image), cipher.final()]);
  return Buffer.concat([FORMAT_MAGIC, nonce, cipher.getAuthTag(), ciphertext]);
}

export function decryptBackupImage(encryptedBackup, key) {
  const resolvedKey = resolveKey(key);
  const headerLength = FORMAT_MAGIC.length + NONCE_BYTES + TAG_BYTES;
  if (
    !Buffer.isBuffer(encryptedBackup)
    || encryptedBackup.length <= headerLength
    || !encryptedBackup.subarray(0, FORMAT_MAGIC.length).equals(FORMAT_MAGIC)
  ) {
    throw new Error('Encrypted backup format is invalid.');
  }

  const nonceStart = FORMAT_MAGIC.length;
  const tagStart = nonceStart + NONCE_BYTES;
  const ciphertextStart = tagStart + TAG_BYTES;
  const nonce = encryptedBackup.subarray(nonceStart, tagStart);
  const tag = encryptedBackup.subarray(tagStart, ciphertextStart);
  const ciphertext = encryptedBackup.subarray(ciphertextStart);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', resolvedKey, nonce);
    decipher.setAAD(FORMAT_MAGIC);
    decipher.setAuthTag(tag);
    const image = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    validateDatabaseImage(image);
    return image;
  } catch {
    throw new Error('Backup authentication or SQLite integrity validation failed.');
  }
}

async function ensurePrivateDirectory(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    if (process.env.NODE_ENV === 'production'
      || process.env.CLINIQ_DATABASE_REQUIRE_PRIVATE_ACL === '1') {
      validateWindowsAcl(directory, { strict: true });
    }
    return;
  }
  const stat = await fs.stat(directory);
  if (
    (stat.mode & 0o077) !== 0
    || (typeof process.getuid === 'function' && stat.uid !== process.getuid())
  ) {
    throw new Error('Backup directory permissions must exclude group and other users.');
  }
}

async function writeNewPrivateFile(filePath, contents) {
  const resolvedPath = path.resolve(filePath);
  await ensurePrivateDirectory(path.dirname(resolvedPath));
  const handle = await fs.open(resolvedPath, 'wx', 0o600);
  let writeError = null;
  try {
    await handle.writeFile(contents);
    if (process.platform !== 'win32') await handle.chmod(0o600);
    await handle.sync();
  } catch (error) {
    writeError = error;
  }
  try {
    await handle.close();
  } catch (error) {
    writeError ||= error;
  }
  if (writeError) {
    await fs.rm(resolvedPath, { force: true });
    throw writeError;
  }
  return resolvedPath;
}

export async function createEncryptedBackup({ database, outputPath, key }) {
  if (!database || typeof database.serialize !== 'function') {
    throw new TypeError('An open SQLite database is required to create a backup.');
  }
  if (typeof outputPath !== 'string' || !outputPath) {
    throw new TypeError('An output path is required for the encrypted backup.');
  }
  const resolvedKey = resolveKey(key);
  const image = asDatabaseImage(database.serialize());
  validateDatabaseImage(image);
  const encrypted = encryptDatabaseImage(image, resolvedKey);
  const resolvedPath = await writeNewPrivateFile(outputPath, encrypted);
  return { path: resolvedPath, sizeBytes: encrypted.length };
}

export async function verifyEncryptedBackup({ inputPath, key }) {
  if (typeof inputPath !== 'string' || !inputPath) {
    throw new TypeError('An input path is required to verify the encrypted backup.');
  }
  const encrypted = await fs.readFile(inputPath);
  const image = decryptBackupImage(encrypted, key);
  return { valid: true, sizeBytes: encrypted.length, databaseBytes: image.length };
}

export async function restoreEncryptedBackup({ inputPath, outputPath, key }) {
  if (typeof inputPath !== 'string' || !inputPath) {
    throw new TypeError('An input path is required to restore the encrypted backup.');
  }
  if (typeof outputPath !== 'string' || !outputPath) {
    throw new TypeError('A new output path is required for restore.');
  }
  const encrypted = await fs.readFile(inputPath);
  const image = decryptBackupImage(encrypted, key);
  const restoredPath = await writeNewPrivateFile(outputPath, image);
  return { path: restoredPath, sizeBytes: image.length };
}

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function assertDatabaseImageCopies(source, destination) {
  const sourceTables = source.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all();
  for (const { name } of sourceTables) {
    const quotedName = quoteIdentifier(name);
    const sourceCount = source.prepare(`SELECT COUNT(*) AS count FROM ${quotedName}`).get().count;
    const destinationCount = destination
      .prepare(`SELECT COUNT(*) AS count FROM ${quotedName}`).get().count;
    if (sourceCount !== destinationCount) {
      throw new Error('Encrypted restore table-count verification failed.');
    }
  }
}

function copyDatabaseImage(source, destination) {
  const objects = source.prepare(`
    SELECT type, name, sql FROM sqlite_master
    WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
    ORDER BY CASE type
      WHEN 'table' THEN 0
      WHEN 'index' THEN 1
      WHEN 'view' THEN 2
      WHEN 'trigger' THEN 3
      ELSE 4
    END, name
  `).all();
  const tables = objects.filter((object) => object.type === 'table');
  const schemaObjects = objects.filter((object) => object.type !== 'table');
  const sourceSequence = source.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'
  `).get();
  const sourceUserVersion = source.pragma('user_version', { simple: true });
  const sourceApplicationId = source.pragma('application_id', { simple: true });

  destination.pragma('foreign_keys = OFF');
  const copy = destination.transaction(() => {
    for (const table of tables) destination.exec(table.sql);

    for (const { name } of tables) {
      const quotedName = quoteIdentifier(name);
      const columns = source.prepare(`PRAGMA table_info(${quotedName})`)
        .all()
        .map((column) => column.name);
      if (columns.length === 0) continue;

      const selectedColumns = columns.map(quoteIdentifier).join(', ');
      const placeholders = columns.map(() => '?').join(', ');
      const rows = source.prepare(`SELECT ${selectedColumns} FROM ${quotedName}`).iterate();
      const insert = destination.prepare(
        `INSERT INTO ${quotedName} (${selectedColumns}) VALUES (${placeholders})`,
      );
      for (const row of rows) insert.run(...columns.map((column) => row[column]));
    }

    if (sourceSequence) {
      destination.prepare('DELETE FROM sqlite_sequence').run();
      const insertSequence = destination.prepare(
        'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)',
      );
      for (const row of source.prepare('SELECT name, seq FROM sqlite_sequence').all()) {
        insertSequence.run(row.name, row.seq);
      }
    }

    for (const object of schemaObjects) destination.exec(object.sql);
    destination.pragma(`user_version = ${Number(sourceUserVersion) || 0}`);
    destination.pragma(`application_id = ${Number(sourceApplicationId) || 0}`);
  });
  copy();
  destination.pragma('foreign_keys = ON');
  if (destination.pragma('integrity_check', { simple: true }) !== 'ok') {
    throw new Error('Encrypted restore SQLite integrity check failed.');
  }
  if (destination.pragma('foreign_key_check').length > 0) {
    throw new Error('Encrypted restore foreign-key check failed.');
  }
  assertDatabaseImageCopies(source, destination);
}

export async function restoreEncryptedBackupToEncryptedDatabase({
  inputPath,
  outputPath,
  key,
  databaseKey,
}) {
  if (typeof inputPath !== 'string' || !inputPath) {
    throw new TypeError('An input path is required to restore the encrypted backup.');
  }
  if (typeof outputPath !== 'string' || !outputPath) {
    throw new TypeError('A new output path is required for encrypted restore.');
  }
  if (!Buffer.isBuffer(databaseKey) || databaseKey.length !== 32) {
    throw new TypeError('A 32-byte database encryption key is required for encrypted restore.');
  }

  const encrypted = await fs.readFile(inputPath);
  const image = decryptBackupImage(encrypted, key);
  const destinationPath = path.resolve(outputPath);
  const directory = path.dirname(destinationPath);
  await ensurePrivateDirectory(directory);

  try {
    await fs.lstat(destinationPath);
    const error = new Error('Encrypted restore destination already exists.');
    error.code = 'EEXIST';
    throw error;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const stagingPath = path.join(
    directory,
    `.${path.basename(destinationPath)}.${process.pid}.${crypto.randomBytes(12).toString('hex')}.partial`,
  );
  const reservation = await fs.open(stagingPath, 'wx', 0o600);
  await reservation.close();
  if (process.platform !== 'win32') await fs.chmod(stagingPath, 0o600);

  let source;
  let destination;
  let published = false;
  try {
    source = createDatabaseFromImage(image);
    destination = createDatabase({
      path: stagingPath,
      encryption: SQLCIPHER_V4,
      key: databaseKey,
    });
    copyDatabaseImage(source, destination);
    destination.close();
    destination = null;
    source.close();
    source = null;
    const reopened = createDatabase({
      path: stagingPath,
      encryption: SQLCIPHER_V4,
      key: databaseKey,
      readOnly: true,
      fileMustExist: true,
    });
    reopened.close();

    const file = await fs.open(stagingPath, 'r');
    let header;
    try {
      header = Buffer.alloc(SQLITE_HEADER.length);
      await file.read(header, 0, header.length, 0);
    } finally {
      await file.close();
    }
    if (header.equals(SQLITE_HEADER)) {
      throw new Error('Encrypted restore output unexpectedly has a plaintext SQLite header.');
    }

    try {
      await fs.link(stagingPath, destinationPath);
      published = true;
      await fs.unlink(stagingPath);
    } catch (publishError) {
      if (
        published
        || process.platform !== 'win32'
        || !['EPERM', 'ENOTSUP', 'EACCES'].includes(publishError.code)
      ) {
        throw publishError;
      }
      // On Windows hosts/sandboxes that block hard-link creation, reserve the new
      // destination exclusively with 'wx' before atomically renaming the verified file.
      const destinationReservation = await fs.open(destinationPath, 'wx', 0o600);
      await destinationReservation.close();
      published = true;
      await fs.rename(stagingPath, destinationPath);
    }
    return { path: destinationPath, sizeBytes: encrypted.length };
  } catch (error) {
    if (destination) destination.close();
    if (source) source.close();
    if (published) await fs.rm(destinationPath, { force: true });
    await fs.rm(stagingPath, { force: true });
    await fs.rm(`${stagingPath}-wal`, { force: true });
    await fs.rm(`${stagingPath}-shm`, { force: true });
    throw error;
  }
}
