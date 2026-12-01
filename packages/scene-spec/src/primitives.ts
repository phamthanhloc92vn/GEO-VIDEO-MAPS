import { z } from 'zod';

/** [longitude, latitude] in WGS84 degrees (GeoJSON order). */
export const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export type LngLat = z.infer<typeof LngLatSchema>;

/** #rgb or #rrggbb */
export const HexColorSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected hex color like #1a2b3c');

/** Id of an entry in `spec.assets`. */
export const AssetIdSchema = z.string().min(1);

/** GeoJSON linear ring: at least 4 positions, closed. */
export const LinearRingSchema = z
  .array(LngLatSchema)
  .min(4, 'A ring needs at least 4 positions')
  .refine(
    (ring) => {
      const first = ring[0];
      const last = ring[ring.length - 1];
      return !!first && !!last && first[0] === last[0] && first[1] === last[1];
    },
    { message: 'Ring must be closed (first position equals last)' },
  );

/** GeoJSON Polygon coordinates: array of rings. */
export const PolygonCoordsSchema = z.array(LinearRingSchema).min(1);
export type PolygonCoords = z.infer<typeof PolygonCoordsSchema>;
