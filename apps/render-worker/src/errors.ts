import type { SpecError } from '@geovideo/scene-spec';

/** One line per issue: "  - scenes.2.target.0: message". */
export function formatSpecErrors(errors: SpecError[]): string {
  const lines = errors.map((e) => `  - ${e.path}: ${e.message}`);
  const plural = errors.length === 1 ? '' : 's';
  return `VideoSpec is invalid (${errors.length} error${plural}):\n${lines.join('\n')}`;
}

/** Thrown by renderVideo before any browser is launched when the spec is invalid. */
export class SpecValidationError extends Error {
  readonly errors: SpecError[];

  constructor(errors: SpecError[]) {
    super(formatSpecErrors(errors));
    this.name = 'SpecValidationError';
    this.errors = errors;
  }
}

/** Thrown when a spec file cannot be read or is not valid JSON. */
export class SpecLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpecLoadError';
  }
}

/** Thrown when the render was cancelled through the abort signal. */
export class RenderCancelledError extends Error {
  constructor() {
    super('Render cancelled');
    this.name = 'RenderCancelledError';
  }
}
