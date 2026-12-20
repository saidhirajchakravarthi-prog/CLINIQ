import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase, getDatabaseConfiguration } from './database-provider.mjs';
import { compareMigrationDatabases } from './services/migration.mjs';

function parsePathArgs(args) {
  const sourceIndex = args.indexOf('--source');
  const destinationIndex = args.indexOf('--destination');
  if (sourceIndex < 0 || destinationIndex < 0
    || sourceIndex + 1 >= args.length || destinationIndex + 1 >= args.length) {
    throw new Error('Usage: migration-preflight-cli.mjs --source <new-copy> --destination <encrypted-copy>');
  }
  return {
    sourcePath: path.resolve(args[sourceIndex + 1]),
    destinationPath: path.resolve(args[destinationIndex + 1]),
  };
}

async function main() {
  const { sourcePath, destinationPath } = parsePathArgs(process.argv.slice(2));
  const workspaceLiveDatabase = path.resolve(process.cwd(), 'data', 'cliniq.db');
  if (sourcePath === workspaceLiveDatabase || destinationPath === workspaceLiveDatabase) {
    throw new Error('Migration preflight refuses the live database path.');
  }
  if (!fs.existsSync(sourcePath) || !fs.existsSync(destinationPath)) {
    throw new Error('Both isolated source and destination databases must exist.');
  }

  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const configuration = getDatabaseConfiguration();
  let destination;
  try {
    destination = createDatabase({
      path: destinationPath,
      ...configuration,
      readOnly: true,
      fileMustExist: true,
    });
    const result = compareMigrationDatabases(source, destination);
    console.log(`Migration preflight passed: ${result.tableCount} tables, ${result.rowCount} rows, ${result.migrationCount} migrations, ${result.auditEvents} audit events.`);
  } finally {
    destination?.close();
    source.close();
    configuration.key?.fill(0);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
