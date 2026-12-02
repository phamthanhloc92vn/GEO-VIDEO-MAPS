import { describe, expect, it } from 'vitest';
import * as geoServices from '@geovideo/geo-services';
import * as routes from '../src/routes.js';
import * as index from '../src/index.js';

describe('routes re-export (moved to @geovideo/geo-services)', () => {
  it('keeps the resolveRoutes API available from the render worker', () => {
    expect(routes.resolveRoutes).toBe(geoServices.resolveRoutes);
    expect(index.resolveRoutes).toBe(geoServices.resolveRoutes);
    expect(routes.DEFAULT_OSRM_BASE_URL).toBe('https://router.project-osrm.org');
  });
});
