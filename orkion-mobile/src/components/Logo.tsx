/**
 * The ORKION mark.
 *
 * Drawn rather than loaded from a PNG, so it stays crisp at any size and the
 * tile behind it can match whatever surface it sits on. The shape is a
 * rounded-square ring with one arc on the top right in brand blue — the ring
 * is the ownership journey, the arc is the part ORKION is watching.
 *
 * The ring is a stroked rounded rectangle, not a masked shape. An earlier
 * version used <Mask>, which renders fine on web but is a native view on
 * Android with its own lifecycle — and the app died on launch because of it.
 * Strokes need no <Defs>, no element ids (which would collide between the
 * several Logos on screen at once) and no mask units.
 */
import React from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Rect, Path } from "react-native-svg";

import { colors } from "@/theme";

interface LogoProps {
  /** Side of the mark in points. */
  size?: number;
  /** Rounded tile behind the mark; omit for a bare mark on its own surface. */
  tile?: string | null;
  /** Corner radius of that tile, as a fraction of size. */
  tileRadius?: number;
  ring?: string;
  arc?: string;
}

/* The ring's centre line, in the 100×100 box: a rounded square inset far
   enough that a 17.5-wide stroke lands between 5.75 and 94.25. */
const INSET = 14.25;
const SIDE = 71.5;
const R = 21;
const BAND = 17.5;
const FAR = INSET + SIDE; // 85.75

/** The top-right run of the ring, reaching `over` past the midpoints. */
function corner(over: number): string {
  return `M ${50 - over} ${INSET} H ${INSET + SIDE - R} A ${R} ${R} 0 0 1 ${FAR} ${
    INSET + R
  } V ${50 + over}`;
}

export default function Logo({
  size = 40,
  tile = null,
  tileRadius = 0.26,
  ring = "#ffffff",
  arc = colors.blue,
}: LogoProps) {
  // The break between white and blue reads as the tile colour, so on a bare
  // mark it has to be the surface the mark is sitting on.
  const gap = tile ?? colors.ink;

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        {tile ? (
          <Rect
            x="0"
            y="0"
            width="100"
            height="100"
            rx={tileRadius * 100}
            fill={tile}
          />
        ) : null}

        {/* the ring */}
        <Rect
          x={INSET}
          y={INSET}
          width={SIDE}
          height={SIDE}
          rx={R}
          fill="none"
          stroke={ring}
          strokeWidth={BAND}
        />

        {/* the two hairline breaks, then the arc between them */}
        <Path d={corner(7)} fill="none" stroke={gap} strokeWidth={BAND} />
        <Path d={corner(3.5)} fill="none" stroke={arc} strokeWidth={BAND} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
});
