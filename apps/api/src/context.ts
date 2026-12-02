import { createBackends } from './backends/index.js';
import type { Backends } from './backends/index.js';
import type { GeoNetwork, SlotLimiter } from './geo.js';
import type { MachineDeps } from './queue/machine.js';
import { readConfig } from './env.js';
import type { Config, Env } from './env.js';
import { Repo } from './repo.js';
import { createUrlSigner } from './signing.js';
import type { UrlSigner } from './signing.js';

/** Everything a request / queue message needs, built once from `env` (clock and fetch injectable for tests). */
export interface AppContext {
  env: Env;
  config: Config;
  repo: Repo;
  backends: Backends;
  signer: UrlSigner;
  /** Outgoing network for the geo proxies (Nominatim / OSRM). */
  geo: GeoNetwork;
  now: () => number;
  nowSec: () => number;
}

export interface ContextOverrides {
  now?: () => number;
  backends?: Backends;
  fetch?: typeof fetch;
  /** Cache for geo answers (tests); default is the Workers Cache API when it exists. */
  cache?: Cache;
  /** Replaces the 1 request/second limiters of the geo proxies (tests). */
  geoLimiter?: SlotLimiter;
}

export function createContext(env: Env, overrides: ContextOverrides = {}): AppContext {
  const config = readConfig(env);
  const now = overrides.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  return {
    env,
    config,
    repo: new Repo(env.DB, now),
    backends: overrides.backends ?? createBackends(env, config, overrides.fetch),
    signer: createUrlSigner(env, config, nowSec),
    geo: {
      fetch: overrides.fetch ?? ((input, init) => fetch(input, init)),
      ...(overrides.cache ? { cache: overrides.cache } : {}),
      ...(overrides.geoLimiter ? { limiter: overrides.geoLimiter } : {}),
    },
    now,
    nowSec,
  };
}

export function machineDeps(ctx: AppContext, log?: MachineDeps['log']): MachineDeps {
  return {
    repo: ctx.repo,
    bucket: ctx.env.BUCKET,
    queue: ctx.env.RENDER_QUEUE,
    config: ctx.config,
    backends: ctx.backends,
    signer: ctx.signer,
    now: ctx.now,
    ...(log ? { log } : {}),
  };
}
