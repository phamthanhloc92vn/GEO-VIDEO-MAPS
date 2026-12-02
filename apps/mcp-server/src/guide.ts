import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  DESTINATION_CATEGORIES,
  ICON_NAMES,
  ProjectBriefSchema,
  SCENE_KINDS,
  SYSTEM_PROMPT,
  ScriptDraftSchema,
  TRAVEL_MODES,
} from '@geovideo/ai-script';
import { exampleSpec, videoSpecJsonSchema } from '@geovideo/scene-spec';
import {
  DEFAULT_FPTAI_VOICE,
  DEFAULT_PIPER_VOICE,
  FPTAI_KEY_ENV,
  FPTAI_VOICES,
  PIPER_CREDIT,
  assertPiperFiles,
  hasFptAiKey,
  resolvePiperPaths,
} from '@geovideo/voiceover';

export interface VoiceStatus {
  piper: { available: boolean; defaultVoice: string; hint: string | null };
  fptai: { available: boolean; defaultVoice: string; voices: string[]; hint: string | null };
}

/** Which voices can be used right now (Piper files present? FPT.AI key set?). */
export function getVoiceStatus(env: Record<string, string | undefined> = process.env): VoiceStatus {
  let piperHint: string | null = null;
  try {
    assertPiperFiles(resolvePiperPaths(DEFAULT_PIPER_VOICE, { env }));
  } catch (error) {
    piperHint = error instanceof Error ? error.message : String(error);
  }
  const fptKey = hasFptAiKey({ env });
  return {
    piper: { available: piperHint === null, defaultVoice: DEFAULT_PIPER_VOICE, hint: piperHint },
    fptai: {
      available: fptKey,
      defaultVoice: DEFAULT_FPTAI_VOICE,
      voices: FPTAI_VOICES.map((v) => v.id),
      hint: fptKey
        ? null
        : `Chưa có biến môi trường ${FPTAI_KEY_ENV} cho server MCP (đặt trong phần "env" của cấu hình MCP).`,
    },
  };
}

