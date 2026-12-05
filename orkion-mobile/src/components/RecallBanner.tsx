/**
 * The safety recall banner.
 *
 * The audit found no recall text anywhere in the shipped app. A recall is a
 * safety matter, so this sits above everything else on Home and on My Car, it
 * never gets collapsed behind a tap, and it says plainly that the work costs
 * the owner nothing.
 */
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { RecallItem } from "@/api";
import { fmtDate } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

interface RecallBannerProps {
  recalls: RecallItem[];
  /** Called with the vehicle-recall id — `recall.id`, not `recall.recall_id`. */
  onBook: (vehicleRecallId: string) => void;
}

/** Red for anything urgent, amber for the rest. Never a quiet grey. */
function tone(severity?: string | null) {
  const value = (severity ?? "normal").toLowerCase();
  if (value === "critical" || value === "high") {
    return { color: colors.red, icon: "warning" as const, label: "Safety recall" };
  }
  return { color: colors.amber, icon: "alert-circle" as const, label: "Recall notice" };
}

export default function RecallBanner({ recalls, onBook }: RecallBannerProps) {
  if (!recalls || recalls.length === 0) return null;

  return (
    <View style={styles.wrap}>
      {recalls.map((recall) => {
        const t = tone(recall.severity);
        const booking = (recall.status ?? "open").toLowerCase() === "booking";
        return (
          <View
            key={recall.id}
            style={[styles.card, { borderColor: `${t.color}55`, backgroundColor: `${t.color}12` }]}
            accessibilityRole="summary"
            accessibilityLabel={`${t.label} ${recall.code}. ${recall.title}. This work is free of charge.`}
          >
            <View style={styles.head}>
              <Ionicons
                name={t.icon}
                size={20}
                color={t.color}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              <View style={styles.headText}>
                <Text style={[styles.kicker, { color: t.color }]}>
                  {t.label} · {recall.code}
                </Text>
                <Text style={styles.title}>{recall.title}</Text>
              </View>
            </View>

            {recall.remedy ? (
              <Text style={styles.remedy}>
                <Text style={styles.remedyLabel}>The fix: </Text>
                {recall.remedy}
              </Text>
            ) : recall.description ? (
              <Text style={styles.remedy}>{recall.description}</Text>
            ) : null}

            <Text style={styles.free}>
              The work is free of charge. Parts and labour are paid by the manufacturer.
            </Text>

            {recall.issued_date ? (
              <Text style={styles.issued}>Notice issued {fmtDate(recall.issued_date)}</Text>
            ) : null}

            <TouchableOpacity
              onPress={() => onBook(recall.id)}
              activeOpacity={0.8}
              style={[styles.action, { borderColor: `${t.color}66`, backgroundColor: `${t.color}1f` }]}
              accessibilityRole="button"
              accessibilityLabel={
                booking
                  ? `Continue booking the fix for recall ${recall.code}`
                  : `Book the fix for recall ${recall.code}, free of charge`
              }
            >
              <Ionicons
                name="calendar-outline"
                size={15}
                color={t.color}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              <Text style={[styles.actionText, { color: t.color }]}>
                {booking ? "Continue the booking" : "Book the fix"}
              </Text>
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  head: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  headText: { flex: 1 },
  kicker: { ...typography.caption, fontWeight: "700", letterSpacing: 0.5 },
  title: { ...typography.body, fontWeight: "700", marginTop: 2, lineHeight: 19 },
  remedy: { ...typography.small, color: colors.text, lineHeight: 18 },
  remedyLabel: { color: colors.textMuted },
  free: { ...typography.small, lineHeight: 18 },
  issued: { ...typography.caption },
  action: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 10,
    marginTop: 2,
  },
  actionText: { fontSize: 14, fontWeight: "700" },
});
