/**
 * The car, with every part you can tap.
 *
 * The server already returns an `x` and `y` between 0 and 1 for each of the
 * twelve parts it tracks, which is exactly where that part sits on the car.
 * This draws the car and puts a dot at each of those points, coloured by the
 * part's real condition — green, amber, red — so the picture is the data
 * rather than a decoration beside it. Tapping a dot opens the same figures the
 * health report shows.
 *
 * It is a drawing, not a photograph and not a WebGL model: a three-quarter
 * view built from paths, so it is a few kilobytes, renders the same on every
 * phone, and needs no asset to download. The badge says "live" because the
 * dots move with the data, and does not claim to be anything else.
 */
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  Stop,
} from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import Car3D from "./Car3D";
import { useI18n } from "@/i18n";
import { fmtLabel, partName } from "@/lib/format";
import { colors, radius, spacing, statusColor, typography } from "@/theme";

export interface CarPart {
  key: string;
  label: string;
  status: string;
  status_label?: string;
  life_used_pct?: number;
  reading?: number | null;
  unit?: string | null;
  action_label?: string | null;
  x?: number | null;
  y?: number | null;
}

interface Props {
  parts: CarPart[];
  /** Body colour, from the car's own paint where the server knows it. */
  paint?: string | null;
  selected?: string | null;
  onSelect?: (key: string | null) => void;
}

/** The car's paint, mapped to something that reads on a light card. */
function bodyColour(paint?: string | null): { light: string; dark: string } {
  const name = (paint || "").toLowerCase();
  const table: Array<[string, string, string]> = [
    ["white", "#dfe5ee", "#b9c2d1"],
    ["silver", "#d7dce4", "#aeb6c4"],
    ["grey", "#aab2c0", "#7e8798"],
    ["gray", "#aab2c0", "#7e8798"],
    ["black", "#39404f", "#20252f"],
    ["red", "#e0574f", "#b2362f"],
    ["blue", "#2f6bf0", "#1b47ab"],
    ["green", "#1f9d6b", "#15714c"],
    ["orange", "#ef7c26", "#c05a12"],
    ["brown", "#8a6a4f", "#5f4733"],
  ];
  for (const [needle, light, dark] of table) {
    if (name.includes(needle)) return { light, dark };
  }
  return { light: "#2f6bf0", dark: "#1b47ab" };
}

const VIEW_W = 360;
const VIEW_H = 190;

/**
 * Where each dot sits, in the same units the car is drawn in.
 *
 * The server's x and y describe a plan view — the car seen from above. This is
 * a side three-quarter view, so those numbers would scatter the dots across
 * the windows and off the nose. Each part is placed on the panel it actually
 * lives behind: the five engine items spread across the bonnet rather than
 * stacking on one point, the wipers at the base of the screen, the brakes at
 * the wheel they stop. Anything the server adds later that is not named here
 * still gets a dot, from its own x and y.
 *
 * The car faces left, so the front wheel is the left one.
 */
const SPOT: Record<string, { x: number; y: number }> = {
  // bonnet, spread over two rows so five dots do not pile up
  coolant: { x: 56, y: 104 },
  battery: { x: 79, y: 100 },
  air_filter: { x: 99, y: 107 },
  engine_oil: { x: 57, y: 125 },
  brake_fluid: { x: 80, y: 126 },

  wipers: { x: 110, y: 88 },
  cabin_filter: { x: 150, y: 100 },
  clutch: { x: 152, y: 128 },
  suspension: { x: 236, y: 126 },

  brake_pads: { x: 72, y: 129 },
  tyre_front: { x: 104, y: 155 },
  tyre_rear: { x: 266, y: 155 },
};