const WORKFLOW = `# GeoVideo: authoring guide for Claude

You (the MCP client model) are the SCRIPTWRITER. This server needs no AI key: it validates, geocodes,
fetches road routes, makes the Vietnamese voice-over, previews frames and renders the MP4.

## Workflow
1. get_authoring_guide (this text) and get_example (shapes of brief / draft / spec).
2. Collect the project facts from the user into a BRIEF. Never invent facts the user did not give.
3. Write the DRAFT (scenes, durations, Vietnamese narration, real nearby places) following the rules below.
4. build_spec_from_brief { brief, draft } -> geocodes the project and the places, fetches routes, builds a valid
   VideoSpec and saves it as project "<projectId>". Read the \`notes\` (dropped places, adjustments).
5. preview_frame (a few scenes, e.g. sceneId + fraction 0.5) to SEE the result. Fix text/durations with
   update_spec (JSON patch) and preview again. Maps need Internet.
6. render_video { projectId, quality: "preview720" } for a quick check, then quality "full" for the final.
   It returns a jobId at once; poll get_render_status every ~15-20 s until state is "done" (1-3 min).
7. Tell the user the output file paths (mp4, srt) from get_render_status.

## Brief (ProjectBrief) in short
Required: name, address, description. Optional: developer, priceText, hotline, qrUrl/website, highlights[],
amenities[], nearby[{name,category?,mode?}], photos[{url,caption?}], floorplans[{url,title?,areaText?}],
milestones[{date YYYY-MM-DD,label,done}], logoUrl, brand{primaryColor,secondaryColor,fontFamily}, aspectRatio
(16:9 | 9:16 | 1:1, default 16:9), targetDurationSec (20-120, default 45), tone, musicUrl, location [lng,lat]
(skips geocoding the address; use it when you already know the coordinates, e.g. from the geocode tool).
Photo / floorplan / logo / music \`url\` values: https:// URLs, or a file inside the workspace
(e.g. "projects/<id>/assets/phong-khach.jpg"), or the bundled samples ("sample/phong-khach.svg").
Full JSON schema: resource geovideo://schema/project-brief.

## Draft (ScriptDraft) fields per scene kind
Every scene: kind, durationSec, transition (none|fade|slide|zoom), narration ("" = silent).
Kind-specific (leave the others out or null):
- globe_zoom_in: label (district / city name)
- location_highlight: label (project name), radiusKm (e.g. [1,3,5])
- connectivity: destinations[{name, searchQuery, category, mode}] (3-5 REAL places; searchQuery with district + city)
- amenities_grid: title, items[] (from the brief), iconHints[] (same order, from the icon list)
- photo_kenburns: photoIndexes[] (indexes into brief.photos), captions[] (same order)
- floorplan_reveal: floorplanIndex (index into brief.floorplans), title
- progress_timeline: nothing (milestones come from the brief)
- price_cta: headline (price, hotline and QR come from the brief)
Full JSON schema: resource geovideo://schema/script-draft.

## Script-writing rules
(The block below is the SAME system prompt the standalone AI script writer uses: one source of truth.)

${SYSTEM_PROMPT}

## Editing a built VideoSpec (update_spec / preview_frame / render_video)
The VideoSpec is the file the renderer reads (schema: resource geovideo://schema/video-spec). Scenes have
id, type, durationSec, transition {type,durationSec}, narration, and type-specific fields:
- globe_zoom_in: target [lng,lat], label, camera[] (optional keyframes)
- location_highlight: center, zoom, boundary (polygon, optional), pinLabel, showRadiusKm[]
- connectivity: origin, destinations[{name, location, category, mode, travelMinutes, route[[lng,lat]...]}]
- amenities_grid: title, items[{name, icon}]
- photo_kenburns: assetIds[], captions[]
- floorplan_reveal: assetId, title, areaText
- progress_timeline: milestones[{date,label,done}]
- price_cta: headline, priceText, hotline, qrUrl
Top level: version "1", meta {title, aspectRatio, fps 24|25|30|60, resolution 720p|1080p|4k, language}, project
{name, location, ...}, brand {primaryColor, secondaryColor, fontFamily, logoAssetId}, assets[{id, kind
image|video|audio|logo|floorplan, url, alt}], audio {musicAssetId, musicVolume, voice, subtitles, pronunciations}.
Timeline: scenes play back to back; a scene's transition overlaps the END of the previous scene by
transition.durationSec (start[i] = end[i-1] - overlap). The first scene's transition is ignored. A scene must be
longer than its incoming + outgoing transitions together. validate_spec prints the computed timeline.
Narration: speakable Vietnamese, <= 2.5 words per second of the scene, no invented facts, no minutes/km figures
(distances come from the map data). \`audio.pronunciations\` maps a word to a spoken respelling when the TTS
mispronounces a proper name (e.g. {"Sakura": "Sa cu ra"}).

## Voice-over
- piper (default): free, offline, voice "${DEFAULT_PIPER_VOICE}". The video then shows a CC BY 4.0 credit:
  "${PIPER_CREDIT}".
- fptai: needs the server env ${FPTAI_KEY_ENV}; the narration TEXT IS SENT to FPT.AI servers (tell the user and
  use it only when they ask). Voices: ${FPTAI_VOICES.map((v) => `${v.id} (${v.gender}, ${v.region})`).join(', ')}.
  Default ${DEFAULT_FPTAI_VOICE}. voiceSpeed: integer -3 (slow) .. 3 (fast).
- With voiceover on, scenes are extended automatically so each narration fits; subtitles are burned in and a
  .srt file is written next to the MP4.

## Output formats
aspectRatio 16:9 (YouTube/web), 9:16 (TikTok/Reels/Shorts), 1:1 (feed). quality "preview720" = 720p short-edge,
fast; "full" = the spec's own resolution (default 1080p) and an extra 720p copy for sharing.

## Allowed values (also in the system prompt above)
scene kinds: ${SCENE_KINDS.join(', ')}
destination categories: ${DESTINATION_CATEGORIES.join(', ')}; modes: ${TRAVEL_MODES.join(', ')}
icon names: ${ICON_NAMES.join(', ')}

## Practical limits
- Nominatim (geocoding) is rate limited to ~1 request/s and cached: a build with 5 places takes ~10 s.
- OSRM demo routing has car data only; "walk" routes are drawn along roads.
- Everything is stored under the workspace; asset files must be inside the workspace or studio public/.
- One render runs at a time; later ones wait in a queue.`;

/** The full guide text. */
export function buildAuthoringGuide(): string {
  return WORKFLOW;
}

export interface Examples {
  spec: unknown;
  brief: unknown;
  draft: unknown;
}

async function readExample(file: string): Promise<unknown> {
  const req = createRequire(import.meta.url);
  const entry = req.resolve('@geovideo/ai-script'); // <pkg>/dist/index.js
  const candidates = [join(dirname(entry), '..', 'examples', file)];
  for (const path of candidates) {
    if (existsSync(path)) return JSON.parse(await readFile(path, 'utf8'));
  }
  throw new Error(`Không tìm thấy ví dụ ${file} trong @geovideo/ai-script/examples.`);
}

/** Example VideoSpec, brief and draft (the Sakura Riverside sample project). */
export async function loadExamples(): Promise<Examples> {
  const [brief, draft] = await Promise.all([
    readExample('brief-sakura.json'),
    readExample('draft-sakura.json'),
  ]);
  return { spec: exampleSpec, brief, draft };
}

export const briefJsonSchema = z.toJSONSchema(ProjectBriefSchema, { io: 'input' });
export const draftJsonSchema = z.toJSONSchema(ScriptDraftSchema, { io: 'input' });
export { videoSpecJsonSchema };
