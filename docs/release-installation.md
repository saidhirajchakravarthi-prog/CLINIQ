# CLINIQ Release Installation

## Prerequisites

- Node.js 24 or newer.
- npm 11 or newer.
- Windows Build Tools and a Windows SDK if SQLCipher-v4 encrypted database support is required.
- Private database/key directories on a production-approved host.

## Install

```powershell
Set-Location C:\approved\cliniq
npm ci
Copy-Item .env.example .env
```

Do not put secrets in `.env` files stored in source control or browser configuration.

## Build

```powershell
npm run build
npm run lint
```

## Backend

```powershell
npm run server
```

Configure `CLINIQ_DATABASE_PATH`, `CLINIQ_DATABASE_ENCRYPTION`, `CLINIQ_DATABASE_KEY_FILE`, `CLINIQ_BACKUP_KEY`, `CLINIQ_TRUSTED_ORIGINS` and any approved service tokens through deployment secret management.

## Frontend

```powershell
npm run dev
```

In production, serve the `dist` directory behind the approved HTTPS/reverse-proxy configuration.

## Test

Use only the approved isolated test runner:

```powershell
npm test
```

Do not run tests against `data/cliniq.db`.
