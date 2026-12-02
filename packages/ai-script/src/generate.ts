import type Anthropic from '@anthropic-ai/sdk';
import { haversineKm } from '@geovideo/geo';
import {
  DEFAULT_NEARBY_RADIUS_KM,
  DEFAULT_OSRM_BASE_URL,
  Geocoder,
  estimateTravelMinutes,
  fetchRoute,
} from '@geovideo/geo-services';
import type { FetchLike } from '@geovideo/geo-services';
import type { LngLat, VideoSpec, VideoSpecInput } from '@geovideo/scene-spec';
import { MAX_DESTINATIONS, buildVideoSpec } from './build.js';
import type { GeoData, ResolvedDestination } from './build.js';
import { ProjectBriefSchema } from './brief.js';
import type { ProjectBrief, ProjectBriefInput } from './brief.js';
import { DEFAULT_MODEL, addUsage, emptyUsage, requestDraft } from './claude.js';
import type { ChatTurn, TokenUsage } from './claude.js';
import { AiScriptError, BriefError, ProjectLocationError, SpecInvalidError } from './errors.js';
import type { DraftDestination, ScriptDraft } from './draft.js';
import { buildRepairMessage, buildUserMessage } from './prompt.js';

/** A walking destination farther than this (as the road goes) is shown as a drive. */
export const MAX_WALK_METERS = 1500;
/** At most this many draft destinations are geocoded (the public geocoder is rate limited). */
export const MAX_GEOCODED_DESTINATIONS = 6;

export interface GenerateOptions {
  /** Real Anthropic client (tests pass a fake cast to this type). Not needed with `draft`. */
  anthropic?: Anthropic;
  model?: string;
  /** Use this draft instead of calling Claude (offline runs, tests). No repair round then. */
  draft?: ScriptDraft;
  /** Allow one repair round with Claude when the spec is invalid (default true). */
  repair?: boolean;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Min delay between geocoder requests (tests pass 0 or a fake `sleep`). */
  geocodeIntervalMs?: number;
  /**
   * Shared geocoder (rate limit + cache). The MCP server passes one process-wide instance so
   * every tool call respects the Nominatim policy together; when set, `fetch`, `sleep`, `now`,
   * `geocodeIntervalMs` and `nominatimBaseUrl` no longer apply to geocoding.
   */
  geocoder?: Geocoder;
  osrmBaseUrl?: string;
  nominatimBaseUrl?: string;
  /** Progress / diagnostics lines (CLI prints them with --verbose). */
  log?: (message: string) => void;
}

export interface DestinationGeo {
  name: string;
  displayName: string | null;
  lngLat: LngLat | null;
  travelMinutes: number | null;
  hasRoute: boolean;
}

export interface GenerateResult {
  spec: VideoSpec;
  /** The spec as built (before zod defaults), what the CLI writes to disk. */
  input: VideoSpecInput;
  draft: ScriptDraft;
  warnings: string[];
  usage: TokenUsage;
  /** Number of Claude requests (1, or 2 with the repair round; 0 with a given draft). */
  claudeCalls: number;
  model: string;
  project: { lngLat: LngLat; geocoded: boolean; displayName: string | null };
  destinations: DestinationGeo[];
}

/** Address variants to try, most precise first: drop leading comma parts (house number, alley). */
export function addressQueries(address: string): string[] {
  const parts = address
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < parts.length && out.length < 3; i++) {
    const q = parts.slice(i).join(', ');
    // fewer than 3 parts left (district + city) would pin a district center: do not go that coarse
    if (i > 0 && parts.length - i < 3) break;
    out.push(q);
  }
  return out.length ? out : [address];
}

class GeoResolver {
  readonly geocoder: Geocoder;
  private readonly doFetch: FetchLike;
  private readonly osrmBaseUrl: string;
  private readonly routeCache = new Map<
    string,
    Promise<Awaited<ReturnType<typeof fetchRoute>> | null>
  >();

