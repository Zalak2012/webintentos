import type { ApiErrorResponse, ApiSuccessResponse } from '../types';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function jsonResponse(
  payload: unknown,
  status: number,
  corsHeaders: Headers,
): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('X-Content-Type-Options', 'nosniff');

  return new Response(JSON.stringify(payload), {
    status,
    headers,
  });
}

export function jsonSuccess<T>(
  data: T,
  status = 200,
  corsHeaders = new Headers(),
): Response {
  const body: ApiSuccessResponse<T> = { ok: true, data };
  return jsonResponse(body, status, corsHeaders);
}

export function jsonError(
  code: string,
  message: string,
  status: number,
  corsHeaders = new Headers(),
  details?: unknown,
): Response {
  const body: ApiErrorResponse = {
    ok: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return jsonResponse(body, status, corsHeaders);
}
