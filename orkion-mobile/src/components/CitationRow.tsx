/**
 * Where a number in an answer came from.
 *
 * The audit's "the assistant must show its sources" check. Every figure the
 * assistant quotes arrives with a citation, and this renders them under the
 * bubble as "Next service · 12–26 Mar 2027" with the plain-words provenance
 * beneath it.
 *
 * Values arrive already formatted by the backend and are printed as they came:
 * re-deriving them here is how the app and the dealer console start disagreeing
 * about the same car.
 */
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "@/theme";

export interface Citation {
  label: string;
  value: string;
  source: string;
}

function isCitation(value: unknown): value is Citation {
  if (!value || typeof value !== "object") return false;
  const bag = value as Record<string, unknown>;
  return typeof bag.label === "string" && typeof bag.value === "string";
}

/**
 * Citations out of a logged decision's facts.
 *
 * The thread endpoint does not carry a message's citations, so after the app is
 * reopened the sources are read back out of the reason log instead — same row,
 * same numbers.
 */
export function citationsFromFacts(facts?: Record<string, unknown> | null): Citation[] {
  const raw = facts?.citations;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isCitation).map((c) => ({
    label: c.label,
    value: c.value,
    source: typeof c.source === "string" ? c.source : "",
  }));
}

interface CitationRowProps {
  citations?: Citation[] | null;
  /** Heading above the rows. Pass null for a bare list. */
  heading?: string | null;
}

export default function CitationRow({
  citations,
  heading = "Where this came from",
}: CitationRowProps) {
  if (!citations || citations.length === 0) return null;

  return (
    <View style={styles.wrap} accessibilityLabel="Where these figures came from">
      {heading ? <Text style={styles.heading}>{heading}</Text> : null}
      {citations.map((citation, index) => (
        <View key={`${citation.label}-${index}`} style={styles.row}>
          <Ionicons
            name="document-text-outline"
            size={12}
            color={colors.teal}
            style={styles.icon}
          />
          <View style={styles.body}>
            <Text style={styles.fact}>
              <Text style={styles.label}>{citation.label}</Text>
              <Text style={styles.separator}> · </Text>
              {citation.value}
            </Text>
            {citation.source ? <Text style={styles.source}>{citation.source}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: spacing.sm,
    padding: spacing.sm,
    gap: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  heading: {
    ...typography.caption,
    color: colors.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  row: { flexDirection: "row", gap: 6 },
  icon: { marginTop: 2 },
  body: { flex: 1 },
  fact: { ...typography.small, color: colors.text, lineHeight: 17 },
  label: { color: colors.textMuted },
  separator: { color: colors.textFaint },
  source: { ...typography.caption, lineHeight: 15, marginTop: 1 },
});
