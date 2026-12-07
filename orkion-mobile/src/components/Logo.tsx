/**
 * The ORKION mark.
 *
 * Drawn rather than loaded from a PNG, so it stays crisp at any size and the
 * tile behind it can match whatever surface it sits on. The shape is a
 * rounded-square ring with one arc on the top right in brand blue — the ring
 * is the ownership journey, the arc is the part ORKION is watching.
 */
import React from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Defs, Mask, Rect, Path, G } from "react-native-svg";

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

/** A wedge from the centre, far enough out to clip anything in the box. */
function wedge(from: number, to: number): string {
  const c = 50;
  const r = 90;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const x1 = c + r * Math.cos(rad(from));
  const y1 = c + r * Math.sin(rad(from));
  const x2 = c + r * Math.cos(rad(to));
  const y2 = c + r * Math.sin(rad(to));
  return `M ${c} ${c} L ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2} Z`;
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
        <Defs>
          <Mask id="ring">
            <Rect x="0" y="0" width="100" height="100" fill="#000" />
            <Rect x="5.5" y="5.5" width="89" height="89" rx="28" fill="#fff" />
            <Rect x="23" y="23" width="54" height="54" rx="14.3" fill="#000" />
          </Mask>
        </Defs>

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

        <G mask="url(#ring)">
          <Rect x="0" y="0" width="100" height="100" fill={ring} />
          {/* the two hairline breaks, then the arc between them */}
          <Path d={wedge(-83, -7)} fill={gap} />
          <Path d={wedge(-79.5, -10.5)} fill={arc} />
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center" },
});
