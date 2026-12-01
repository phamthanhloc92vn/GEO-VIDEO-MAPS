import type { SceneComponent } from './types.js';
import { PlaceholderCard } from './PlaceholderCard.js';

export const LocationHighlightScene: SceneComponent<'location_highlight'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title={scene.pinLabel ?? spec.project.name}
    lines={[
      `Tọa độ: ${scene.center[1].toFixed(4)}, ${scene.center[0].toFixed(4)} (zoom ${scene.zoom})`,
      ...(scene.showRadiusKm ? [`Bán kính: ${scene.showRadiusKm.join(' / ')} km`] : []),
    ]}
  />
);

export const ConnectivityScene: SceneComponent<'connectivity'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title="Kết nối thuận tiện"
    lines={scene.destinations.map(
      (d) => `${d.name}${d.travelMinutes !== undefined ? ` - ${d.travelMinutes} phút` : ''}`,
    )}
  />
);

export const AmenitiesGridScene: SceneComponent<'amenities_grid'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title={scene.title}
    lines={scene.items.map((item) => `• ${item.name}`)}
  />
);

export const PhotoKenBurnsScene: SceneComponent<'photo_kenburns'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title={scene.captions?.[0] ?? 'Hình ảnh dự án'}
    lines={scene.captions?.slice(1) ?? []}
    boxes={scene.assetIds.map((id) => spec.assets.find((a) => a.id === id)?.alt ?? id)}
  />
);

export const FloorplanRevealScene: SceneComponent<'floorplan_reveal'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title={scene.title ?? 'Mặt bằng căn hộ'}
    lines={scene.areaText ? [`Diện tích: ${scene.areaText}`] : []}
    boxes={[spec.assets.find((a) => a.id === scene.assetId)?.alt ?? scene.assetId]}
  />
);

export const PriceCtaScene: SceneComponent<'price_cta'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title={scene.headline}
    lines={[
      ...(scene.priceText ? [scene.priceText] : []),
      ...(scene.hotline ? [`Hotline: ${scene.hotline}`] : []),
    ]}
  />
);

export const ProgressTimelineScene: SceneComponent<'progress_timeline'> = ({ scene, spec }) => (
  <PlaceholderCard
    spec={spec}
    sceneType={scene.type}
    title="Tiến độ dự án"
    lines={scene.milestones.map((m) => `${m.done ? '✔' : '○'} ${m.date} - ${m.label}`)}
  />
);
