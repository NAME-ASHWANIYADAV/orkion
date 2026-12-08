/**
 * The ORKION mark.
 *
 * A plain <Image> over a coloured tile. It was SVG twice over — first with a
 * <Mask>, then with strokes — and the app died on launch on a real phone both
 * times. The mark sits on the login screen, so whatever react-native-svg was
 * doing there took the app down before anything could be seen. An Image is a
 * View and a bitmap: nothing to go wrong at startup. assets/logo.png is 512px
 * and transparent, which is sharp enough for every size we draw it at.
 */
import React from "react";
import { View, Image, StyleSheet } from "react-native";

import { colors } from "@/theme";

interface LogoProps {
  /** Side of the mark in points. */
  size?: number;
  /** Rounded tile behind the mark; omit for a bare mark on its own surface. */
  tile?: string | null;
  /** Corner radius of that tile, as a fraction of size. */
  tileRadius?: number;
}

export default function Logo({ size = 40, tile = null, tileRadius = 0.26 }: LogoProps) {
  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: size * tileRadius,
          backgroundColor: tile ?? "transparent",
        },
      ]}
    >
      <Image
        source={require("../../assets/logo.png")}
        style={{ width: size, height: size }}
        resizeMode="contain"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
