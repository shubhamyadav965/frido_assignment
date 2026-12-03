// Browser-side fetch wrapper. Every failure becomes an ApiClientError carrying the
// server's code, message and field errors, so the UI can always say why.
import type { ApiErrorBody } from "./types";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  let response: Response;
  try {
    response = await fetch(path, {
      ...rest,
      headers: json !== undefined ? { "Content-Type": "application/json", ...rest.headers } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiClientError(0, "NETWORK_ERROR", "Could not reach the server. Check your connection and try again.");
  }

  if (response.status === 204) return undefined as T;

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiClientError(response.status, "BAD_RESPONSE", `The server sent an unexpected response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const error = (body as Partial<ApiErrorBody>).error;
    // details is a list of field errors for validation failures, and an object of
    // context (e.g. { from, to, allowed }) for business-rule refusals.
    const details = Array.isArray(error?.details) ? error.details : [];
    const fieldErrors = Object.fromEntries(details.map((d) => [d.field, d.message]));
    throw new ApiClientError(response.status, error?.code ?? "UNKNOWN", error?.message ?? `Request failed (HTTP ${response.status}).`, fieldErrors);
  }
  return body as T;
}

export const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";