  constructor(
    private readonly options: GenerateOptions,
    private readonly log: (m: string) => void,
    private readonly warnings: string[],
  ) {
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init) as ReturnType<FetchLike>);
    this.osrmBaseUrl = options.osrmBaseUrl ?? DEFAULT_OSRM_BASE_URL;
    this.geocoder =
      options.geocoder ??
      new Geocoder({
        fetch: this.doFetch,
        ...(options.nominatimBaseUrl ? { baseUrl: options.nominatimBaseUrl } : {}),
        ...(options.geocodeIntervalMs !== undefined
          ? { minIntervalMs: options.geocodeIntervalMs }
          : {}),
        ...(options.sleep ? { sleep: options.sleep } : {}),
        ...(options.now ? { now: options.now } : {}),
      });
  }

  async projectLocation(
    brief: ProjectBrief,
  ): Promise<{ lngLat: LngLat; geocoded: boolean; displayName: string | null }> {
    if (brief.location) return { lngLat: brief.location, geocoded: false, displayName: null };
    for (const q of addressQueries(brief.address)) {
      this.log(`Geocode dự án: "${q}"`);
      const hit = await this.geocoder.search(q).catch((error: unknown) => {
        throw new ProjectLocationError(
          `Không tra được toạ độ địa chỉ dự án (${error instanceof Error ? error.message : String(error)}). ` +
            'Có thể thêm "location": [kinh độ, vĩ độ] vào brief để bỏ qua bước này.',
        );
      });
      if (hit) {
        this.log(`  -> ${hit.lngLat[0]}, ${hit.lngLat[1]} (${hit.displayName})`);
        return { lngLat: hit.lngLat, geocoded: true, displayName: hit.displayName };
      }
    }
    throw new ProjectLocationError(
      `Không tìm thấy toạ độ cho địa chỉ "${brief.address}". ` +
        'Hãy sửa địa chỉ cho cụ thể hơn hoặc thêm "location": [kinh độ, vĩ độ] vào brief.',
    );
  }

  private route(from: LngLat, dest: DraftDestination, to: LngLat) {
    const key = `${dest.mode}|${from.join(',')}|${to.join(',')}`;
    let hit = this.routeCache.get(key);
    if (!hit) {
      hit = fetchRoute(this.doFetch, this.osrmBaseUrl, { mode: dest.mode, location: to }, from)
        .then((r) => r)
        .catch((error: unknown) => {
          this.warnings.push(
            `Không lấy được đường đi tới "${dest.name}" (${error instanceof Error ? error.message : String(error)}): scene sẽ vẽ cung cong.`,
          );
          return null;
        });
      this.routeCache.set(key, hit);
    }
    return hit;
  }

  /** Geocode the draft's places near the project, then fetch their routes (sequentially). */
  async destinations(
    draft: ScriptDraft,
    project: LngLat,
  ): Promise<{ resolved: ResolvedDestination[]; geo: DestinationGeo[] }> {
    const wanted =
      draft.scenes
        .find((s) => s.kind === 'connectivity')
        ?.destinations?.slice(0, MAX_GEOCODED_DESTINATIONS) ?? [];
    const resolved: ResolvedDestination[] = [];
    const geo: DestinationGeo[] = [];
    const taken: LngLat[] = [];
    let routed = 0;

    for (const d of wanted) {
      const name = d.name.trim();
      const query = (d.searchQuery || d.name).trim();
      let hit = null;
      try {
        this.log(`Geocode tiện ích: "${query}"`);
        hit = await this.geocoder.search(query, {
          near: project,
          radiusKm: DEFAULT_NEARBY_RADIUS_KM,
          category: d.category,
        });
      } catch (error) {
        this.warnings.push(
          `Không tra được "${name}" (${error instanceof Error ? error.message : String(error)}).`,
        );
      }
      if (!hit || taken.some((t) => haversineKm(t, hit.lngLat) < 0.1)) {
        if (hit) this.warnings.push(`Bỏ "${name}": trùng vị trí với một tiện ích khác.`);
        resolved.push({ name, category: d.category, mode: d.mode, lngLat: null });
        geo.push({ name, displayName: null, lngLat: null, travelMinutes: null, hasRoute: false });
        continue;
      }
      this.log(`  -> ${hit.lngLat[0]}, ${hit.lngLat[1]} (${hit.displayName})`);
      taken.push(hit.lngLat);

      let mode = d.mode;
      let route: LngLat[] | undefined;
      let minutes: number | undefined;
      if (routed < MAX_DESTINATIONS) {
        routed++;
        const r = await this.route(project, d, hit.lngLat);
        if (r) {
          route = r.route;
          if (mode === 'walk' && r.metrics.distanceM > MAX_WALK_METERS) mode = 'drive';
          minutes = estimateTravelMinutes(mode, r.metrics);
        }
      }
      resolved.push({
        name,
        category: d.category,
        mode,
        lngLat: hit.lngLat,
        route,
        travelMinutes: minutes,
      });
      geo.push({
        name,
        displayName: hit.displayName,
        lngLat: hit.lngLat,
        travelMinutes: minutes ?? null,
        hasRoute: !!route,
      });
    }
    return { resolved, geo };
  }
}

