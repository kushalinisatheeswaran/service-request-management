export type UserRole = "INTAKE" | "COORDINATOR" | "TECHNICIAN";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
}

export interface DuplicateMatchItem {
  customerId: string;
  customerReference: string;
  customerName: string;
  matchedField: "email" | "phone";
  source: "customer" | "contact";
}

export interface ValidationIssueItem {
  path: string;
  message: string;
  code?: string;
}

interface ErrorEnvelope {
  error?: {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function extractFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const details = error.details as { issues?: unknown } | null | undefined;
  if (!details || !Array.isArray(details.issues)) return {};

  const fieldErrors: Record<string, string> = {};
  for (const raw of details.issues) {
    if (!raw || typeof raw !== "object") continue;
    const issue = raw as Partial<ValidationIssueItem>;
    if (
      typeof issue.path === "string" &&
      issue.path.trim().length > 0 &&
      typeof issue.message === "string" &&
      issue.message.trim().length > 0 &&
      !(issue.path in fieldErrors)
    ) {
      fieldErrors[issue.path] = issue.message;
    }
  }
  return fieldErrors;
}

export function extractDuplicateMatches(
  error: unknown,
): DuplicateMatchItem[] {
  if (!(error instanceof ApiError) || error.code !== "DUPLICATE_WARNING") {
    return [];
  }
  const details = error.details as { matches?: unknown } | null | undefined;
  if (!details || !Array.isArray(details.matches)) return [];

  const matches: DuplicateMatchItem[] = [];
  for (const item of details.matches) {
    if (!item || typeof item !== "object") continue;
    const m = item as Partial<DuplicateMatchItem>;
    if (
      typeof m.customerId === "string" &&
      typeof m.customerReference === "string" &&
      typeof m.customerName === "string" &&
      (m.matchedField === "email" || m.matchedField === "phone") &&
      (m.source === "customer" || m.source === "contact")
    ) {
      matches.push({
        customerId: m.customerId,
        customerReference: m.customerReference,
        customerName: m.customerName,
        matchedField: m.matchedField,
        source: m.source,
      });
    }
  }
  return matches;
}

export function getSafeUserErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status >= 500) {
      return "Something went wrong on the server. Please try again.";
    }
    return error.message;
  }
  return "Unable to complete the request. Please check your connection and try again.";
}

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  redirectOn401?: boolean;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

function defaultUnauthorizedRedirect(): void {
  if (
    typeof window !== "undefined" &&
    window.location.pathname !== "/login"
  ) {
    window.location.assign(
      new URL("/login", window.location.origin).toString(),
    );
  }
}

export async function parseApiErrorResponse(
  response: Response,
): Promise<ApiError> {
  const status = response.status;
  let code = status >= 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED";
  let message =
    status === 401
      ? "Your session has expired. Please sign in again."
      : status === 403
        ? "You do not have permission to perform this action."
        : status === 404
          ? "The requested resource was not found."
          : status >= 500
            ? "An unexpected error occurred."
            : "Request failed.";
  let details: unknown = null;

  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const parsed = (await response.json()) as ErrorEnvelope;
      if (parsed?.error && typeof parsed.error === "object") {
        if (typeof parsed.error.code === "string" && parsed.error.code) {
          code = parsed.error.code;
        }
        if (
          typeof parsed.error.message === "string" &&
          parsed.error.message &&
          status < 500
        ) {
          message = parsed.error.message;
        }
        details = parsed.error.details ?? null;
      }
    }
  } catch {
    // Keep safe generic fallback message on unparseable responses
  }

  return new ApiError(status, code, message, details);
}

export interface ApiResponseWithMeta<T> {
  status: number;
  headers: Headers;
  data: T;
}

export function isIdempotentReplayed(headers: Headers): boolean {
  return headers.get("idempotent-replayed")?.trim().toLowerCase() === "true";
}

export function isIdempotencyKeyReusedError(error: unknown): boolean {
  return error instanceof ApiError && error.code === "IDEMPOTENCY_KEY_REUSED";
}

async function executeApiRequest(
  path: string,
  options: ApiFetchOptions = {},
): Promise<Response> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(path, {
    method,
    headers,
    credentials: "same-origin",
    signal: options.signal,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    const apiError = await parseApiErrorResponse(response);
    if (response.status === 401 && options.redirectOn401 !== false) {
      if (options.onUnauthorized) {
        options.onUnauthorized();
      } else {
        defaultUnauthorizedRedirect();
      }
    }
    throw apiError;
  }

  return response;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const response = await executeApiRequest(path, options);
  return (await response.json()) as T;
}

export async function apiFetchWithMeta<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<ApiResponseWithMeta<T>> {
  const response = await executeApiRequest(path, options);
  const data = (await response.json()) as T;
  return {
    status: response.status,
    headers: response.headers,
    data,
  };
}
