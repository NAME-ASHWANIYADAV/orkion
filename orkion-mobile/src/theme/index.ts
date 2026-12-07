/**
 * One palette, read by every screen.
 *
 * The app was white-on-midnight. It now reads as paper: a light grey page,
 * white cards, near-black ink. Almost nothing outside this file names a
 * colour, so the whole app turned over when these values did.
 *
 * Two surfaces stay dark on purpose — the slide-out menu and the raised tab
 * button — because the car and the navigation should sit visually *behind*
 * the page rather than beside it. Those read `colors.ink*` rather than
 * inventing their own values.
 */

import { Dimensions } from "react-native";

/**
 * One scale for the whole app.
 *
 * The screens were drawn at 390 points wide. On a 320-point phone every fixed
 * size — type, padding, the gap between cards — is a tenth too big for the
 * room it has, which is how a heading loses its last word and a button walks
 * off the edge. Everything below is measured against that width instead, and
 * clamped so a large phone does not simply get giant text.
 */
const SCREEN_W = Dimensions.get("window").width;
export const uiScale = Math.min(1.06, Math.max(0.84, SCREEN_W / 390));
/** A size in points, scaled to this screen. */
export const fs = (n: number) => Math.round(n * uiScale);
/** Room between things, which should shrink less than type does. */
const sp = (n: number) => Math.round(n * Math.min(1.04, Math.max(0.9, uiScale)));

const ink = "#0f1b33"; // near-black navy: body text and dark surfaces
const teal = "#00a98f";

export const colors = {
  /* The page itself */
  page: "#eef1f6",
  pageAlt: "#e6eaf2",

  /* Accents */
  teal,
  tealDark: "#00836f",
  tealLight: "#d6f3ec",
  red: "#e5484d",
  redLight: "#fdeaea",
  yellow: "#e0a800",
  orange: "#ef7c26",
  orangeLight: "#fdeee1",
  amber: "#d99000",
  amberLight: "#fdf2da",
  blue: "#2f6bf0",
  blueLight: "#e6edfe",
  purple: "#7c5cf0",
  purpleLight: "#eee9fe",
  green: "#17a34a",
  greenLight: "#e3f6ea",

  /* Cards and surfaces */
  card: "#ffffff",
  cardAlt: "#f6f8fc",
  cardBorder: "rgba(15,27,51,0.08)",
  divider: "rgba(15,27,51,0.06)",
  navBg: "#ffffff",

  /* The two deliberately dark surfaces */
  ink,
  inkDeep: "#0a1222",
  inkCard: "#17243f",
  inkBorder: "rgba(255,255,255,0.10)",
  inkText: "#ffffff",
  inkMuted: "rgba(255,255,255,0.58)",
  inkFaint: "rgba(255,255,255,0.34)",

  /* Text */
  text: ink,
  textMuted: "rgba(15,27,51,0.58)",
  textFaint: "rgba(15,27,51,0.36)",

  /* Thirty screens still name these two for their page and their cards. They
     point at the light surfaces now, so those screens turned over with the
     palette instead of needing thirty edits. The genuinely dark surfaces name
     `ink*` above and are unaffected. */
  midnight: "#eef1f6",
  navy: "#ffffff",
};

export const spacing = {
  xs: sp(4),
  sm: sp(8),
  md: sp(16),
  lg: sp(24),
  xl: sp(32),
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  full: 999,
};

export const typography = {
  h1: { fontSize: fs(24), fontWeight: "700" as const, color: colors.text },
  h2: { fontSize: fs(20), fontWeight: "700" as const, color: colors.text },
  h3: { fontSize: fs(16), fontWeight: "600" as const, color: colors.text },
  body: { fontSize: fs(14), fontWeight: "400" as const, color: colors.text },
  small: { fontSize: fs(12), fontWeight: "400" as const, color: colors.textMuted },
  caption: { fontSize: fs(11), fontWeight: "400" as const, color: colors.textFaint },
};

/** The soft lift every white card sits on. */
export const shadow = {
  card: {
    shadowColor: "#0f1b33",
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  raised: {
    shadowColor: "#0f1b33",
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
};

/** Part-health and status colours, so one status looks the same everywhere. */
export const statusColor: Record<string, { fg: string; bg: string }> = {
  good: { fg: colors.green, bg: colors.greenLight },
  watch_soon: { fg: colors.amber, bg: colors.amberLight },
  due: { fg: colors.red, bg: colors.redLight },
  overdue: { fg: colors.red, bg: colors.redLight },
};