/**
 * Brief -> VideoSpec. Geocode the project, ask Claude for a draft, geocode the places it names
 * near the project, fetch real road routes (+ travel times), build and validate. If the spec is
 * invalid, ONE repair round sends the issues back to Claude.
 */
export async function generateVideoSpec(
  briefInput: ProjectBriefInput | ProjectBrief,
  options: GenerateOptions = {},
): Promise<GenerateResult> {
  const parsedBrief = ProjectBriefSchema.safeParse(briefInput);
  if (!parsedBrief.success) {
    throw new BriefError(
      parsedBrief.error.issues.map((i) => ({
        path: i.path.length ? i.path.map(String).join('.') : '(root)',
        message: i.message,
      })),
    );
  }
  const brief = parsedBrief.data;
  const log = options.log ?? (() => {});
  const warnings: string[] = [];
  const model = options.model ?? DEFAULT_MODEL;
  const resolver = new GeoResolver(options, log, warnings);

  const project = await resolver.projectLocation(brief);

  let usage = emptyUsage();
  let claudeCalls = 0;
  const turns: ChatTurn[] = [{ role: 'user', content: buildUserMessage(brief) }];

  const askClaude = async (): Promise<ScriptDraft> => {
    const client = options.anthropic;
    if (!client) {
      throw new AiScriptError('Thiếu Anthropic client (hoặc truyền sẵn bản nháp bằng --draft).');
    }
    log(`Gọi Claude (${model}, effort high)${claudeCalls ? ' - vòng sửa lỗi' : ''}...`);
    const res = await requestDraft(client, turns, { model });
    claudeCalls++;
    usage = addUsage(usage, res.usage);
    log(
      `  token: vào ${res.usage.inputTokens}, ra ${res.usage.outputTokens}, ` +
        `ghi cache ${res.usage.cacheCreationInputTokens}, đọc cache ${res.usage.cacheReadInputTokens}`,
    );
    return res.draft;
  };

  let draft = options.draft ?? (await askClaude());
  const repairAllowed = options.repair !== false && !options.draft;

  for (let attempt = 0; ; attempt++) {
    const buildWarnings: string[] = [];
    const { resolved, geo } = await resolver.destinations(draft, project.lngLat);
    const geoData: GeoData = { projectLngLat: project.lngLat, destinations: resolved };
    const built = buildVideoSpec(brief, draft, geoData);
    buildWarnings.push(...built.warnings);

    if (built.ok) {
      return {
        spec: built.spec,
        input: built.input,
        draft,
        warnings: [...warnings, ...buildWarnings],
        usage,
        claudeCalls,
        model,
        project,
        destinations: geo,
      };
    }
    if (!repairAllowed || attempt >= 1) throw new SpecInvalidError(built.issues);

    log(`Spec chưa hợp lệ (${built.issues.length} lỗi), gửi lại cho Claude để sửa...`);
    turns.push(
      { role: 'assistant', content: JSON.stringify(draft) },
      { role: 'user', content: buildRepairMessage(built.issues, buildWarnings) },
    );
    draft = await askClaude();
  }
}
