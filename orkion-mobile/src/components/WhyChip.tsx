/**
 * t("why.whySeeing") — the one chip that explains anything.
 *
 * The audit found no way for an owner to ask why a card, an offer, a tip or a
 * reminder was on their screen. This chip sits next to any of them.
 *
 * It is deliberately self-contained: it keeps its own modal, its own loading
 * state and its own copy, so a screen can drop it in without wiring anything.
 *
 * - With a `decisionId` it reads the reason the engine already logged, through
 *   `privacy.why`, and shows the summary, the plain-language reasons and the
 *   facts behind them.
 * - With only `ruleIds` or `plain` it shows those straight away, with no
 *   network call, which is what the service-due card and the timeline do.
 */
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { privacy } from "@/api";
import type { WhyThis } from "@/api";
import { t } from "@/i18n";
import { fmtLabel } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

interface WhyChipProps {
  /** A logged decision. When set, the full reason is fetched on first tap. */
  decisionId?: string | null;
  /** Rule ids to show when there is no decision to read. */
  ruleIds?: string[];
  /** Plain-language reasons to show when there is no decision to read. */
  plain?: string[];
  /** Icon only, for tight rows. The label is still read out by TalkBack. */
  compact?: boolean;
}

const LABEL = t("why.whySeeing");

/** Facts arrive as a loose object. Render whatever is in it, readably. */
function factValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString("en-IN");
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(factValue).join(", ");
  return JSON.stringify(value);
}

export default function WhyChip({
  decisionId,
  ruleIds = [],
  plain = [],
  compact = false,
}: WhyChipProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<WhyThis | null>(null);
  const [failed, setFailed] = useState(false);

  const show = useCallback(async () => {
    setOpen(true);
    if (!decisionId || detail || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      setDetail(await privacy.why(decisionId));
    } catch {
      // The chip still has something to say: fall back to what it was given.
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [decisionId, detail, loading]);

  const reasons = detail?.reasons?.length ? detail.reasons : plain;
  const rules = detail?.rule_ids?.length ? detail.rule_ids : ruleIds;
  const facts = detail?.facts ? Object.entries(detail.facts) : [];

  if (!decisionId && reasons.length === 0 && rules.length === 0) return null;

  return (
    <>
      <TouchableOpacity
        onPress={show}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={LABEL}
        accessibilityHint={t("why.a11yOpen")}
        style={[styles.chip, compact && styles.chipCompact]}
        hitSlop={8}
      >
        <Ionicons name="help-circle-outline" size={13} color={colors.textMuted} />
        {compact ? null : <Text style={styles.chipText}>{LABEL}</Text>}
      </TouchableOpacity>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setOpen(false)}
          accessibilityRole="button"
          accessibilityLabel={t("why.a11yClose")}
        >
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>{detail?.title ?? LABEL}</Text>
              <TouchableOpacity
                onPress={() => setOpen(false)}
                accessibilityRole="button"
                accessibilityLabel={t("common.close")}
                hitSlop={10}
              >
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.sheetBody} contentContainerStyle={styles.sheetContent}>
              {loading ? (
                <View style={styles.loading}>
                  <ActivityIndicator color={colors.teal} />
                  <Text style={styles.loadingText}>Reading the reason we logged</Text>
                </View>
              ) : null}

              {detail?.summary ? <Text style={styles.summary}>{detail.summary}</Text> : null}

              {failed ? (
                <Text style={styles.note}>
                  We could not reach the full record just now. Here is what the screen
                  already knows.
                </Text>
              ) : null}

              {reasons.length > 0 ? (
                <View style={styles.reasons}>
                  {reasons.map((line, i) => (
                    <View key={`${i}-${line}`} style={styles.bulletRow}>
                      <Text style={styles.bullet}>•</Text>
                      <Text style={styles.bulletText}>{line}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {!loading && reasons.length === 0 ? (
                <Text style={styles.note}>
                  No reason was logged against this one. The rules behind it are listed
                  below.
                </Text>
              ) : null}

              {facts.length > 0 ? (
                <View style={styles.factsBlock}>
                  <Text style={styles.sectionLabel}>What this was based on</Text>
                  {facts.map(([key, value]) => (
                    <View key={key} style={styles.factRow}>
                      <Text style={styles.factLabel}>{fmtLabel(key)}</Text>
                      <Text style={styles.factValue}>{factValue(value)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {rules.length > 0 ? (
                <View style={styles.factsBlock}>
                  <Text style={styles.sectionLabel}>Rules behind it</Text>
                  <View style={styles.ruleRow}>
                    {rules.map((id) => (
                      <View
                        key={id}
                        style={styles.rulePill}
                        accessibilityRole="text"
                        accessibilityLabel={t("why.rule", { id })}
                      >
                        <Text style={styles.ruleText}>{id}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              <Text style={styles.footer}>
                {detail?.footer ??
                  t("why.fromRules")}
              </Text>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  chipCompact: { paddingHorizontal: 5 },
  chipText: { ...typography.caption, color: colors.textMuted },

  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.navy,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    maxHeight: "80%",
    paddingBottom: spacing.lg,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  sheetTitle: { ...typography.h3, flex: 1 },
  sheetBody: { maxHeight: 520 },
  sheetContent: { padding: spacing.md, gap: spacing.md },

  loading: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  loadingText: { ...typography.small },

  summary: { ...typography.body, lineHeight: 20 },
  note: { ...typography.small, lineHeight: 18 },

  reasons: { gap: 6 },
  bulletRow: { flexDirection: "row", gap: spacing.sm },
  bullet: { ...typography.body, color: colors.teal },
  bulletText: { ...typography.body, flex: 1, lineHeight: 20 },

  factsBlock: { gap: 6 },
  sectionLabel: {
    ...typography.caption,
    color: colors.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  factRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.04)",
  },
  factLabel: { ...typography.small, flex: 1 },
  factValue: { ...typography.small, color: colors.text, flexShrink: 0, maxWidth: "55%", textAlign: "right" },

  ruleRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  rulePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  ruleText: { ...typography.caption, color: colors.textMuted },

  footer: { ...typography.caption, lineHeight: 16 },
});
