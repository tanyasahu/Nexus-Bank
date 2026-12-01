import type { Config } from "tailwindcss";

// Design tokens from the owner's design canvas (docs/source-design/project/):
// Main.dc.html = design system v1, Refresh.dc.html = design system v2. Where
// they differ v2 wins (canvas, border, secondary text, radii, type scale,
// 48px targets). Token *names* are kept from v1 so existing pages keep working.
const config: Config = {
  darkMode: ["class"],
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Admin console v1 palette (TD module 06 §8.1). Used only under /admin.
        admin: {
          canvas: "#F6F8FC", surface: "#FFFFFF", border: "#E3E8F2", divider: "#EEF1F7",
          "input-border": "#CBD3E1", ink: "#101B35", "ink-2": "#2B3550", muted: "#5A6478", faint: "#9AA3B5",
          blue: "#315CF5", "blue-hover": "#2447C9", "blue-soft": "#EEF2FF", "blue-ink": "#2447C9",
          selected: "#F5F7FF", teal: "#16B8A6", amber: "#F2A33A", success: "#12805C", danger: "#C8312F",
          "ok-bg": "#E7F6EF", "ok-fg": "#0E6B4C", "warn-bg": "#FEF3E2", "warn-fg": "#8A4108",
          "fail-bg": "#FDECEC", "fail-fg": "#A52422", "info-fg": "#1E2F7A",
          "side-text": "#C3CBDC", "side-group": "#8E99B2", "side-active": "#1E2A4D", "side-badge": "#2E3A5C", "side-sub": "#9AA9C7",
        },
        "deep-navy": "#101B35", // Deep Navy: text, headers, nav (17.4:1 on white)
        "royal-blue": "#315CF5", // Royal Blue: primary actions, focus, selection (5.0:1)
        "royal-blue-ink": "#2447C9", // v2 link / active-text blue (7.0:1); hover #1A3399
        teal: "#16B8A6", // fills/charts only, text uses teal-text
        "teal-text": "#0B7A6E", // 5.4:1
        canvas: "#F4F6FB", // v2 canvas (v1 #F6F8FC)
        "ink-900": "#101B35",
        "ink-700": "#2B3550", // 12.6:1
        "slate-600": "#3D4659", // v2: secondary text never light grey (10.4:1); v1 #5A6478
        "slate-400": "#9AA3B5", // decorative / disabled only, never readable text
        border: "#DCE2EE", // v2 border (v1 #E3E8F2)
        "border-strong": "#B6C0D4", // v2 secondary-button outline
        "input-border": "#CBD3E1", // v2 input outline
        divider: "#EEF1F7", // row separators
        // Hero-surface accents (Refresh §6 / MobileDashboard balance card).
        hero: { mint: "#8FE3D8", "mint-strong": "#9DE6DC", periwinkle: "#C3CFFB", muted: "#B9C2D6", chip: "#1E2A4D" },
        success: "#12805C", // 5.0:1
        warning: "#B45309", // 5.0:1
        error: "#C8312F", // 5.3:1
        background: "#F4F6FB",
        foreground: "#101B35",
        primary: { DEFAULT: "#315CF5", foreground: "#FFFFFF" },
        secondary: { DEFAULT: "#101B35", foreground: "#FFFFFF" },
        destructive: { DEFAULT: "#C8312F", foreground: "#FFFFFF" },
        muted: { DEFAULT: "#F4F6FB", foreground: "#3D4659" },
        card: { DEFAULT: "#FFFFFF", foreground: "#101B35" },
        input: "#DCE2EE",
        ring: "#315CF5",
        // v2 Saffron Gold accent and its highlight surface (Refresh §6 "Highlight").
        gold: { DEFAULT: "#F5A524", bg: "#FEF6E4", border: "#F7DFA6", ink: "#5C3D00" },
        "body-secondary": "#3D4659", // v2 secondary text (10.4:1)
        // v2 module colours (Refresh §2): fill · tint · ink.
        module: {
          accounts: "#315CF5", "accounts-bg": "#EEF2FF", "accounts-ink": "#1A3399",
          payments: "#0FA394", "payments-bg": "#E3F6F3", "payments-ink": "#0A5C53",
          cards: "#5B4CE0", "cards-bg": "#EFEDFD", "cards-ink": "#3A2FA8",
          loans: "#9142D6", "loans-bg": "#F5ECFC", "loans-ink": "#5E2394",
          deposits: "#1F9D57", "deposits-bg": "#E6F6EC", "deposits-ink": "#135E35",
          insurance: "#E5604A", "insurance-bg": "#FDEDEA", "insurance-ink": "#97321F",
          investments: "#E08A00", "investments-bg": "#FEF4E2", "investments-ink": "#7A4A00",
          support: "#0E8AD0", "support-bg": "#E5F4FC", "support-ink": "#075780",
        },
        // v2 status set (Refresh §7): bg · fg (icon dot) · ink (text).
        status: {
          "done-bg": "#E6F6EC", done: "#1F9D57", "done-ink": "#135E35",
          "progress-bg": "#EEF2FF", progress: "#315CF5", "progress-ink": "#1A3399",
          "check-bg": "#FEF6E4", check: "#E08A00", "check-ink": "#5C3D00",
          "failed-bg": "#FDECEC", failed: "#C8312F", "failed-ink": "#8F1F1D",
          "info-bg": "#E5F4FC", info: "#0E8AD0", "info-ink": "#075780",
        },
        // Sidebar icon tiles (CustNav.dc.html `C` map): fill = icon stroke /
        // active accent, tint = tile + active row background.
        tile: {
          navy: "#101B35", "navy-bg": "#EEF1F7",
          blue: "#315CF5", "blue-bg": "#EEF2FF",
          teal: "#0FA394", "teal-bg": "#E3F6F3",
          indigo: "#5B4CE0", "indigo-bg": "#EFEDFD",
          violet: "#9142D6", "violet-bg": "#F5ECFC",
          green: "#1F9D57", "green-bg": "#E6F6EC",
          coral: "#E5604A", "coral-bg": "#FDEDEA",
          amber: "#E08A00", "amber-bg": "#FEF4E2",
          sky: "#0E8AD0", "sky-bg": "#E5F4FC",
          gold: "#C27C00", "gold-bg": "#FEF6E4",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        // v2 type scale (Refresh §3). Driven by CSS variables so comfort mode
        // (html[data-comfort]) can set Refresh's exact comfort sizes; values are
        // rem so the 120% comfort root also scales spacing (ADR-0013).
        display: ["var(--fs-display)", { lineHeight: "var(--lh-display)", fontWeight: "700" }],
        h1: ["var(--fs-h1)", { lineHeight: "var(--lh-h1)", fontWeight: "700" }],
        h2: ["var(--fs-h2)", { lineHeight: "var(--lh-h2)", fontWeight: "700" }],
        h3: ["var(--fs-h3)", { lineHeight: "var(--lh-h3)", fontWeight: "600" }],
        body: ["var(--fs-body)", { lineHeight: "var(--lh-body)", fontWeight: "400" }],
        button: ["var(--fs-button)", { lineHeight: "1.5rem", fontWeight: "600" }],
        small: ["var(--fs-small)", { lineHeight: "var(--lh-small)", fontWeight: "400" }],
        overline: ["var(--fs-label)", { lineHeight: "var(--lh-label)", fontWeight: "600" }],
      },
      borderRadius: {
        // v2: "Radius 12-16px: softer, friendlier shapes".
        badge: "6px", // v1 4px
        control: "12px", // v1 8px (inputs, buttons, nav rows)
        card: "16px", // v1 12px
        modal: "20px", // v1 16px (also large section panels)
        pill: "9999px",
      },
      spacing: {
        18: "72px",
        control: "var(--control-h)",
      },
      backgroundImage: {
        // v2 hero gradient: navy → #1E3A8A → royal.
        hero: "linear-gradient(135deg, #101B35 0%, #1E3A8A 62%, #315CF5 100%)",
        "logo-tile": "linear-gradient(135deg, #101B35, #315CF5)",
        avatar: "linear-gradient(135deg, #315CF5, #16B8A6)",
      },
      boxShadow: {
        e0: "0 0 0 1px #DCE2EE",
        e1: "0 1px 2px rgba(16, 27, 53, 0.06), 0 1px 3px rgba(16, 27, 53, 0.08)", // Main E1
        e2: "0 12px 32px rgba(16, 27, 53, 0.14)", // Main E2
        primary: "0 6px 16px rgba(49, 92, 245, 0.28)", // v2 primary button glow
        focus: "0 0 0 4px rgba(49, 92, 245, 0.25)", // v2 focus ring
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
