import { createServer } from 'node:http';
import { handleApiRequest } from './api.mjs';
import { closeDatabase } from './db.mjs';

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
const maxBodyBytes = 1024 * 1024;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

async function readJsonBody(request) {
  if (!['POST', 'PUT', 'PATCH'].includes(request.method || '')) return null;
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > maxBodyBytes) {
      const error = new Error('Request body exceeds the 1 MB limit.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (totalBytes === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Request body must contain valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

const server = createServer(async (request, response) => {
  let result;
  try {
    const body = await readJsonBody(request);
    result = await handleApiRequest(
      new URL(request.url || '/', 'http://localhost'),
      request.method || 'GET',
      body,
      { ...request.headers, 'x-client-ip': request.socket.remoteAddress || 'unknown' },
    );
  } catch (error) {
    result = {
      status: error.statusCode || 500,
      data: {
        error: error.statusCode ? error.message : 'The request could not be completed.',
      },
    };
    if (!error.statusCode) console.error('HTTP request error:', error.message);
  }

  response.writeHead(result.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    ...result.headers,
  });
  response.end(JSON.stringify(result.data));
});

server.on('error', (error) => {
  console.error('CLINIQ API server failed:', error.message);
  closeDatabase();
  process.exitCode = 1;
});

let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(() => closeDatabase());
  });
}

server.listen(port, host, () => {
  const databaseMode = process.env.CLINIQ_DATABASE_ENCRYPTION || 'sqlite';
  const trustedOriginsConfigured = Boolean(process.env.CLINIQ_TRUSTED_ORIGINS?.trim());
  console.log(JSON.stringify({
    event: 'server_started',
    host,
    port,
    databaseMode,
    trustedOriginsConfigured,
  }));
});