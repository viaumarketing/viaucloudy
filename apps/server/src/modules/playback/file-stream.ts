import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ErrorCodes } from '@viaucloudy/contracts';
import { AppError, errors } from '../../lib/errors';

/** Direct play of original files with HTTP Range support (RFC 9110 §14). */

/**
 * Disk reads of 1 MiB instead of Node's 64 KiB default: far fewer reads per second for high-bitrate files, which
 * keeps spinning NAS disks streaming sequentially when several people watch at once.
 */
const READ_CHUNK_BYTES = 1024 * 1024;

export type ParsedRange = { start: number; end: number } | 'unsatisfiable' | null;

/**
 * Parses a `Range` header for a file of `size` bytes. Returns null when the header is absent, malformed or uses
 * another unit (→ serve the whole file), 'unsatisfiable' for ranges outside the file (→ 416). Multiple ranges are
 * reduced to the first one (multipart/byteranges is not worth it for video players).
 */
export function parseRange(header: string | undefined, size: number): ParsedRange {
  if (!header) return null;
  const m = /^\s*bytes\s*=\s*(.+)$/i.exec(header);
  if (!m) return null;
  const first = m[1]!.split(',')[0]!.trim();
  const r = /^(\d*)\s*-\s*(\d*)$/.exec(first);
  if (!r || (r[1] === '' && r[2] === '')) return null;
  if (r[1] === '') {
    // Suffix range: the last N bytes.
    const n = Number(r[2]);
    if (n === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(r[1]);
  const end = r[2] === '' ? size - 1 : Math.min(Number(r[2]), size - 1);
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable';
  if (r[2] !== '' && Number(r[2]) < start) return null; // syntactically invalid → ignore the header
  return { start, end };
}

const MIME_BY_CONTAINER: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  ts: 'video/mp2t',
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  ogg: 'video/ogg',
  mpeg: 'video/mpeg',
};

export const mimeForContainer = (container: string): string => MIME_BY_CONTAINER[container] ?? 'application/octet-stream';

/** Sends `file` honouring Range / If-Range; sets Accept-Ranges, ETag, Last-Modified, Content-Range. */
export async function sendFileWithRanges(request: FastifyRequest, reply: FastifyReply, file: string, contentType: string): Promise<FastifyReply> {
  let st;
  try {
    st = await stat(file);
  } catch {
    throw errors.notFound('Media file');
  }
  if (!st.isFile()) throw errors.notFound('Media file');
  const size = st.size;
  const etag = `"${size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const lastModified = st.mtime.toUTCString();
  reply.header('accept-ranges', 'bytes');
  reply.header('etag', etag);
  reply.header('last-modified', lastModified);
  reply.header('cache-control', 'private, max-age=3600');
  reply.type(contentType);

  let range = parseRange(request.headers.range, size);
  const ifRange = request.headers['if-range'];
  // If-Range: only honour the range when the validator still matches (else the client gets the full new file).
  if (range && ifRange && ifRange !== etag && ifRange !== lastModified) range = null;

  if (range === 'unsatisfiable') {
    reply.header('content-range', `bytes */${size}`);
    throw new AppError(416, ErrorCodes.rangeNotSatisfiable, 'Requested range not satisfiable');
  }
  if (range) {
    reply.code(206);
    reply.header('content-range', `bytes ${range.start}-${range.end}/${size}`);
    reply.header('content-length', String(range.end - range.start + 1));
    if (request.method === 'HEAD') return reply.send();
    return reply.send(createReadStream(file, { start: range.start, end: range.end, highWaterMark: READ_CHUNK_BYTES }));
  }
  reply.header('content-length', String(size));
  if (request.method === 'HEAD') return reply.send();
  return reply.send(createReadStream(file, { highWaterMark: READ_CHUNK_BYTES }));
}
