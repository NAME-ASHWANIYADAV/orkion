import React from "react";
import { View, ViewStyle, StyleProp, StyleSheet } from "react-native";
import { colors, radius } from "@/theme";

interface CardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  variant?: "default" | "highlight" | "danger";
}

export default function Card({ children, style, variant = "default" }: CardProps) {
  return (
    <View style={[styles.base, styles[variant], style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  default: {},
  highlight: {
    borderColor: `${colors.teal}40`,
    backgroundColor: `${colors.teal}08`,
  },
  danger: {
    borderColor: `${colors.red}40`,
    backgroundColor: `${colors.red}08`,
  },
});
