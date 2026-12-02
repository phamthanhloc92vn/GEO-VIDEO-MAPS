/**
 * Road routing moved to `@geovideo/geo-services` (shared with the AI script writer). Re-exported
 * here so the CLI (`--resolve-routes`, `resolve-routes`) and existing imports keep working.
 */
export {
  DEFAULT_OSRM_BASE_URL,
  DEFAULT_SIMPLIFY_TOLERANCE_M,
  buildOsrmUrl,
  estimateTravelMinutes,
  osrmProfile,
  prepareRoute,
  resolveRoutes,
  trimToEndpoints,
} from '@geovideo/geo-services';
export type {
  FetchLike,
  ResolveRoutesOptions,
  ResolveRoutesResult,
  RouteDetail,
  RouteWarning,
} from '@geovideo/geo-services';
