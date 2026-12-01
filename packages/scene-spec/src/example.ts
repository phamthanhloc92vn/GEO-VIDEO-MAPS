import exampleJson from './examples/can-ho-mau.json' with { type: 'json' };
import { parseVideoSpec } from './parse.js';

const result = parseVideoSpec(exampleJson);
if (!result.success) {
  throw new Error(`Bundled example spec is invalid: ${JSON.stringify(result.errors)}`);
}

/** A fully valid sample spec (fictional project in Thu Duc, HCMC). */
export const exampleSpec = result.data;
