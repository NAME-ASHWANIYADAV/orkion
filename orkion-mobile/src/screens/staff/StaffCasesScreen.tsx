import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { staff } from "@/api";
import type { CaseItem } from "@/api";
import Card from "@/components/Card";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const PRIORITY_COLOR: Record<string, string> = {
  urgent: colors.red,
  high: colors.orange,
  normal: colors.blue,
  low: colors.textMuted,
};

// The board reads left to right: anything open sits above anything resolved.
const COLUMNS: Array<{ key: string; label: string; next: string | null; nextLabel: string }> = [
  { key: "open", label: "Open", next: "in_progress", nextLabel: "Start work" },
  { key: "in_progress", label: "In progress", next: "resolved", nextLabel: "Mark resolved" },
  { key: "resolved", label: "Resolved", next: "closed", nextLabel: "Close" },
  { key: "closed", label: "Closed", next: null, nextLabel: "" },
];

export default function StaffCasesScreen() {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCases(await staff.listCases());
    } catch (e: any) {
      Alert.alert("Could not load the cases board", e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const advance = (item: CaseItem, next: string, label: string) => {
    Alert.alert(label, `"${item.title}"\n\nMove this case to ${next.replace(/_/g, " ")}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Confirm",
        onPress: async () => {
          setBusy(item.id);
          try {
            await staff.updateCase(item.id, next);
            await load();
          } catch (e: any) {
            Alert.alert("Could not update the case", e.message);
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  };

  if (loading) return <Spinner />;

  const openCount = cases.filter((c) => c.status === "open" || c.status === "in_progress").length;

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.title}>Cases board</Text>
          <Text style={styles.subtitle}>
            {openCount} open · a complaint pauses every promotion for that owner
          </Text>
        </View>
        <Ionicons name="alert-circle-outline" size={22} color={colors.orange} />
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.teal}
          />
        }
      >
        {cases.length === 0 ? (
          <Card>
            <Text style={styles.empty}>No cases on the board. Nothing is blocked.</Text>
          </Card>
        ) : (
          COLUMNS.map((col) => {
            const items = cases.filter((c) => c.status === col.key);
            if (items.length === 0) return null;
            return (
              <View key={col.key} style={styles.column}>
                <Text style={styles.columnTitle}>
                  {col.label} · {items.length}
                </Text>
                {items.map((item) => (
                  <Card
                    key={item.id}
                    variant={item.priority === "urgent" ? "danger" : "default"}
                    style={styles.caseCard}
                  >
                    <View style={styles.caseHead}>
                      <Text style={styles.caseTitle}>{item.title}</Text>
                      <View
                        style={[
                          styles.priorityTag,
                          { backgroundColor: `${PRIORITY_COLOR[item.priority] ?? colors.blue}22` },
                        ]}
                      >
                        <Text
                          style={[
                            styles.priorityText,
                            { color: PRIORITY_COLOR[item.priority] ?? colors.blue },
                          ]}
                        >
                          {item.priority}
                        </Text>
                      </View>
                    </View>

                    {item.description ? (
                      <Text style={styles.caseBody} numberOfLines={3}>
                        {item.description}
                      </Text>
                    ) : null}

                    <View style={styles.caseFoot}>
                      <Text style={styles.caseDate}>
                        Opened{" "}
                        {new Date(item.created_at).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                        })}
                      </Text>
                      {col.next ? (
                        <TouchableOpacity
                          disabled={busy === item.id}
                          onPress={() => advance(item, col.next!, col.nextLabel)}
                          style={styles.advanceBtn}
                        >
                          <Text style={styles.advanceText}>
                            {busy === item.id ? "Saving…" : col.nextLabel}
                          </Text>
                          <Ionicons name="arrow-forward" size={13} color={colors.teal} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </Card>
                ))}
              </View>
            );
          })
        )}

        <Text style={styles.footnote}>
          A case is only closed once the owner confirms the fix. Promotions for that
          owner resume at the same moment.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: spacing.md,
    paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  title: { ...typography.h2 },
  subtitle: { ...typography.caption, marginTop: 2 },
  container: { padding: spacing.md, paddingBottom: spacing.xl },
  empty: { ...typography.body, color: colors.textMuted, textAlign: "center" },

  column: { marginBottom: spacing.lg },
  columnTitle: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: spacing.sm,
  },
  caseCard: { marginBottom: spacing.sm },
  caseHead: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  caseTitle: { ...typography.body, fontWeight: "600", flex: 1 },
  priorityTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.full },
  priorityText: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  caseBody: { ...typography.small, marginTop: 6, lineHeight: 18 },
  caseFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.md,
  },
  caseDate: { ...typography.caption },
  advanceBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  advanceText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  footnote: { ...typography.caption, textAlign: "center", lineHeight: 16 },
});
