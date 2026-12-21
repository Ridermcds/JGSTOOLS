/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Segoe UI Variable Display"',
          '"Segoe UI Variable"',
          '"Inter"',
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: [
          '"SF Mono"',
          '"JetBrains Mono"',
          '"Cascadia Code"',
          "ui-monospace",
          "monospace",
        ],
      },
      colors: {
        apple: {
          blue: "#0A84FF",
          cyan: "#64D2FF",
          green: "#30D158",
          orange: "#FF9F0A",
          red: "#FF453A",
          gold: "#FFD680",
          amber: "#F59E0B",
        },
      },
      borderRadius: {
        "glass-sm": "16px",
        "glass-md": "22px",
        "glass-lg": "26px",
        "glass-xl": "28px",
      },
    },
  },
  plugins: [],
};