export default function CarMap({ parts, paint, selected, onSelect }: Props) {
  const { t } = useI18n();
  const body = bodyColour(paint);
  // An SVG keeps its aspect ratio and centres itself, which would leave empty
  // bands above and below the car — and the touch targets are laid over the
  // box, not the drawing, so every tap would miss by the height of a band. The
  // box is given the drawing's exact ratio instead, so a dot's position and
  // its tap target are the same number.
  const [width, setWidth] = useState(0);
  const height = width ? (width * VIEW_H) / VIEW_W : 170;

  /* The model is the default view. The flat diagram stays one tap away and
     takes over by itself where the device gives us no WebGL context, so the
     car is never simply missing. */
  const [threeD, setThreeD] = useState(true);
  const [glFailed, setGlFailed] = useState(false);
  const showModel = threeD && !glFailed;

  const dots = useMemo(
    () =>
      parts.map((part) => {
        const placed = SPOT[part.key];
        // Named parts are already in drawing units; anything else is the
        // server's 0–1 pair, kept inside the body.
        return {
          part,
          x: placed ? placed.x / VIEW_W : Math.min(0.9, Math.max(0.1, part.x ?? 0.5)),
          y: placed ? placed.y / VIEW_H : Math.min(0.85, Math.max(0.3, part.y ?? 0.5)),
        };
      }),
    [parts]
  );

  const chosen = dots.find((d) => d.part.key === selected) ?? null;

  return (
    <View style={{ gap: spacing.sm }}>
    <View
      style={{ height: showModel ? Math.max(height, 240) : height }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {showModel ? (
        <Car3D
          parts={parts}
          paint={paint}
          selected={selected}
          onSelect={(key) => onSelect?.(key)}
          onUnsupported={() => setGlFailed(true)}
        />
      ) : (
      <>
      <Svg width="100%" height="100%" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}>
        <Defs>
          <LinearGradient id="body" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={body.light} />
            <Stop offset="1" stopColor={body.dark} />
          </LinearGradient>
          <LinearGradient id="glass" x1="0" y1="0" x2="0.4" y2="1">
            <Stop offset="0" stopColor="#223049" />
            <Stop offset="1" stopColor="#415571" />
          </LinearGradient>
        </Defs>

        {/* the shadow the car sits in */}
        <Ellipse cx="180" cy="162" rx="132" ry="13" fill="rgba(15,27,51,0.10)" />

        {/* body: bonnet, cabin, boot, in one silhouette */}
        <Path
          d="M44 128
             C40 112 42 100 56 95
             L92 82
             C104 60 124 50 158 48
             L214 48
             C246 49 266 60 280 82
             L312 94
             C326 100 328 112 324 128
             C322 136 314 140 304 140
             L64 140
             C54 140 46 136 44 128 Z"
          fill="url(#body)"
        />

        {/* glasshouse */}
        <Path
          d="M104 82 C116 64 132 57 160 56 L212 56 C240 57 256 65 268 82 Z"
          fill="url(#glass)"
        />
        {/* the pillar between the two windows */}
        <Path d="M182 57 L188 57 L188 82 L182 82 Z" fill={body.dark} opacity={0.9} />

        {/* a highlight along the doors, so the panel reads as metal */}
        <Path
          d="M70 112 L300 112"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth={2}
          strokeLinecap="round"
        />
        {/* door shut lines */}
        <Path d="M152 88 L152 136" stroke="rgba(15,27,51,0.18)" strokeWidth={1.5} />
        <Path d="M226 88 L226 136" stroke="rgba(15,27,51,0.18)" strokeWidth={1.5} />
        {/* handles */}
        <Path d="M160 104 h16" stroke="rgba(255,255,255,0.5)" strokeWidth={3} strokeLinecap="round" />
        <Path d="M234 104 h16" stroke="rgba(255,255,255,0.5)" strokeWidth={3} strokeLinecap="round" />

        {/* lamps */}
        <Path d="M46 104 q10 -6 20 -4 l0 11 q-12 2 -20 0 Z" fill="#f4f7ff" opacity={0.92} />
        <Path d="M322 104 q-10 -6 -20 -4 l0 11 q12 2 20 0 Z" fill="#ff6b5a" opacity={0.85} />

        {/* wheels */}
        <G>
          <Circle cx="104" cy="140" r="25" fill="#171d28" />
          <Circle cx="104" cy="140" r="12" fill="#c3ccd9" />
          <Circle cx="104" cy="140" r="5" fill="#8b94a3" />
          <Circle cx="266" cy="140" r="25" fill="#171d28" />
          <Circle cx="266" cy="140" r="12" fill="#c3ccd9" />
          <Circle cx="266" cy="140" r="5" fill="#8b94a3" />
        </G>

        {/* the parts */}
        {dots.map(({ part, x, y }) => {
          const tone = statusColor[part.status] ?? statusColor.good;
          const isOn = part.key === selected;
          return (
            <G key={part.key}>
              {isOn ? (
                <Circle cx={x * VIEW_W} cy={y * VIEW_H} r={14} fill={tone.fg} opacity={0.18} />
              ) : null}
              <Circle
                cx={x * VIEW_W}
                cy={y * VIEW_H}
                r={isOn ? 8 : 6.5}
                fill="#ffffff"
                stroke={tone.fg}
                strokeWidth={isOn ? 4 : 3}
              />
            </G>
          );
        })}
      </Svg>

      {/* The tap targets. SVG hit areas are unreliable across platforms, so the
          touchables are plain views laid over the drawing at the same points. */}
      {dots.map(({ part, x, y }) => (
        <TouchableOpacity
          key={part.key}
          accessibilityRole="button"
          accessibilityLabel={`${partName(part)}, ${fmtLabel(part.status)}`}
          onPress={() => onSelect?.(part.key === selected ? null : part.key)}
          style={[
            styles.hit,
            { left: `${x * 100}%`, top: `${y * 100}%` },
          ]}
        />
      ))}
      </>
      )}

      {/* Which view you are looking at, and the way back to the other one. */}
      <TouchableOpacity
        style={styles.toggle}
        activeOpacity={0.85}
        onPress={() => setThreeD((on) => !on)}
        disabled={glFailed}
        accessibilityRole="button"
        accessibilityLabel={
          showModel ? "Show the flat parts diagram" : "Show the car in 3D"
        }
      >
        <Ionicons
          name={showModel ? "list-outline" : "cube-outline"}
          size={13}
          color={colors.text}
        />
        <Text style={styles.toggleText}>{showModel ? t("home.parts") : t("home.3d")}</Text>
      </TouchableOpacity>
    </View>

      {/* Under the car rather than over it: an overlay hid the wheels and the
          very dot that had just been tapped. */}
      {chosen ? (
        <View style={styles.callout}>
          <View style={styles.calloutCard}>
            <View style={styles.calloutTop}>
              <Text style={styles.calloutTitle} numberOfLines={1}>
                {partName(chosen.part)}
              </Text>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: (statusColor[chosen.part.status] ?? statusColor.good).bg },
                ]}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: (statusColor[chosen.part.status] ?? statusColor.good).fg },
                  ]}
                >
                  {fmtLabel(chosen.part.status)}
                </Text>
              </View>
            </View>
            <Text style={styles.calloutBody} numberOfLines={2}>
              {[
                chosen.part.reading != null
                  ? `About ${chosen.part.reading}${chosen.part.unit ? ` ${chosen.part.unit}` : ""}`
                  : null,
                chosen.part.life_used_pct != null
                  ? `${Math.round(chosen.part.life_used_pct)}% used`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ") || chosen.part.action_label || "Measured at the last visit."}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const HIT = 36;

const styles = StyleSheet.create({
  hit: {
    position: "absolute",
    width: HIT,
    height: HIT,
    marginLeft: -HIT / 2,
    marginTop: -HIT / 2,
  },
  toggle: {
    position: "absolute",
    right: 0,
    top: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.cardAlt,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  toggleText: { fontSize: 11, fontWeight: "700", color: colors.text },
  callout: {},
  calloutCard: {
    backgroundColor: colors.cardAlt,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  calloutTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  calloutTitle: { ...typography.h3, flex: 1 },
  pill: { borderRadius: radius.full, paddingHorizontal: 9, paddingVertical: 3 },
  pillText: { fontSize: 11, fontWeight: "700" },
  calloutBody: { ...typography.small, marginTop: 2 },
});
