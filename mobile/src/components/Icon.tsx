import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** Stroke icons copied from the artboards' inline SVGs (24×24 viewBox). */
const PATHS = {
  back: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  check: 'M5 12l5 5L20 7',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  scanFrame: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  homeGrid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  payArrows: 'M7 7h13l-4-4M17 17H4l4 4',
  chat: 'M4 5h16v11H8l-4 4z',
  history: 'M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  backspace: 'M9 5h11v14H9l-6-7zM12 9l5 6M17 9l-5 6',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  bank: 'M3 10l9-6 9 6M5 10v9M19 10v9M9 10v9M15 10v9M3 21h18',
  warning: 'M12 3l10 18H2zM12 10v5M12 18v.5',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  qrSmall: 'M9 9h2v2H9zM13 13h2v2h-2zM9 13h2v2H9zM13 9h2v2h-2z',
  scanQrExtra: 'M14 14h3v3h-3zM20 14v7M14 20h3',
  clockHands: 'M12 7v5l3 2',
};

export type IconName = keyof typeof PATHS | 'eye' | 'scanQr' | 'myQr' | 'clock';

export function Icon({ name, size = 22, color, strokeWidth = 2 }: { name: IconName; size?: number; color: string; strokeWidth?: number }) {
  const common = { fill: 'none', stroke: color, strokeWidth } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'eye' ? (
        <>
          <Path {...common} d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <Circle {...common} cx={12} cy={12} r={3} />
        </>
      ) : name === 'scanQr' ? (
        <>
          <Rect {...common} x={3} y={3} width={7} height={7} />
          <Rect {...common} x={14} y={3} width={7} height={7} />
          <Rect {...common} x={3} y={14} width={7} height={7} />
          <Path {...common} d={PATHS.scanQrExtra} />
        </>
      ) : name === 'myQr' ? (
        <>
          <Rect {...common} x={4} y={4} width={16} height={16} rx={2} />
          <Path {...common} d={PATHS.qrSmall} />
        </>
      ) : name === 'clock' ? (
        <>
          <Circle {...common} cx={12} cy={12} r={9} />
          <Path {...common} d={PATHS.clockHands} />
        </>
      ) : (
        <Path {...common} d={PATHS[name]} />
      )}
    </Svg>
  );
}
