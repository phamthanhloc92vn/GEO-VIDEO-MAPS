export interface CtaTiming {
  /** Frame at which each block starts to enter. */
  headline: number;
  price: number;
  hotline: number;
  qr: number;
  address: number;
  /** The call-to-action pulse (price + hotline) starts once everything has landed. */
  pulseStart: number;
}

export function getCtaTiming(fps: number): CtaTiming {
  const f = (sec: number) => Math.round(sec * fps);
  return {
    headline: f(0.15),
    price: f(0.7),
    hotline: f(1.2),
    qr: f(1.6),
    address: f(2.0),
    pulseStart: f(2.8),
  };
}

/** Period of one pulse in seconds. */
export const CTA_PULSE_PERIOD_SEC = 1.5;

/** Smooth periodic 0..1 wave (0 before `pulseStart`), peaking mid-period. */
export function getPulse(frame: number, pulseStart: number, fps: number): number {
  if (frame < pulseStart) return 0;
  const phase = (frame - pulseStart) / (CTA_PULSE_PERIOD_SEC * fps);
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
}

/** Expanding ring 0..1 that repeats every pulse period (0 before `pulseStart`). */
export function getPulseRing(frame: number, pulseStart: number, fps: number): number {
  if (frame < pulseStart) return 0;
  const phase = (frame - pulseStart) / (CTA_PULSE_PERIOD_SEC * fps);
  return phase - Math.floor(phase);
}
