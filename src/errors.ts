export const ExitCode = {
  Success: 0,
  Unexpected: 1,
  InvalidInput: 2,
  NotSignedIn: 3,
  NotPermitted: 4,
  NotFound: 5,
  Conflict: 6,
  Unavailable: 7,
  ConfirmationRequired: 8,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

export interface ErrorDetails {
  hint?: string;
  retryable?: boolean;
  [detail: string]: unknown;
}

export class CliError extends Error {
  readonly exitCode: ExitCode;
  readonly code: string;
  readonly details: ErrorDetails;

  constructor(exitCode: ExitCode, code: string, message: string, details: ErrorDetails = {}) {
    super(message);
    this.exitCode = exitCode;
    this.code = code;
    this.details = details;
  }

  toJson(): string {
    const { retryable = false, ...details } = this.details;
    return JSON.stringify({ error: { code: this.code, message: this.message, retryable, ...details } });
  }
}

export function invalidInput(message: string, details: ErrorDetails = {}): CliError {
  return new CliError(ExitCode.InvalidInput, 'invalid_input', message, details);
}
