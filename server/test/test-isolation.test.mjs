import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  canonicalizeFilesystemPath,
  liveDatabasePath,
  sameFilesystemPath,
} from '../database-path.mjs';
import {
  cleanupTestRunDirectory,
  createTestRunDirectory,
} from '../test-isolation.mjs';

const guardPath = pathToFileURL(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-isolation-guard.mjs'),
).href;
const databasePathModulePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'database-path.mjs',
);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function runGuard(environment) {
  return spawnSync(
    process.execPath,
    ['--import', guardPath, '-e', 'process.exit(0)'],
    { cwd: projectRoot, env: environment, encoding: 'utf8' },
  );
}

function safeEnvironment(databasePath) {
  return {
    ...process.env,
    CLINIQ_DATABASE_PATH: databasePath,
    CLINIQ_DATABASE_ENCRYPTION: 'sqlcipher-v4',
  };
}

test('test isolation guard rejects missing database configuration', () => {
  const environment = { ...process.env };
  delete environment.CLINIQ_DATABASE_PATH;
  delete environment.CLINIQ_DATABASE_ENCRYPTION;
  delete environment.CLINIQ_DATABASE_KEY_FILE;
  delete environment.CLINIQ_TEST_RUN_DIRECTORY;
  delete environment.CLINIQ_TEST_RUN_TOKEN;
  const result = runGuard(environment);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /CLINIQ_DATABASE_PATH is required/);
});

test('test isolation guard rejects the absolute live database path', () => {
  const result = runGuard(safeEnvironment(liveDatabasePath));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /live data\/cliniq\.db path or a filesystem alias/);
});

test('test isolation guard rejects a relative live database path', () => {
  const relativeLivePath = path.relative(projectRoot, liveDatabasePath);
  const result = runGuard(safeEnvironment(relativeLivePath));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /live data\/cliniq\.db path or a filesystem alias/);
});

test('test isolation guard rejects a file symlink alias to the live database', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cliniq-symlink-check-'));
  const aliasPath = path.join(directory, 'database-alias.db');
  try {
    try {
      fs.symlinkSync(liveDatabasePath, aliasPath, 'file');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
        t.skip(`The host does not permit creating file symlinks (${error.code}).`);
        return;
      }
      throw error;
    }

    assert.ok(sameFilesystemPath(
      canonicalizeFilesystemPath(aliasPath),
      canonicalizeFilesystemPath(liveDatabasePath),
    ));
    const result = runGuard(safeEnvironment(aliasPath));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /live data\/cliniq\.db path or a filesystem alias/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('test isolation guard rejects a directory junction alias to the live database', {
  skip: process.platform !== 'win32' && 'Windows directory junctions are platform-specific.',
}, (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cliniq-junction-check-'));
  const junctionPath = path.join(directory, 'data-alias');
  try {
    try {
      fs.symlinkSync(path.dirname(liveDatabasePath), junctionPath, 'junction');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
        t.skip(`The host does not permit creating directory junctions (${error.code}).`);
        return;
      }
      throw error;
    }

    const aliasPath = path.join(junctionPath, path.basename(liveDatabasePath));
    assert.ok(sameFilesystemPath(
      canonicalizeFilesystemPath(aliasPath),
      canonicalizeFilesystemPath(liveDatabasePath),
    ));
    const result = runGuard(safeEnvironment(aliasPath));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /live data\/cliniq\.db path or a filesystem alias/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('default database-path fallback is refused by the test guard', () => {
  const environment = { ...process.env };
  delete environment.CLINIQ_DATABASE_PATH;
  delete environment.CLINIQ_DATABASE_ENCRYPTION;
  delete environment.CLINIQ_DATABASE_KEY_FILE;
  delete environment.CLINIQ_TEST_RUN_DIRECTORY;
  delete environment.CLINIQ_TEST_RUN_TOKEN;

  const resolverModuleUrl = pathToFileURL(databasePathModulePath).href;
  const resolverResult = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { databasePath } = await import(${JSON.stringify(resolverModuleUrl)}); console.log(databasePath)`,
    ],
    { cwd: projectRoot, env: environment, encoding: 'utf8' },
  );
  assert.equal(resolverResult.status, 0);
  assert.ok(sameFilesystemPath(resolverResult.stdout.trim(), liveDatabasePath));

  const guardResult = runGuard(environment);
  assert.notEqual(guardResult.status, 0);
  assert.match(guardResult.stderr, /CLINIQ_DATABASE_PATH is required/);
});

test('cleanup refuses an unrelated temporary directory', () => {
  const ownedRun = createTestRunDirectory();
  const unrelatedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'cliniq-unrelated-'));
  const sentinelPath = path.join(unrelatedDirectory, 'keep.txt');
  fs.writeFileSync(sentinelPath, 'preserve');
  try {
    assert.throws(
      () => cleanupTestRunDirectory({ ...ownedRun, directory: unrelatedDirectory }),
      /canonical path changed/,
    );
    assert.equal(fs.readFileSync(sentinelPath, 'utf8'), 'preserve');
  } finally {
    cleanupTestRunDirectory(ownedRun);
    fs.rmSync(unrelatedDirectory, { recursive: true, force: true });
  }
});

test('cleanup removes only its owned directory and does not follow an outside junction or symlink', (t) => {
  const ownedRun = createTestRunDirectory();
  const unrelatedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'cliniq-cleanup-outside-'));
  const sentinelPath = path.join(unrelatedDirectory, 'keep.txt');
  const aliasPath = path.join(ownedRun.directory, 'outside-alias');
  fs.writeFileSync(sentinelPath, 'preserve');
  try {
    try {
      fs.symlinkSync(
        unrelatedDirectory,
        aliasPath,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
      t.skip(`The host does not permit creating a directory alias (${error.code}).`);
      return;
    }

    cleanupTestRunDirectory(ownedRun);
    assert.equal(fs.existsSync(ownedRun.directory), false);
    assert.equal(fs.readFileSync(sentinelPath, 'utf8'), 'preserve');
  } finally {
    if (fs.existsSync(ownedRun.directory)) cleanupTestRunDirectory(ownedRun);
    fs.rmSync(unrelatedDirectory, { recursive: true, force: true });
  }
});
