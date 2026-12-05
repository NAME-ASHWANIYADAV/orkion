import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, ActivityIndicator } from "react-native";
import { onServerState, ServerState } from "@/api/client";
import { useI18n } from "@/i18n";
import { colors, radius, spacing } from "@/theme";

/**
 * A honest cold-start state.
 *
 * The demo server sleeps when idle and takes about a minute to come back.
 * Without this the app shows a spinner that looks like a hang, which is what
 * the audit flagged. Nothing here blocks the screen — it sits above it.
 */
export default function ServerBanner() {
  const { t } = useI18n();
  const [state, setState] = useState<ServerState>("ready");

  useEffect(() => onServerState(setState), []);

  if (state === "ready") return null;

  const unreachable = state === "unreachable";
  return (
    <View style={[styles.wrap, unreachable && styles.wrapError]}>
      {unreachable ? null : <ActivityIndicator size="small" color={colors.teal} />}
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>
          {unreachable ? t("common.offline") : t("common.waking")}
        </Text>
        <Text style={styles.body}>
          {unreachable
            ? "We could not reach ORKION. Check your connection and pull to refresh."
            : t("common.wakingBody")}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  wrapError: {
    backgroundColor: `${colors.red}14`,
    borderColor: `${colors.red}40`,
  },
  title: { color: colors.text, fontSize: 13, fontWeight: "600" },
  body: { color: colors.textMuted, fontSize: 11, marginTop: 1, lineHeight: 15 },
});
