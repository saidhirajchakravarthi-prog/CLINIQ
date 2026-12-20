import { assertIsolatedTestDatabaseEnvironment } from '../test-isolation.mjs';

function fail(message) {
  console.error(`Test isolation guard: ${message}`);
  process.exit(1);
}

try {
  assertIsolatedTestDatabaseEnvironment();
} catch (error) {
  fail(error.message);
}
