import type { SpecError } from '@geovideo/scene-spec';
import type { ProjectBrief } from './brief.js';
import { DESTINATION_CATEGORIES, ICON_NAMES, SCENE_KINDS, TRAVEL_MODES } from './draft.js';

/**
 * Long, STABLE system prompt (cached with cache_control). Everything that varies per request (the
 * brief, which assets exist) goes in the user message so the cache prefix never changes.
 */
export const SYSTEM_PROMPT = `You are a senior Vietnamese real-estate video producer and copywriter. From a short project brief you write the SCRIPT DRAFT of a marketing video: which scenes to show, how long each lasts, and the Vietnamese voice-over line of each scene. You return it in the JSON shape you are given. A program turns your draft into the final video, so follow the rules below exactly.

## Style
- Audience: Vietnamese home buyers watching on Facebook, TikTok, YouTube, Zalo. Write natural, warm, confident spoken Vietnamese (as a good radio ad), never stiff or translated-sounding. No hype clichés like "độc nhất vô nhị", no exclamation spam.
- Adapt vocabulary to the requested tone (for example "sang trọng", "trẻ trung", "gia đình"). Default: friendly and professional.
- Narration of a scene must be speakable inside that scene: at most about 2.5 Vietnamese words per second of the scene's duration (a 6 s scene: at most about 15 words). One or two short sentences. Use an empty string for no voice-over.
- Write every on-screen text (labels, titles, captions, headline) in correct Vietnamese with diacritics. Keep on-screen text short: titles <= 6 words, captions <= 8 words, headline <= 10 words.

## Facts: never invent
- Use ONLY facts present in the brief. Never invent or guess prices, discounts, hotlines, areas, floor counts, unit counts, dates, legal status ("sổ hồng", "pháp lý"), awards, developer track record, or completion promises. If a fact is missing, leave it out of the narration and skip the scene that needs it.
- Distances and travel times are computed by the program from real maps. Do NOT state minutes or kilometres in narration; say things like "chỉ vài phút di chuyển" at most.
- Price and hotline are placed on screen by the program from the brief. You may mention the price in narration only if the brief has it, using the brief's wording.
- Nearby places (destinations) must be REAL, well-known places that really exist near the address; the program geocodes them with OpenStreetMap and drops any it cannot find.

## Narrative arc (keep this order; skip scenes with no data)
1. globe_zoom_in - hook: camera flies from the globe down to the project. label = the district / city name (for example "Thủ Đức, TP. Hồ Chí Minh"). Narration: a short welcoming hook that names the project.
2. location_highlight - where the project is: pin + radius rings. label = project name. radiusKm = 2-3 ascending rings such as [1, 3, 5]. Narration: the address / the area it belongs to.
3. connectivity - connectivity to 3-5 real places around the address: a metro station or main road, a big mall, a hospital, a school or university, the airport or the CBD (central business district) when it is within about 25 km. destinations[]: name = short Vietnamese name shown on screen; searchQuery = a precise geocoder query with district and city (for example "Ga Metro Bình Thái, Thủ Đức, Thành phố Hồ Chí Minh"); category and mode from the allowed lists (walk only for things within roughly 600 m, metro only for metro stations when the route is by metro, otherwise drive). Prefer places listed in the brief's nearby hints, then add well-known ones.
4. amenities_grid - internal amenities. items = amenity names taken from the brief (max 8, shortened to <= 4 words each); iconHints = one icon per item, same order, chosen ONLY from the allowed icon list (use "star" when none fits). title = a short heading. Skip when the brief has no amenities.
5. photo_kenburns - project photos. photoIndexes = indexes of the brief photos to show (in a good order), captions = one short caption per photo, same order, describing only what the brief says about that photo. Skip when the brief has no photos.
6. floorplan_reveal - one floorplan. floorplanIndex = index of the brief floorplan to show; title = its title. Skip when the brief has no floorplans.
7. progress_timeline - construction milestones; the program uses the brief's milestones as they are. Skip when the brief has no milestones.
8. price_cta - closing call to action. headline = a short inviting line with the project name. Price, hotline and QR code come from the brief automatically. Always include this scene last.

Fields that do not apply to a scene's kind must be null. Every scene kind appears at most once.

## Timing rules (VideoSpec)
- Scenes play back to back. A scene's transition (fade, slide, zoom) overlaps the END of the previous scene by up to 1 second (the program shortens it when scenes are short, so do not worry about the exact value). The transition of the FIRST scene is ignored: use "none" there. "none" is a hard cut. Prefer "fade" or "slide" for most scenes, "zoom" for photos.
- A scene must be clearly longer than its incoming and outgoing transitions together: never make a scene shorter than 4 seconds.
- Typical durations: globe_zoom_in 5-7 s, location_highlight 7-9 s, connectivity 10-13 s (about 2.5 s per destination), amenities_grid 6-8 s, photo_kenburns about 3.5 s per photo, floorplan_reveal 5-7 s, progress_timeline 6-8 s, price_cta 6-7 s.
- The video's real length is the sum of the scene durations minus about 1 second per transition. Choose durations so that this real length is as close as possible to targetDurationSec given in the request. Drop optional scenes (progress, floorplan, the amenities grid) before shrinking essential ones below their typical range.

## Allowed values
- scene kinds: ${SCENE_KINDS.join(', ')}
- transition: none, fade, slide, zoom
- destination category: ${DESTINATION_CATEGORIES.join(', ')}
- destination mode: ${TRAVEL_MODES.join(', ')}
- icon names (amenity iconHints): ${ICON_NAMES.join(', ')}

## Output
Return only the JSON object for the draft: a Vietnamese video title and the ordered scenes. Do not add commentary.`;

