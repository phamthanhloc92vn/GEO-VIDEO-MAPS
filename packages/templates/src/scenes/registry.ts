import type { SceneType } from '@geovideo/scene-spec';
import { AmenitiesGridScene } from './AmenitiesGridScene.js';
import { ConnectivityScene } from './ConnectivityScene.js';
import { FloorplanRevealScene } from './FloorplanRevealScene.js';
import { GlobeZoomInScene } from './GlobeZoomInScene.js';
import { LocationHighlightScene } from './LocationHighlightScene.js';
import { PhotoKenBurnsScene } from './PhotoKenBurnsScene.js';
import { PriceCtaScene } from './PriceCtaScene.js';
import { ProgressTimelineScene } from './ProgressTimelineScene.js';
import type { SceneComponent } from './types.js';

/** One component per scene type; the mapped type makes missing/extra entries a compile error. */
export const sceneComponents: { [K in SceneType]: SceneComponent<K> } = {
  globe_zoom_in: GlobeZoomInScene,
  location_highlight: LocationHighlightScene,
  connectivity: ConnectivityScene,
  amenities_grid: AmenitiesGridScene,
  photo_kenburns: PhotoKenBurnsScene,
  floorplan_reveal: FloorplanRevealScene,
  price_cta: PriceCtaScene,
  progress_timeline: ProgressTimelineScene,
};
