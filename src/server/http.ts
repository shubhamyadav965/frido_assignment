import "server-only";
import { z } from "zod";

// Every error response has the same machine-readable shape:
//   { "error": { "code": "ILLEGAL_TRANSITION", "message": "...", "details": ... } }
export type ErrorCode =
  | "INVALID_JSON"
  | "INVALID_QUERY"
  | "VALIDATION_FAILED"
  | "NOT_FOUND"
  | "METHOD_NOT_ALLOWED"
  | "ILLEGAL_TRANSITION"
  | "DUPLICATE_LIVE_REQUEST"
  | "REQUEST_LOCKED"
  | "NOT_REMOVABLE"
  | "INTERNAL_ERROR";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (reference: string) =>
  new ApiError(404, "NOT_FOUND", `Return request ${reference} was not found`);

export type FieldError = { field: string; message: string };

function fieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: i.message }));
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
}

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(422, "VALIDATION_FAILED", "Some fields are invalid", fieldErrors(result.error));
  }
  return result.data;
}

export function parseQuery<T extends z.ZodType>(schema: T, params: URLSearchParams): z.output<T> {
  const result = schema.safeParse(Object.fromEntries(params));
  if (!result.success) {
    throw new ApiError(400, "INVALID_QUERY", "Some query parameters are invalid", fieldErrors(result.error));
  }
  return result.data;
}

function errorResponse(err: ApiError): Response {
  const body = { error: { code: err.code, message: err.message, ...(err.details !== undefined && { details: err.details }) } };
  return Response.json(body, { status: err.status });
}

// Postgres errors that mean a business rule was hit by a concurrent request that
// slipped past the application check. Map them to the same responses.
function fromDatabaseError(err: unknown): ApiError | null {
  if (typeof err !== "object" || err === null || !("code" in err)) return null;
  const { code, constraint } = err as { code?: string; constraint?: string };
  if (code === "23505" && constraint === "one_live_request_per_order_item") {
    return new ApiError(409, "DUPLICATE_LIVE_REQUEST", "This order and item already have a live return request");
  }
  return null;
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Method = (typeof METHODS)[number];

// Declares a route's handlers once. Each is wrapped by handle(); every method the
// route does not support answers 405 with an Allow header and the standard body.
export function routes<C>(handlers: Partial<Record<Method, Handler<C>>>): Record<Method, Handler<C>> {
  const allow = METHODS.filter((m) => handlers[m]).join(", ");
  const notAllowed: Handler<C> = async (request) =>
    Response.json(
      { error: { code: "METHOD_NOT_ALLOWED", message: `${request.method} is not supported here. Allowed: ${allow}.` } },
      { status: 405, headers: { Allow: allow } },
    );
  return Object.fromEntries(METHODS.map((m) => [m, handlers[m] ? handle(handlers[m]) : notAllowed])) as Record<Method, Handler<C>>;
}

// Wraps a route handler so that anticipated failures become honest status codes
// with the standard error body, and only genuine bugs become a 500.
function handle<C>(fn: Handler<C>): Handler<C> {
  return async (request, context) => {
    try {
      return await fn(request, context);
    } catch (err) {
      if (err instanceof ApiError) return errorResponse(err);
      const mapped = fromDatabaseError(err);
      if (mapped) return errorResponse(mapped);
      console.error(err);
      return errorResponse(new ApiError(500, "INTERNAL_ERROR", "Something went wrong on our side. Please try again."));
    }
  };
}
