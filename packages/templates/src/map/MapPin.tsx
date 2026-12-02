import type { Ref } from 'react';

export interface MapPinProps {
  /** Wrapper positioned (via transform) at the projected target; its origin is the pin tip. */
  wrapperRef: Ref<HTMLDivElement>;
  /** Initial wrapper position in px (before the first projection). */
  initialX: number;
  initialY: number;
  unit: number;
  primary: string;
  secondary: string;
  fontFamily: string;
  label: string;
  visible: boolean;
  /** Pin drop spring value (0 -> ~1). */
  pinSpring: number;
  /** Label fade/slide-in (0 -> 1). */
  labelIn: number;
  /** Ground pulse phase (0 -> 1, looping). */
  pulse: number;
}

/** Pin + label overlay; the tip of the pin sits exactly on the wrapper origin. */
export function MapPin(props: MapPinProps) {
  const { unit, primary, secondary, fontFamily, label, visible, pinSpring, labelIn, pulse } = props;
  const pinH = 96 * unit;
  const pinW = 66 * unit;
  return (
    <div
      ref={props.wrapperRef}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        transform: `translate(${props.initialX}px, ${props.initialY}px)`,
        opacity: visible ? 1 : 0,
      }}
    >
      {/* pulse ring on the ground */}
      <div
        style={{
          position: 'absolute',
          left: -60 * unit,
          top: -22 * unit,
          width: 120 * unit,
          height: 44 * unit,
          borderRadius: '50%',
          border: `${4 * unit}px solid ${secondary}`,
          opacity: visible ? (1 - pulse) * 0.8 : 0,
          transform: `scale(${0.3 + pulse * 0.9})`,
        }}
      />
      {/* pin (tip sits exactly on the target) */}
      <svg
        width={pinW}
        height={pinH}
        viewBox="0 0 66 96"
        style={{
          position: 'absolute',
          left: -pinW / 2,
          top: -pinH,
          transformOrigin: '50% 100%',
          transform: `translateY(${(1 - pinSpring) * -120 * unit}px) scale(${0.4 + 0.6 * pinSpring})`,
          filter: 'drop-shadow(0 6px 8px rgba(0,0,0,0.45))',
        }}
      >
        <path
          d="M33 94 C33 94 4 56 4 33 A29 29 0 1 1 62 33 C62 56 33 94 33 94 Z"
          fill={secondary}
          stroke="#ffffff"
          strokeWidth="4"
        />
        <circle cx="33" cy="33" r="12" fill={primary} />
      </svg>
      {/* label */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: -pinH - 22 * unit,
          transform: `translate(-50%, -100%) translateY(${(1 - labelIn) * 20 * unit}px)`,
          opacity: labelIn,
          whiteSpace: 'nowrap',
          background: primary,
          color: '#fff',
          fontFamily,
          fontWeight: 700,
          fontSize: 40 * unit,
          padding: `${12 * unit}px ${30 * unit}px`,
          borderRadius: 16 * unit,
          borderBottom: `${6 * unit}px solid ${secondary}`,
          boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
        }}
      >
        {label}
      </div>
    </div>
  );
}