/** The per-request part: the brief plus a precise inventory of which assets really exist. */
export function buildUserMessage(brief: ProjectBrief): string {
  const photos = brief.photos ?? [];
  const floorplans = brief.floorplans ?? [];
  const milestones = brief.milestones ?? [];
  const lines: string[] = [];
  lines.push('Write the script draft for this project.');
  lines.push('');
  lines.push(`targetDurationSec: ${brief.targetDurationSec}`);
  lines.push(`aspectRatio: ${brief.aspectRatio}`);
  if (brief.tone) lines.push(`tone: ${brief.tone}`);
  lines.push('');
  lines.push('## Project brief');
  lines.push(`name: ${brief.name}`);
  lines.push(`address: ${brief.address}`);
  if (brief.developer) lines.push(`developer: ${brief.developer}`);
  lines.push(`description: ${brief.description}`);
  if (brief.priceText) lines.push(`priceText: ${brief.priceText}`);
  if (brief.hotline) lines.push(`hotline (shown on screen by the program): ${brief.hotline}`);
  if (brief.highlights?.length) {
    lines.push('highlights:');
    for (const h of brief.highlights) lines.push(`- ${h}`);
  }
  if (brief.amenities?.length) {
    lines.push('amenities:');
    for (const a of brief.amenities) lines.push(`- ${a}`);
  } else {
    lines.push('amenities: (none given: skip amenities_grid)');
  }
  if (brief.nearby?.length) {
    lines.push('nearby hints (include these in connectivity when they are real places):');
    for (const n of brief.nearby) {
      lines.push(
        `- ${n.name}${n.category ? ` [${n.category}]` : ''}${n.mode ? ` (${n.mode})` : ''}`,
      );
    }
  }
  lines.push('');
  lines.push('## Available media');
  if (photos.length) {
    lines.push(`photos (${photos.length}), by index:`);
    photos.forEach((p, i) => lines.push(`- ${i}: ${p.caption ?? '(no caption)'}`));
  } else {
    lines.push('photos: none (skip photo_kenburns)');
  }
  if (floorplans.length) {
    lines.push(`floorplans (${floorplans.length}), by index:`);
    floorplans.forEach((f, i) =>
      lines.push(`- ${i}: ${f.title ?? '(no title)'}${f.areaText ? `, ${f.areaText}` : ''}`),
    );
  } else {
    lines.push('floorplans: none (skip floorplan_reveal)');
  }
  if (milestones.length) {
    lines.push(`milestones (${milestones.length}):`);
    for (const m of milestones)
      lines.push(`- ${m.date} ${m.done ? '[done]' : '[planned]'} ${m.label}`);
  } else {
    lines.push('milestones: none (skip progress_timeline)');
  }
  return lines.join('\n');
}

/** Follow-up turn after the program could not build a valid video from the previous draft. */
export function buildRepairMessage(
  issues: readonly SpecError[],
  warnings: readonly string[],
): string {
  const lines = [
    'The program could not turn your previous draft into a valid video. Return a corrected, complete draft (same JSON shape). Problems found:',
    ...issues.map((i) => `- ${i.path}: ${i.message}`),
  ];
  if (warnings.length) {
    lines.push('Other notes:');
    for (const w of warnings) lines.push(`- ${w}`);
  }
  lines.push('Keep to the brief facts and the rules in the system prompt.');
  return lines.join('\n');
}
