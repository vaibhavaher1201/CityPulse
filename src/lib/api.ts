import { NextResponse } from "next/server";
import { ZodError, type ZodTypeAny, type output } from "zod";

/** RFC 7807-ish error body, so the web client and the Android app parse the same shape. */
export function problem(status: number, title: string, detail?: string, extra?: Record<string, unknown>) {
  return NextResponse.json(
    { type: "about:blank", title, status, ...(detail ? { detail } : {}), ...extra },
    { status, headers: { "content-type": "application/problem+json" } },
  );
}

export const badRequest = (detail?: string, extra?: Record<string, unknown>) =>
  problem(400, "Bad Request", detail, extra);
export const unauthorized = (detail = "Sign in to continue.") => problem(401, "Unauthorized", detail);
export const forbidden = (detail = "You do not have access to this resource.") =>
  problem(403, "Forbidden", detail);
export const notFound = (detail = "Not found.") => problem(404, "Not Found", detail);
export const tooManyRequests = (detail: string, retryAfterSeconds?: number) =>
  problem(429, "Too Many Requests", detail, { retryAfterSeconds });
export const serverError = (detail = "Something went wrong.") =>
  problem(500, "Internal Server Error", detail);

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

/**
 * Parse and validate a JSON body, returning a typed value or a 400 response.
 *
 * Generic over the schema rather than over a value type, so `z.output` is used —
 * fields carrying `.default()` come back as required, which is what the handlers
 * downstream expect.
 */
export async function parseBody<S extends ZodTypeAny>(
  req: Request,
  schema: S,
): Promise<{ ok: true; data: output<S> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: badRequest("Request body must be valid JSON.") };
  }

  try {
    return { ok: true, data: schema.parse(raw) };
  } catch (err) {
    if (err instanceof ZodError) {
      return {
        ok: false,
        response: badRequest("Validation failed.", {
          errors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
        }),
      };
    }
    return { ok: false, response: badRequest("Could not read request body.") };
  }
}
