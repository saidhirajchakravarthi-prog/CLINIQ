import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertNotLiveDatabasePath,
  canonicalizeFilesystemPath,
  isPathWithin,
  sameFilesystemPath,
} from './database-path.mjs';

const OWNER_MARKER = '.cliniq-test-run-owner';
const RUN_DIRECTORY_PREFIX = 'cliniq-test-';

function isReparsePoint(stat) {
  if (stat.isSymbolicLink()) return true;
  if (process.platform !== 'win32') return false;
  if (typeof stat.attributes === 'number') return (stat.attributes & 0x400) !== 0;
  if (typeof stat.attributes === 'bigint') return (stat.attributes & 0x400n) !== 0n;
  return false;
}

function sameDirectoryIdentity(left, right) {
  return left.ino !== 0
    && right.ino !== 0
    && left.dev === right.dev
    && left.ino === right.ino;
}

export function createTestRunDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), RUN_DIRECTORY_PREFIX));
  try {
    if (process.platform !== 'win32') fs.chmodSync(directory, 0o700);
    const canonicalDirectory = canonicalizeFilesystemPath(directory);
    const ownerToken = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(path.join(directory, OWNER_MARKER), ownerToken, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    const identity = fs.statSync(directory);
    return {
      directory,
      canonicalDirectory,
      ownerToken,
      device: identity.dev,
      inode: identity.ino,
    };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function cleanupTestRunDirectory(run) {
  if (!run?.directory || !run?.canonicalDirectory || !run?.ownerToken) {
    throw new Error('Test-run cleanup requires its ownership record.');
  }

  const currentCanonicalDirectory = canonicalizeFilesystemPath(run.directory);
  if (!sameFilesystemPath(currentCanonicalDirectory, run.canonicalDirectory)) {
    throw new Error('Refusing to clean a test directory whose canonical path changed.');
  }

  const directoryStat = fs.lstatSync(run.directory);
  if (!directoryStat.isDirectory() || isReparsePoint(directoryStat)) {
    throw new Error('Refusing to clean a test directory that is not an owned regular directory.');
  }
  const expectedIdentity = { dev: run.device, ino: run.inode };
  if (!sameDirectoryIdentity(directoryStat, expectedIdentity)) {
    throw new Error('Refusing to clean a test directory with a different filesystem identity.');
  }

  const markerPath = path.join(run.directory, OWNER_MARKER);
  const markerStat = fs.lstatSync(markerPath);
  if (!markerStat.isFile() || isReparsePoint(markerStat)) {
    throw new Error('Refusing to clean a test directory without its regular ownership marker.');
  }
  if (fs.readFileSync(markerPath, 'utf8') !== run.ownerToken) {
    throw new Error('Refusing to clean a test directory with a mismatched ownership marker.');
  }

  fs.rmSync(run.directory, { recursive: true });
}

export function assertIsolatedTestDatabaseEnvironment(environment = process.env) {
  const configuredDatabasePath = environment.CLINIQ_DATABASE_PATH;
  if (!configuredDatabasePath) {
    throw new Error('CLINIQ_DATABASE_PATH is required; refusing the default database path.');
  }

  const canonicalDatabasePath = assertNotLiveDatabasePath(configuredDatabasePath);
  if (environment.CLINIQ_DATABASE_ENCRYPTION !== 'sqlcipher-v4') {
    throw new Error('Tests must explicitly select sqlcipher-v4 encryption.');
  }
  if (!environment.CLINIQ_DATABASE_KEY_FILE) {
    throw new Error('CLINIQ_DATABASE_KEY_FILE is required for tests.');
  }

  const configuredRunDirectory = environment.CLINIQ_TEST_RUN_DIRECTORY;
  const ownerToken = environment.CLINIQ_TEST_RUN_TOKEN;
  if (!configuredRunDirectory || !ownerToken) {
    throw new Error('Tests must run inside a runner-owned temporary directory.');
  }
  if (!/^[a-f0-9]{64}$/.test(ownerToken)) {
    throw new Error('The test-run ownership token is invalid.');
  }

  const canonicalRunDirectory = canonicalizeFilesystemPath(configuredRunDirectory);
  const canonicalTempDirectory = canonicalizeFilesystemPath(os.tmpdir());
  const runDirectoryStat = fs.lstatSync(configuredRunDirectory);
  if (
    !runDirectoryStat.isDirectory()
    || isReparsePoint(runDirectoryStat)
    || !path.basename(canonicalRunDirectory).toLowerCase().startsWith(RUN_DIRECTORY_PREFIX)
    || !isPathWithin(canonicalTempDirectory, canonicalRunDirectory)
    || sameFilesystemPath(canonicalTempDirectory, canonicalRunDirectory)
  ) {
    throw new Error('The test-run directory must be a unique directory under the system temp directory.');
  }

  const markerPath = path.join(canonicalRunDirectory, OWNER_MARKER);
  const markerStat = fs.lstatSync(markerPath);
  if (!markerStat.isFile() || isReparsePoint(markerStat)
    || fs.readFileSync(markerPath, 'utf8') !== ownerToken) {
    throw new Error('The test-run directory ownership marker is invalid.');
  }

  const expectedDatabasePath = canonicalizeFilesystemPath(
    path.join(canonicalRunDirectory, 'cliniq.db'),
  );
  if (!sameFilesystemPath(canonicalDatabasePath, expectedDatabasePath)) {
    throw new Error('The test database must be the database inside its runner-owned directory.');
  }

  const keyPath = canonicalizeFilesystemPath(environment.CLINIQ_DATABASE_KEY_FILE);
  const expectedKeyPath = canonicalizeFilesystemPath(
    path.join(canonicalRunDirectory, 'database.key'),
  );
  if (!sameFilesystemPath(keyPath, expectedKeyPath)) {
    throw new Error('The test database key must be inside its runner-owned directory.');
  }

  const keyStat = fs.lstatSync(environment.CLINIQ_DATABASE_KEY_FILE);
  if (!keyStat.isFile() || isReparsePoint(keyStat)) {
    throw new Error('The test database key must be a regular file, not a filesystem alias.');
  }
  if (process.platform !== 'win32' && (keyStat.mode & 0o077) !== 0) {
    throw new Error('The test database key file must have restrictive permissions.');
  }

  return canonicalDatabasePath;
}
