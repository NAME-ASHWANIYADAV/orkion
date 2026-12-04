import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { analytics, staff } from "@/api";
import type { KPIs, OutboxItem } from "@/api";
import Card from "@/components/Card";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

interface ChurnRow {
  customer_id: string;
  full_name: string;
  email: string;
  churn_risk_score: number;
}

const RO_STATUS_COLOR: Record<string, string> = {
  open: colors.blue,
  in_progress: colors.teal,
  waiting_parts: colors.amber,
  ready: colors.green,
  closed: colors.textMuted,
  cancelled: colors.red,
};

export default function StaffInsightsScreen() {
  const navigation = useNavigation<any>();
  const [kpis, setKpis] = useState<KPIs | null>(null);
  const [churn, setChurn] = useState<ChurnRow[]>([]);
  const [svc, setSvc] = useState<Record<string, number>>({});
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [k, c, s, o] = await Promise.all([
        analytics.kpis().catch(() => null),
        analytics.churnList().catch(() => [] as ChurnRow[]),
        analytics.serviceSummary().catch(() => ({ repair_orders_by_status: {} })),
        staff.outbox("queued").catch(() => [] as OutboxItem[]),
      ]);
      setKpis(k);
      setChurn(c);
      setSvc(s.repair_orders_by_status ?? {});
      setOutbox(o);
    } catch (e: any) {
      Alert.alert("Could not load the dashboard", e.message);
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

  const send = (item: OutboxItem) => {
    Alert.alert(
      "Send this message",
      `${item.channel.toUpperCase()}\n\n${item.content}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send",
          onPress: async () => {
            setBusy(item.id);
            try {
              await staff.markSent(item.id);
              setOutbox((prev) => prev.filter((o) => o.id !== item.id));
            } catch (e: any) {
              Alert.alert("Could not send", e.message);
            } finally {
              setBusy(null);
            }
          },
        },
      ]
    );
  };

  if (loading) return <Spinner />;

  const svcTotal = Object.values(svc).reduce((a, b) => a + b, 0);

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.title}>Dashboard</Text>
          <Text style={styles.subtitle}>Results and the health of the operation</Text>
        </View>
        <Ionicons name="stats-chart-outline" size={22} color={colors.teal} />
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
        {kpis ? (
          <View style={styles.kpiGrid}>
            {[
              { label: "Customers", val: kpis.total_customers, color: colors.text },
              { label: "Vehicles", val: kpis.total_vehicles, color: colors.text },
              { label: "At risk", val: kpis.high_churn_risk, color: colors.red },
              { label: "Open cases", val: kpis.open_cases, color: colors.orange },
              { label: "Queued", val: kpis.outbox_queued, color: colors.teal },
              {
                label: "Reply rate",
                val: `${Math.round(kpis.avg_response_rate * 100)}%`,
                color: colors.green,
              },
            ].map((k) => (
              <View key={k.label} style={styles.kpiTile}>
                <Text style={[styles.kpiVal, { color: k.color }]}>{k.val}</Text>
                <Text style={styles.kpiLabel}>{k.label}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <Card>
          <Text style={styles.sectionTitle}>Workshop</Text>
          {svcTotal === 0 ? (
            <Text style={styles.empty}>No repair orders on record.</Text>
          ) : (
            Object.entries(svc)
              .filter(([, n]) => n > 0)
              .map(([status, n]) => (
                <View key={status} style={styles.svcRow}>
                  <View
                    style={[
                      styles.svcDot,
                      { backgroundColor: RO_STATUS_COLOR[status] ?? colors.textMuted },
                    ]}
                  />
                  <Text style={styles.svcLabel}>{status.replace(/_/g, " ")}</Text>
                  <Text style={styles.svcCount}>{n}</Text>
                </View>
              ))
          )}
        </Card>

        <Card>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>Owners at risk</Text>
            <Text style={styles.sectionCount}>{churn.length}</Text>
          </View>
          {churn.length === 0 ? (
            <Text style={styles.empty}>
              Nobody is drifting away right now. Risk is re-scored every night.
            </Text>
          ) : (
            churn.slice(0, 10).map((row) => (
              <TouchableOpacity
                key={row.customer_id}
                style={styles.churnRow}
                onPress={() => navigation.navigate("Owner360", { customerId: row.customer_id })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.churnName}>{row.full_name}</Text>
                  <Text style={styles.churnEmail}>{row.email}</Text>
                </View>
                <View style={styles.riskWrap}>
                  <View style={styles.riskBar}>
                    <View
                      style={[
                        styles.riskFill,
                        {
                          width: `${Math.min(row.churn_risk_score * 100, 100)}%`,
                          backgroundColor:
                            row.churn_risk_score >= 0.6 ? colors.red : colors.amber,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.riskText}>{Math.round(row.churn_risk_score * 100)}%</Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </Card>

        <Card>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>Outbox</Text>
            <Text style={styles.sectionCount}>{outbox.length}</Text>
          </View>
          <Text style={styles.outboxNote}>
            Messages the supervisor approved. Each one is sent exactly once, and consent
            is re-checked at the moment of sending.
          </Text>
          {outbox.length === 0 ? (
            <Text style={styles.empty}>
              Nothing queued. Silence is a valid outcome — most runs end without a message.
            </Text>
          ) : (
            outbox.map((item) => (
              <View key={item.id} style={styles.outboxRow}>
                <View style={styles.channelTag}>
                  <Text style={styles.channelText}>{item.channel}</Text>
                </View>
                <Text style={styles.outboxContent} numberOfLines={2}>
                  {item.content}
                </Text>
                <TouchableOpacity
                  disabled={busy === item.id}
                  onPress={() => send(item)}
                  style={styles.sendBtn}
                >
                  <Text style={styles.sendText}>{busy === item.id ? "…" : "Send"}</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </Card>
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
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  kpiTile: {
    width: "31.5%",
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: "center",
    paddingVertical: 14,
  },
  kpiVal: { fontSize: 19, fontWeight: "800" },
  kpiLabel: { ...typography.caption, marginTop: 3, textAlign: "center" },

  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionTitle: { ...typography.h3, marginBottom: spacing.sm },
  sectionCount: { ...typography.small, color: colors.teal, fontWeight: "700" },
  empty: { ...typography.small, color: colors.textMuted, lineHeight: 18 },

  svcRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 6 },
  svcDot: { width: 8, height: 8, borderRadius: 4 },
  svcLabel: { ...typography.body, flex: 1, textTransform: "capitalize" },
  svcCount: { ...typography.body, fontWeight: "700" },

  churnRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  churnName: { ...typography.body, fontWeight: "600" },
  churnEmail: { ...typography.caption, marginTop: 1 },
  riskWrap: { width: 70, alignItems: "flex-end" },
  riskBar: {
    width: "100%",
    height: 5,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  riskFill: { height: "100%", borderRadius: radius.full },
  riskText: { ...typography.caption, marginTop: 3 },

  outboxNote: { ...typography.caption, lineHeight: 16, marginBottom: spacing.sm },
  outboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  channelTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: `${colors.teal}18`,
  },
  channelText: { ...typography.caption, color: colors.teal, textTransform: "uppercase" },
  outboxContent: { ...typography.small, color: colors.text, flex: 1, lineHeight: 17 },
  sendBtn: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radius.sm,
    backgroundColor: colors.teal,
  },
  sendText: { color: "#000", fontSize: 12, fontWeight: "700" },
});
