import type { ZodError } from 'zod';

/**
 * Thrown when environment configuration fails validation. The message is
 * intentionally human-readable (field + reason per line) so a misconfigured
 * deployment fails fast at startup with an actionable error instead of an
 * obscure runtime crash once a bad value is actually used.
 */
export class ConfigValidationError extends Error {
  public readonly issues: string[];

  constructor(source: string, zodError: ZodError) {
    const issues = zodError.issues.map((issue) => {
      const path = issue.path.join('.') || '(root)';
      return `  - ${path}: ${issue.message}`;
    });

    super(
      `Invalid configuration for "${source}". Fix the following environment variable(s):\n${issues.join('\n')}`,
    );

    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}
