import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { privacy, clearTokens } from "@/api";
import type { DecisionItem, WhyThis } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { fmtDate, fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Privacy: what we sent, why you saw it, what you agreed to, and deletion.
 *
 * The audit found no "Why am I seeing this?" anywhere, no count of what had
 * been sent, and no way to be forgotten. Every figure on this screen is read
 * from the server's own records — nothing is recomputed here.
 */

type MessageCount = Awaited<ReturnType<typeof privacy.messageCount>>;
type ConsentLedger = Awaited<ReturnType<typeof privacy.consentLedger>>;
type DeleteResult = Awaited<ReturnType<typeof privacy.deleteMyData>>;

interface ExportLine {
  section: string;
  detail: string;
}

/** Counts per section, so the export reads as a summary and not as a dump. */
function summariseExport(payload: Record<string, unknown>): ExportLine[] {
  return Object.keys(payload)
    .sort()
    .map((key) => {
      const value = payload[key];
      let detail: string;
      if (Array.isArray(value)) {
        detail = `${value.length} ${value.length === 1 ? "record" : "records"}`;
      } else if (value === null || value === undefined) {
        detail = "nothing held";
      } else if (typeof value === "boolean") {
        detail = value ? "yes" : "no";
      } else if (typeof value === "object") {
        detail = `${Object.keys(value as Record<string, unknown>).length} fields`;
      } else {
        detail = String(value);
      }
      return { section: fmtLabel(key), detail };
    });
}

function factLines(facts: Record<string, unknown>): Array<{ key: string; value: string }> {
  return Object.keys(facts).map((key) => {
    const raw = facts[key];
    const value =
      raw === null || raw === undefined
        ? "—"
        : typeof raw === "object"
        ? JSON.stringify(raw)
        : String(raw);
    return { key: fmtLabel(key), value };
  });
}

export default function PrivacyScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();

  const [counts, setCounts] = useState<MessageCount | null>(null);
  const [decisions, setDecisions] = useState<DecisionItem[]>([]);
  const [ledger, setLedger] = useState<ConsentLedger | null>(null);
  const [loading, setLoading] = useState(true);

  const [why, setWhy] = useState<WhyThis | null>(null);
  const [whyLoading, setWhyLoading] = useState(false);

  const [exportLines, setExportLines] = useState<ExportLine[] | null>(null);
  const [exporting, setExporting] = useState(false);

  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState<DeleteResult | null>(null);

  const load = useCallback(async () => {
    try {
      const [count, decisionList, history] = await Promise.all([
        privacy.messageCount().catch(() => null),
        privacy.decisions(20).catch(() => null),
        privacy.consentLedger().catch(() => null),
      ]);
      setCounts(count);
      setDecisions(decisionList?.decisions ?? []);
      setLedger(history);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openWhy = async (decisionId: string) => {
    setWhyLoading(true);
    try {
      setWhy(await privacy.why(decisionId));
    } catch (e: any) {
      Alert.alert(t("privacy.reasonFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setWhyLoading(false);
    }
  };

  const runExport = async () => {
    setExporting(true);
    try {
      setExportLines(summariseExport(await privacy.exportAll()));
    } catch (e: any) {
      Alert.alert(t("privacy.exportFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setExporting(false);
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      t("privacy.deleteQ"),
      "This cannot be undone. Your drives, messages, decisions and scanned document details are deleted, your name and contact details are anonymised, and you are signed out.",
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: "Delete my data", style: "destructive", onPress: runDelete },
      ]
    );
  };

  const runDelete = async () => {
    setDeleting(true);
    try {
      setDeleted(await privacy.deleteMyData());
    } catch (e: any) {
      Alert.alert(t("privacy.deleteFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setDeleting(false);
    }
  };

  const finishDeletion = async () => {
    await clearTokens();
    navigation.reset({ index: 0, routes: [{ name: "Login" }] });
  };

  if (loading) return <Spinner />;

  /* ------------------------------------------------- after deletion only */
  if (deleted) {
    const deletedRows = Object.keys(deleted.deleted ?? {});
    const anonymisedRows = Object.keys(deleted.anonymised ?? {});
    return (
      <View style={styles.flex}>
        <Header title={t("privacy.deletedTitle")} showBack={false} />
        <ScrollView contentContainerStyle={styles.container}>
          <Card>
            <Text style={styles.sectionTitle}>{t("privacy.deleted")}</Text>
            {deletedRows.length === 0 ? (
              <Text style={styles.detail}>{t("privacy.nothingHeld")}</Text>
            ) : (
              deletedRows.map((key) => (
                <View key={key} style={styles.kvRow}>
                  <Text style={styles.kvKey}>{fmtLabel(key)}</Text>
                  <Text style={styles.kvValue}>{String(deleted.deleted[key])}</Text>
                </View>
              ))
            )}
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>{t("privacy.anonymised")}</Text>
            <Text style={styles.sectionSub}>
              These rows stay so records do not break, with your details written out of them.
            </Text>
            {anonymisedRows.map((key) => {
              const raw = (deleted.anonymised as Record<string, unknown>)[key];
              return (
                <View key={key} style={styles.kvRow}>
                  <Text style={styles.kvKey}>{fmtLabel(key)}</Text>
                  <Text style={styles.kvValue}>
                    {typeof raw === "boolean" ? (raw ? "yes" : "no") : String(raw)}
                  </Text>
                </View>
              );
            })}
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>{t("privacy.lawKept")}</Text>
            {(deleted.kept ?? []).map((item) => (
              <View key={item.what} style={styles.keptRow}>
                <Text style={styles.rowTitle}>{item.label}</Text>
                <Text style={styles.detail}>{item.why}</Text>
              </View>
            ))}
          </Card>

          {deleted.message ? <Text style={styles.detail}>{deleted.message}</Text> : null}

          <Button label={t("privacy.signOut")} onPress={finishDeletion} />
        </ScrollView>
      </View>
    );
  }

  const deleteReady = confirmText.trim().toUpperCase() === "DELETE";

  return (
    <View style={styles.flex}>
      <Header title={t("privacy.title")} subtitle={t("privacy.subtitle")} />
      <ScrollView contentContainerStyle={styles.container}>
        {/* ------------------------------------------- messages this month */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.messageCount")}</Text>
          {counts ? (
            <>
              <View style={styles.bigRow}>
                <Text style={styles.bigNumber}>{counts.total}</Text>
                <Text style={styles.bigLabel}>
                  sent in {fmtDate(`${counts.month}-01`).replace(/^\d+ /, "")}
                </Text>
              </View>
              {Object.keys(counts.by_channel ?? {}).length === 0 ? (
                <Text style={styles.detail}>{t("privacy.noneOut")}</Text>
              ) : (
                Object.keys(counts.by_channel).map((channel) => (
                  <View key={channel} style={styles.kvRow}>
                    <Text style={styles.kvKey}>{fmtLabel(channel)}</Text>
                    <Text style={styles.kvValue}>{counts.by_channel[channel]}</Text>
                  </View>
                ))
              )}
              <View style={styles.limitBox}>
                <Text style={styles.rowTitle}>
                  {counts.weekly_remaining} of {counts.weekly_limit} left this week
                </Text>
                <Text style={styles.detail}>
                  {counts.sent_last_7_days} sent in the last seven days. {counts.note}
                </Text>
              </View>
            </>
          ) : (
            <Text style={styles.detail}>{t("privacy.countFail")}</Text>
          )}
        </Card>

        {/* ---------------------------------------------- why you saw them */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.whySaw")}</Text>
          <Text style={styles.sectionSub}>
            Every message, offer and silence is written down with its reason. Tap one to see the
            facts behind it.
          </Text>
          {decisions.length === 0 ? (
            <Text style={styles.detail}>{t("common.none")}.</Text>
          ) : (
            decisions.map((decision) => (
              <TouchableOpacity
                key={decision.id}
                onPress={() => openWhy(decision.id)}
                accessibilityRole="button"
                accessibilityLabel={`${t("common.why")} ${decision.summary ?? fmtLabel(decision.decision)}`}
                style={styles.decisionRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {decision.summary ?? fmtLabel(decision.decision)}
                  </Text>
                  {(decision.plain ?? []).slice(0, 2).map((reason, index) => (
                    <Text key={`${decision.id}-${index}`} style={styles.reason}>
                      • {reason}
                    </Text>
                  ))}
                  <Text style={styles.when}>
                    {fmtDate(decision.created_at)} · {fmtRelative(decision.created_at)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
              </TouchableOpacity>
            ))
          )}
        </Card>

        {/* --------------------------------------------- consent history */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.consentHistory")}</Text>
          <Text style={styles.sectionSub}>
            This record is append-only: withdrawing consent adds a new row and never rewrites an old
            one.
          </Text>
          {(ledger?.entries ?? []).length === 0 ? (
            <Text style={styles.detail}>{t("privacy.nothingYet")}</Text>
          ) : (
            (ledger?.entries ?? []).map((entry) => (
              <View key={entry.id} style={styles.ledgerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {entry.purpose_label}
                    {entry.channel ? ` · ${fmtLabel(entry.channel)}` : ""}
                  </Text>
                  <Text style={styles.detail}>
                    From {fmtLabel(entry.source).toLowerCase()} · notice {entry.notice_version} ·{" "}
                    {fmtDate(entry.created_at)}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.pill,
                    entry.granted ? styles.pillGranted : styles.pillWithdrawn,
                  ]}
                >
                  {entry.granted ? t("privacy.granted") : t("privacy.withdrawn")}
                </Text>
              </View>
            ))
          )}
        </Card>

        {/* ---------------------------------------------------- export */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.export")}</Text>
          <Text style={styles.sectionSub}>
            This is the full record ORKION holds on you, section by section.
          </Text>
          {exportLines ? (
            exportLines.map((line) => (
              <View key={line.section} style={styles.kvRow}>
                <Text style={styles.kvKey}>{line.section}</Text>
                <Text style={styles.kvValue}>{line.detail}</Text>
              </View>
            ))
          ) : null}
          <Button
            label={exportLines ? t("privacy.exportAgain") : "Export my data"}
            variant="secondary"
            onPress={runExport}
            loading={exporting}
            style={styles.action}
          />
        </Card>

        {/* ---------------------------------------------------- deletion */}
        <Card variant="danger">
          <Text style={[styles.sectionTitle, { color: colors.red }]}>{t("privacy.deleteData")}</Text>
          <Text style={styles.sectionSub}>
            Your drives, messages, decisions and scanned document details are deleted. Your name and
            contact details are anonymised. Repair orders, invoices and consent records the dealer
            must keep by law stay, and the next screen says exactly which.
          </Text>
          <Text style={styles.sectionSub}>{t("privacy.typeDelete")}</Text>
          <TextInput
            value={confirmText}
            onChangeText={setConfirmText}
            placeholder="DELETE"
            placeholderTextColor={colors.textFaint}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.input}
            accessibilityLabel={t("privacy.typeConfirm")}
          />
          <Button
            label={t("privacy.deleteBtn")}
            variant="danger"
            disabled={!deleteReady}
            loading={deleting}
            onPress={confirmDelete}
            style={styles.action}
          />
        </Card>
      </ScrollView>

      {/* ------------------------------------------------ why this modal */}
      <Modal
        visible={Boolean(why) || whyLoading}
        animationType="slide"
        transparent
        onRequestClose={() => setWhy(null)}
      >
        <View style={styles.modalBack}>
          <View style={styles.sheet}>
            {whyLoading && !why ? (
              <Spinner />
            ) : why ? (
              <ScrollView contentContainerStyle={styles.sheetBody}>
                <Text style={styles.sheetTitle}>{why.title}</Text>
                <Text style={styles.rowTitle}>{why.summary ?? fmtLabel(why.decision)}</Text>
                <Text style={styles.when}>
                  {fmtDate(why.created_at)} · {fmtRelative(why.created_at)}
                </Text>

                <Text style={styles.sheetLabel}>{t("privacy.reasons")}</Text>
                {(why.reasons ?? []).map((reason, index) => (
                  <Text key={`reason-${index}`} style={styles.reason}>
                    • {reason}
                  </Text>
                ))}

                {factLines(why.facts ?? {}).length > 0 ? (
                  <>
                    <Text style={styles.sheetLabel}>{t("privacy.facts")}</Text>
                    {factLines(why.facts).map((fact) => (
                      <View key={fact.key} style={styles.kvRow}>
                        <Text style={styles.kvKey}>{fact.key}</Text>
                        <Text style={styles.kvValue}>{fact.value}</Text>
                      </View>
                    ))}
                  </>
                ) : null}

                {why.footer ? <Text style={styles.detail}>{why.footer}</Text> : null}

                <Button
                  label={t("common.close")}
                  variant="secondary"
                  onPress={() => setWhy(null)}
                  style={styles.action}
                />
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  sectionTitle: { ...typography.h3, marginBottom: 4 },
  sectionSub: { ...typography.small, lineHeight: 17, marginBottom: spacing.sm },
  rowTitle: { ...typography.body, fontWeight: "600" },
  detail: { ...typography.caption, lineHeight: 16 },

  bigRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginBottom: spacing.sm },
  bigNumber: { ...typography.h1, fontSize: 32 },
  bigLabel: { ...typography.small, paddingBottom: 5 },

  kvRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  kvKey: { ...typography.small, color: colors.text, flex: 1 },
  kvValue: { ...typography.small, color: colors.text, fontWeight: "600", textAlign: "right", flex: 1 },

  limitBox: {
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
  },

  decisionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  reason: { ...typography.small, lineHeight: 17, marginTop: 3 },
  when: { ...typography.caption, marginTop: 5 },

  ledgerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  pill: {
    ...typography.caption,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  pillGranted: { color: colors.green, backgroundColor: `${colors.green}1f` },
  pillWithdrawn: { color: colors.textMuted, backgroundColor: "rgba(255,255,255,0.08)" },

  keptRow: { paddingVertical: 8 },

  input: {
    ...typography.body,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: `${colors.red}40`,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    letterSpacing: 2,
  },
  action: { marginTop: spacing.md },

  modalBack: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "85%",
    backgroundColor: colors.midnight,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
  },
  sheetBody: { padding: spacing.md, paddingBottom: spacing.xl, gap: 4 },
  sheetTitle: { ...typography.h2, marginBottom: spacing.sm },
  sheetLabel: { ...typography.body, fontWeight: "700", marginTop: spacing.md, marginBottom: 2 },
});
