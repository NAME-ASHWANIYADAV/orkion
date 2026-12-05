import React from "react";
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ViewStyle,
  StyleProp,
  ActivityIndicator,
} from "react-native";
import { colors, radius } from "@/theme";

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Spoken instead of the label, when the label alone is not enough. */
  accessibilityLabel?: string;
  /** What happens on the tap, for a screen reader. */
  accessibilityHint?: string;
}

export default function Button({
  label,
  onPress,
  variant = "primary",
  loading = false,
  disabled = false,
  style,
  accessibilityLabel,
  accessibilityHint,
}: ButtonProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      style={[styles.base, styles[variant], (disabled || loading) && styles.disabled, style]}
    >
      {loading ? (
        <ActivityIndicator color={variant === "primary" ? "#000" : colors.teal} size="small" />
      ) : (
        <Text style={[styles.label, styles[`${variant}Text` as keyof typeof styles]]}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  base: {
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: colors.teal },
  secondary: { backgroundColor: "rgba(0,191,165,0.15)", borderWidth: 1, borderColor: `${colors.teal}40` },
  danger: { backgroundColor: `${colors.red}20`, borderWidth: 1, borderColor: `${colors.red}40` },
  ghost: { backgroundColor: "transparent" },
  disabled: { opacity: 0.4 },
  label: { fontSize: 15, fontWeight: "600" },
  primaryText: { color: "#000" },
  secondaryText: { color: colors.teal },
  dangerText: { color: colors.red },
  ghostText: { color: colors.textMuted },
});
