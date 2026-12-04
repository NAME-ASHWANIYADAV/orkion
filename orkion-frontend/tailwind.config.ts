import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // ORKION brand palette
        navy: {
          50: "#e8eaf6",
          100: "#c5cae9",
          200: "#9fa8da",
          300: "#7986cb",
          400: "#5c6bc0",
          500: "#1a237e",
          600: "#172082",
          700: "#0d1757",
          800: "#0a1142",
          900: "#060b2d",
        },
        teal: {
          50: "#e0f7f4",
          100: "#b2ebe4",
          200: "#80ded3",
          300: "#4dd0c2",
          400: "#26c6b4",
          500: "#00bfa5",
          600: "#00a896",
          700: "#008e7f",
          800: "#007568",
          900: "#004d40",
        },
        midnight: "#0a0e27",
        "soft-white": "#f8f9fc",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
