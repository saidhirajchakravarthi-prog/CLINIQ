import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));

export function canonicalizeFilesystemPath(inputPath) {
  if (typeof inputPath !== 'string' || !inputPath) {
    throw new TypeError('A non-empty filesystem path is required.');
  }

  let candidate = path.resolve(inputPath);
  const missingSegments = [];
  while (true) {
    try {
      const existingCanonicalPath = fs.realpathSync.native(candidate);
      return path.resolve(existingCanonicalPath, ...missingSegments.reverse());
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
        throw new Error('The filesystem path could not be canonicalized.', { cause: error });
      }

      const parent = path.dirname(candidate);
      if (parent === candidate) {
        throw new Error('The filesystem path could not be canonicalized.', { cause: error });
      }
      missingSegments.push(path.basename(candidate));
      candidate = parent;
    }
  }
}

function comparablePath(inputPath) {
  let normalized = path.resolve(inputPath);
  if (process.platform === 'win32') {
    if (normalized.slice(0, 8).toLowerCase() === '\\\\?\\unc\\') {
      normalized = `\\\\${normalized.slice(8)}`;
    } else if (normalized.startsWith('\\\\?\\')) {
      normalized = normalized.slice(4);
    }
    return path.win32.normalize(normalized).toLowerCase();
  }
  return path.normalize(normalized);
}

export function sameFilesystemPath(leftPath, rightPath) {
  return comparablePath(leftPath) === comparablePath(rightPath);
}

export function isPathWithin(parentPath, candidatePath) {
  const parent = comparablePath(parentPath);
  const candidate = comparablePath(candidatePath);
  const relative = path.relative(parent, candidate);
  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  );
}

function sameFileIdentity(candidatePath, referencePath) {
  let candidate;
  let reference;
  try {
    candidate = fs.statSync(candidatePath);
    reference = fs.statSync(referencePath);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw new Error('The configured database path identity could not be checked.', { cause: error });
  }
  return candidate.ino !== 0
    && reference.ino !== 0
    && candidate.dev === reference.dev
    && candidate.ino === reference.ino;
}

export const dataDirectory = canonicalizeFilesystemPath(
  path.resolve(serverDirectory, '..', 'data'),
);
export const liveDatabasePath = path.join(dataDirectory, 'cliniq.db');
export const canonicalLiveDatabasePath = canonicalizeFilesystemPath(liveDatabasePath);

export function assertNotLiveDatabasePath(candidatePath) {
  const canonicalCandidate = canonicalizeFilesystemPath(candidatePath);
  if (
    sameFilesystemPath(canonicalCandidate, canonicalLiveDatabasePath)
    || sameFileIdentity(candidatePath, liveDatabasePath)
  ) {
    throw new Error('Tests cannot use the live data/cliniq.db path or a filesystem alias.');
  }
  return canonicalCandidate;
}

export const databasePath = canonicalizeFilesystemPath(
  process.env.CLINIQ_DATABASE_PATH || liveDatabasePath,
);
