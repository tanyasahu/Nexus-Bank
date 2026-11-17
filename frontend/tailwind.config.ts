import type { Config } from "tailwindcss";

// Color tokens sourced from docs/source-pdfs/ui-reference.txt §01 COLOR TOKENS.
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
        "deep-navy": "#101B35", // color.brand.primary — nav, headings, primary text
        "royal-blue": "#315CF5", // color.brand.secondary — actions, links, focus, selection
        teal: "#16B8A6", // color.brand.accent — fills/charts only, text uses teal-text
        "teal-text": "#0B7A6E",
        canvas: "#F6F8FC", // color.bg.canvas — app background, cards are white
        "ink-900": "#101B35",
        "ink-700": "#2B3550",
        "slate-600": "#5A6478",
        "slate-400": "#9AA3B5",
        border: "#E3E8F2",
        success: "#12805C",
        warning: "#B45309",
        error: "#C8312F",
        background: "#F6F8FC",
        foreground: "#101B35",
        primary: {
          DEFAULT: "#315CF5",
          foreground: "#FFFFFF",
        },
        secondary: {
          DEFAULT: "#101B35",
          foreground: "#FFFFFF",
        },
        destructive: {
          DEFAULT: "#C8312F",
          foreground: "#FFFFFF",
        },
        muted: {
          DEFAULT: "#F6F8FC",
          foreground: "#5A6478",
        },
        card: {
          DEFAULT: "#FFFFFF",
          foreground: "#101B35",
        },
        input: "#E3E8F2",
        ring: "#315CF5",
        // Design system v2 (ui-reference.txt "DESIGN SYSTEM v2"): warm accent + per-module colours.
        gold: "#F5A524",
        "body-secondary": "#3D4659", // v2 rule: secondary text never light grey (10.4:1)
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
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        // rem-based so comfort mode (root font-size 120%, ADR-0013) scales every size.
        display: ["2.5rem", { lineHeight: "3rem", fontWeight: "700" }],
        h1: ["2rem", { lineHeight: "2.5rem", fontWeight: "700" }],
        h2: ["1.5rem", { lineHeight: "2rem", fontWeight: "600" }],
        h3: ["1.125rem", { lineHeight: "1.75rem", fontWeight: "600" }],
        body: ["0.9375rem", { lineHeight: "1.5rem", fontWeight: "400" }],
        small: ["0.875rem", { lineHeight: "1.25rem", fontWeight: "400" }],
        overline: ["0.75rem", { lineHeight: "1rem", fontWeight: "600" }],
      },
      borderRadius: {
        badge: "4px",
        control: "8px",
        card: "12px",
        modal: "16px",
        pill: "9999px",
      },
      spacing: {
        18: "72px",
        control: "var(--control-h)",
      },
      backgroundImage: {
        hero: "linear-gradient(135deg, #101B35 0%, #315CF5 100%)",
      },
      boxShadow: {
        e0: "0 0 0 1px #E3E8F2",
        e1: "0 4px 12px rgba(16, 27, 53, 0.08)",
        e2: "0 12px 32px rgba(16, 27, 53, 0.16)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
