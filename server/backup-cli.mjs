import path from 'node:path';
import { databasePath } from './database-path.mjs';
import { createDatabase, getDatabaseConfiguration } from './database-provider.mjs';
import {
  createEncryptedBackup,
  getBackupKey,
  restoreEncryptedBackup,
  restoreEncryptedBackupToEncryptedDatabase,
  verifyEncryptedBackup,
} from './services/backup.mjs';

function parseOptions(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (!['--input', '--output'].includes(name) || options[name]) {
      throw new Error('Use only --input and --output, each with one path value.');
    }
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${name} requires a path.`);
    options[name] = value;
    index += 1;
  }
  return options;
}

async function main() {
  const [operation, ...args] = process.argv.slice(2);
  const options = parseOptions(args);

  if (operation === 'create' && options['--output'] && !options['--input']) {
    const configuration = getDatabaseConfiguration();
    const key = getBackupKey();
    let database;
    try {
      database = createDatabase({
        path: databasePath,
        ...configuration,
        readOnly: true,
        fileMustExist: true,
      });
      const backup = await createEncryptedBackup({
        database,
        outputPath: options['--output'],
        key,
      });
      console.log(`Encrypted backup created (${backup.sizeBytes} bytes).`);
    } finally {
      database?.close();
      configuration.key?.fill(0);
      key.fill(0);
    }
    return;
  }

  if (operation === 'verify' && options['--input'] && !options['--output']) {
    const key = getBackupKey();
    try {
      const result = await verifyEncryptedBackup({ inputPath: options['--input'], key });
      console.log(`Backup verified (SQLite integrity valid; ${result.sizeBytes} encrypted bytes).`);
    } finally {
      key.fill(0);
    }
    return;
  }

  if (operation === 'restore' && options['--input'] && options['--output']) {
    if (path.resolve(options['--output']) === path.resolve(databasePath)) {
      throw new Error('Restore must target a new path and cannot replace the live database.');
    }
    const configuration = getDatabaseConfiguration();
    const key = getBackupKey();
    if (configuration.encryption === 'sqlcipher-v4') {
      try {
        const result = await restoreEncryptedBackupToEncryptedDatabase({
          inputPath: options['--input'],
          outputPath: options['--output'],
          key,
          databaseKey: configuration.key,
        });
        console.log(`Verified backup restored to an encrypted database (${result.sizeBytes} backup bytes).`);
      } finally {
        configuration.key.fill(0);
        key.fill(0);
      }
    } else {
      try {
        const result = await restoreEncryptedBackup({
          inputPath: options['--input'],
          outputPath: options['--output'],
          key,
        });
        console.log(`Verified backup restored to a new database (${result.sizeBytes} bytes).`);
      } finally {
        key.fill(0);
      }
    }
    return;
  }

  throw new Error(
    'Usage: backup-cli.mjs create --output <path> | verify --input <path> | restore --input <path> --output <new-path>',
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
