/**
 * Unified structured error taxonomy for Sanmu MCP tools and runtime layers.
 * Preserves the legacy external `code: "execution_failed"` contract while adding
 * machine-readable `kind` and `retryable` metadata.
 */

export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: "validation_error",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  LOCK_BUSY: "lock_busy",
  JOB_ACTIVE: "job_active",
  CORRUPT_DATA: "corrupt_data",
  DEPENDENCY_MISSING: "dependency_missing",
  TIMEOUT: "timeout",
  PERMISSION_DENIED: "permission_denied",
  EXECUTION_FAILED: "execution_failed"
});

export class SanmuError extends Error {
  constructor(message, { kind = ERROR_CODES.EXECUTION_FAILED, retryable = false, runId, exitCode, details, cause } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "SanmuError";
    this.kind = kind;
    this.retryable = Boolean(retryable);
    if (runId !== undefined) this.runId = runId;
    if (exitCode !== undefined) this.exitCode = exitCode;
    if (details !== undefined) this.details = details;
  }
}

export function formatMcpErrorEnvelope(err, redact = (value) => value) {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = redact(rawMessage);
  const error = {
    code: ERROR_CODES.EXECUTION_FAILED,
    message
  };
  if (err?.kind && err.kind !== ERROR_CODES.EXECUTION_FAILED) {
    error.kind = err.kind;
  }
  if (err?.retryable) {
    error.retryable = true;
  }
  if (err?.runId) {
    error.runId = err.runId;
    error.exitCode = err.exitCode;
  }
  if (err?.details && typeof err.details === "object") {
    error.details = redact(err.details);
  }
  return error;
}
