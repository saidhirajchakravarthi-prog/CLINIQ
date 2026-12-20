import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  assertIsolatedTestDatabaseEnvironment,
  cleanupTestRunDirectory,
  createTestRunDirectory,
} from '../test-isolation.mjs';

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const testDirectory = serverDirectory;
const isolationOnly = process.argv.slice(2).length === 1
  && process.argv[2] === '--isolation-only';
if (process.argv.length > 2 && !isolationOnly) {
  throw new Error('Use only the optional --isolation-only argument.');
}
const testRun = createTestRunDirectory();
const databasePath = path.join(testRun.canonicalDirectory, 'cliniq.db');
const keyPath = path.join(testRun.canonicalDirectory, 'database.key');

try {
  fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
  const testEnvironment = {
    ...process.env,
    CLINIQ_DATABASE_PATH: databasePath,
    CLINIQ_DATABASE_ENCRYPTION: 'sqlcipher-v4',
    CLINIQ_DATABASE_KEY_FILE: keyPath,
    CLINIQ_TEST_RUN_DIRECTORY: testRun.canonicalDirectory,
    CLINIQ_TEST_RUN_TOKEN: testRun.ownerToken,
  };
  assertIsolatedTestDatabaseEnvironment(testEnvironment);
  const testFiles = isolationOnly
    ? [path.join(testDirectory, 'test-isolation.test.mjs')]
    : fs.readdirSync(testDirectory)
      .filter((file) => file.endsWith('.test.mjs'))
      .sort()
      .map((file) => path.join(testDirectory, file));

  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(path.join(testDirectory, 'test-isolation-guard.mjs')).href, '--test', ...testFiles],
    {
      cwd: path.resolve(serverDirectory, '..'),
      env: testEnvironment,
      stdio: 'inherit',
    },
  );
  if (result.error) throw result.error;
  process.exitCode = typeof result.status === 'number' ? result.status : 1;
} finally {
  cleanupTestRunDirectory(testRun);
}
