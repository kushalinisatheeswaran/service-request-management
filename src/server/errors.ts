export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "DUPLICATE_WARNING"
  | "INVALID_TRANSITION"
  | "VERSION_CONFLICT"
  | "LOCATION_CUSTOMER_MISMATCH"
  | "RESOLUTION_NOTES_REQUIRED"
  | "CUSTOMER_INACTIVE"
  | "CUSTOMER_HAS_HISTORY"
  | "CUSTOMER_DELETION_NOT_SUPPORTED"
  | "IDEMPOTENCY_KEY_REUSED"
  | "REQUEST_NOT_EDITABLE"
  | "TECHNICIAN_NOT_ELIGIBLE"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly details: unknown;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    details: unknown = null,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function unauthenticatedError(
  message = "Authentication required.",
  details: unknown = null,
): AppError {
  return new AppError("UNAUTHENTICATED", 401, message, details);
}

export function forbiddenError(
  message = "You do not have permission to perform this action.",
  details: unknown = null,
): AppError {
  return new AppError("FORBIDDEN", 403, message, details);
}

export function notFoundError(
  message = "Resource not found.",
  details: unknown = null,
): AppError {
  return new AppError("NOT_FOUND", 404, message, details);
}

export function malformedJsonError(
  message = "Malformed JSON request body.",
): AppError {
  return new AppError("VALIDATION_ERROR", 400, message, null);
}

export function validationError(
  message = "Validation failed.",
  details: unknown = null,
): AppError {
  return new AppError("VALIDATION_ERROR", 422, message, details);
}

export function conflictError(
  code:
    | "DUPLICATE_WARNING"
    | "INVALID_TRANSITION"
    | "VERSION_CONFLICT"
    | "REQUEST_NOT_EDITABLE"
    | "CUSTOMER_HAS_HISTORY"
    | "CUSTOMER_DELETION_NOT_SUPPORTED",
  message: string,
  details: unknown = null,
): AppError {
  return new AppError(code, 409, message, details);
}

export function unprocessableError(
  code:
    | "LOCATION_CUSTOMER_MISMATCH"
    | "RESOLUTION_NOTES_REQUIRED"
    | "CUSTOMER_INACTIVE"
    | "IDEMPOTENCY_KEY_REUSED"
    | "TECHNICIAN_NOT_ELIGIBLE",
  message: string,
  details: unknown = null,
): AppError {
  return new AppError(code, 422, message, details);
}

export function errorJson(
  status: number,
  code: ErrorCode,
  message: string,
  details: unknown = null,
): Response {
  return Response.json(
    {
      error: {
        code,
        message,
        details,
      },
    },
    { status },
  );
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return errorJson(error.status, error.code, error.message, error.details);
  }

  // Never leak internal error messages, stack traces, or database details to clients.
  if (process.env.NODE_ENV !== "test") {
    console.error("[UnhandledError]", error instanceof Error ? error.name : "UnknownError");
  }

  return errorJson(
    500,
    "INTERNAL_ERROR",
    "An unexpected error occurred.",
    null,
  );
}
