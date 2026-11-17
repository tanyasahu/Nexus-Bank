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
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        display: ["40px", { lineHeight: "48px", fontWeight: "600" }],
        h1: ["32px", { lineHeight: "40px", fontWeight: "600" }],
        h2: ["24px", { lineHeight: "32px", fontWeight: "600" }],
        h3: ["18px", { lineHeight: "28px", fontWeight: "600" }],
        body: ["15px", { lineHeight: "24px", fontWeight: "400" }],
        small: ["13px", { lineHeight: "20px", fontWeight: "400" }],
        overline: ["12px", { lineHeight: "16px", fontWeight: "600" }],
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
