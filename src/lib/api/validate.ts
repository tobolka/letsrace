import type { NextResponse } from "next/server";
import type { z } from "zod";
import { apiError } from "@/lib/api/respond";

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

export const DEFAULT_MAX_JSON_BYTES = 100 * 1024;
const MAX_VALIDATION_ISSUES = 50;

/**
 * Check `input` against `schema`, answering a failure as a 400 whose `error`
 * names every field that was wrong. A rule with no field of its own (a
 * bounding box that is only half there) has an empty path, and its message
 * stands alone.
 */
export function validate<S extends z.ZodType>(schema: S, input: unknown): Parsed<z.output<S>> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  const issues = result.error.issues.slice(0, MAX_VALIDATION_ISSUES).map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  // A message that already opens with its field ("dateFrom must be …") reads as it is.
  const error = issues
    .map((i) => (i.path && !i.message.startsWith(i.path) ? `${i.path}: ${i.message}` : i.message))
    .join("; ");
  return { ok: false, response: apiError(400, error, { issues }) };
}

/**
 * Read a request body up to `maxBytes`, aborting the stream as soon as the cap
 * is exceeded so a single oversized request cannot exhaust Worker memory.
 */
export async function readBoundedBody(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: NextResponse }> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, response: apiError(413, "Request body too large") };
    }
  }
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, response: apiError(413, "Request body too large") };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/**
 * The JSON body of a request, checked. `optional` is for the few callers that
 * have always accepted an empty or unreadable body as "nothing sent".
 */
export async function parseJson<S extends z.ZodType>(
  req: Request,
  schema: S,
  opts: { optional?: boolean; maxBytes?: number } = {},
): Promise<Parsed<z.output<S>>> {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_JSON_BYTES;
  const raw = await readBoundedBody(req, maxBytes);
  if (!raw.ok) return raw;
  const text = new TextDecoder().decode(raw.bytes);
  let body: unknown;
  if (!text.trim()) {
    if (!opts.optional) return { ok: false, response: apiError(400, "Invalid JSON body") };
    body = {};
  } else {
    try {
      body = JSON.parse(text);
    } catch {
      if (!opts.optional) return { ok: false, response: apiError(400, "Invalid JSON body") };
      body = {};
    }
  }
  return validate(schema, body);
}

/**
 * The query string, checked. Every key reaches the schema as a list of its
 * values, so a repeated key (`?levels=a&levels=b`) and a single one read the
 * same way; use `first` / `all` from `@/lib/api/schemas` to unwrap them.
 */
export function parseQuery<S extends z.ZodType>(
  params: URLSearchParams,
  schema: S,
): Parsed<z.output<S>> {
  const input: Record<string, string[]> = {};
  for (const key of new Set(params.keys())) input[key] = params.getAll(key);
  return validate(schema, input);
}
