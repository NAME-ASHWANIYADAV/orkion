export const colors = {
  midnight: "#0a0e27",
  navy: "#0d1757",
  teal: "#00bfa5",
  tealDark: "#009688",
  tealLight: "#4dd0c4",
  red: "#ef4444",
  yellow: "#facc15",
  orange: "#fb923c",
  amber: "#fbbf24",
  blue: "#60a5fa",
  purple: "#a78bfa",
  green: "#4ade80",

  // Cards / surfaces
  card: "rgba(13,23,87,0.6)",
  cardBorder: "rgba(255,255,255,0.08)",
  navBg: "rgba(10,14,39,0.95)",

  // Text
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.5)",
  textFaint: "rgba(255,255,255,0.3)",
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
};

export const typography = {
  h1: { fontSize: 24, fontWeight: "700" as const, color: colors.text },
  h2: { fontSize: 20, fontWeight: "600" as const, color: colors.text },
  h3: { fontSize: 16, fontWeight: "600" as const, color: colors.text },
  body: { fontSize: 14, fontWeight: "400" as const, color: colors.text },
  small: { fontSize: 12, fontWeight: "400" as const, color: colors.textMuted },
  caption: { fontSize: 11, fontWeight: "400" as const, color: colors.textFaint },
};
