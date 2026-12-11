/**
 * Design tokens from the NEXUS UPI mobile artboards (390×844, design canvas
 * "NEXUS UPI Mobile"). Values are copied from the artboards' inline styles.
 */
export const colors = {
  background: '#F4F6FB',
  surface: '#FFFFFF',
  text: '#101B35',
  textSecondary: '#3D4659',
  textStrong: '#2B3550',
  textMuted: '#6B7488',
  placeholder: '#9AA3B5',

  primary: '#315CF5',
  primaryDark: '#2447C9',
  primarySoft: '#EEF2FF',

  border: '#E3E8F2',
  inputBorder: '#CBD3E1',
  divider: '#EEF1F7',
  hint: '#EEF1F7',

  success: '#12805C',
  successSoft: '#E7F6EF',
  successText: '#0E4D38',
  successStrong: '#0E6B4C',

  error: '#A52422',
  errorSoft: '#FDECEC',
  notificationDot: '#C8312F',

  pending: '#8A5300',
  pendingSoft: '#FFF7E6',
  pendingBorder: '#F3D9A4',
  pendingRing: '#E0A23A',
  pendingText: '#6B4A12',

  orangeSoft: '#FDF1E4',
  orange: '#8A4B00',

  // Dark surfaces: balance card, PIN header, scanner.
  navy: '#101B35',
  navyMid: '#1E3A8A',
  navyTile: '#1E2A4D',
  onDarkSecondary: '#B9C2D6',
  onDarkIcon: '#DCE2EE',
  scanner: '#0B1226',
  scanLine: '#5B82FF',
  white: '#FFFFFF',
} as const;

/** Balance card: linear-gradient(135deg, #101B35 0%, #1E3A8A 62%, #315CF5 100%). */
export const balanceGradient = {
  colors: [colors.navy, colors.navyMid, colors.primary],
  locations: [0, 0.62, 1],
} as const;

export const radii = { sm: 8, md: 10, lg: 12, xl: 16, xxl: 20, sheet: 24, pill: 999 } as const;

export const fonts = {
  regular: 'Inter',
  // Android picks the weight from fontWeight when the Inter family is bundled; system font otherwise.
} as const;

export const type = {
  h1: { fontSize: 22, fontWeight: '600' as const, color: colors.text },
  signIn: { fontSize: 26, fontWeight: '600' as const, letterSpacing: -0.26, color: colors.text },
  title: { fontSize: 18, fontWeight: '600' as const, color: colors.text },
  body: { fontSize: 15, color: colors.text },
  label: { fontSize: 14, fontWeight: '500' as const, color: colors.text },
  small: { fontSize: 13, color: colors.textSecondary },
  tiny: { fontSize: 12, color: colors.textSecondary },
  overline: { fontSize: 13, fontWeight: '600' as const, letterSpacing: 1.04, textTransform: 'uppercase' as const },
  amountXL: { fontSize: 36, fontWeight: '600' as const, letterSpacing: -0.72, color: colors.text },
} as const;

export const controls = { inputHeight: 52, buttonHeight: 52, secondaryButtonHeight: 48, touch: 44 } as const;
