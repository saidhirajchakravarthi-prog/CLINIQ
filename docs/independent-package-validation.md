# CLINIQ Independent Package Validation

## Independent extraction

A final release ZIP was extracted into a unique system-temp directory.

## Required-file check

Passed:

- `index.html`
- `package.json`
- `package-lock.json`
- `vite.config.ts`
- `tsconfig.json`
- `tsconfig.app.json`
- `tsconfig.node.json`
- `src/`
- `server/`
- `public/`
- `dist/`
- `docs/`
- `server/migrations/`
- `server/test/`

## Independent installation

`npm ci` passed and installed 96 packages with 0 vulnerabilities.

## Independent build

`npm run build` passed with 2790 modules transformed.

## Independent lint

`npm run lint` passed with source/server/script scope and no warnings.

## Independent tests

The isolated test runner could not start SQLCipher-v4 tests in this Windows environment because `better-sqlite3-multiple-ciphers` was unavailable and the native package requires Visual Studio C++ tools and a Windows SDK.

This is a platform/toolchain prerequisite. The independent package is build/installable, but SQLCipher test execution is not verified in this independent environment.

## Package scan

The package contains no:

- SQLite database file
- encryption key file
- backup file
- private demo credential
- `.env` secret file
- private absolute source path
- demo-only setup/reset scripts

Only `.env.example` is included.
