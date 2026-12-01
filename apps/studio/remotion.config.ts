import { Config } from '@remotion/cli/config';

// MapLibre needs WebGL in headless Chrome. 'angle' (D3D11/GPU via ANGLE) works on Windows.
Config.setChromiumOpenGlRenderer('angle');
Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
// Map tiles are fetched over the network; keep Chrome from throttling/closing early.
Config.setDelayRenderTimeoutInMilliseconds(90_000);
