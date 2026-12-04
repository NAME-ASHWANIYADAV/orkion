import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator,
} from "react-native";
import { useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { staff } from "@/api";
import type { Customer } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";
import { API_URL, getStaffToken } from "@/api/client";

interface OwnerTwin {
  avg_daily_km: number | null;
  estimated_odometer_km: number | null;
  next_service_due_date: string | null;
  warranty_stage: string | null;
  churn_risk_score: number;
  loyalty_tier: string;
  loyalty_points: number;
  has_open_complaint: boolean;
  in_workshop: boolean;
}

interface SupervisorResult {
  decision: string;
  agent?: string;
  channel?: string;
  score?: number;
  message_preview?: string;
}

async function staffFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getStaffToken();
  const r = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string>),
    },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export default function Owner360Screen() {
  const route = useRoute();
  const { customerId } = route.params as { customerId: string };
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [twin, setTwin] = useState<OwnerTwin | null>(null);
  const [loading, setLoading] = useState(true);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiResult, setAiResult] = useState<SupervisorResult | null>(null);

  useEffect(() => {
    Promise.all([
      staff.getCustomer(customerId),
      staffFetch<OwnerTwin>(`/api/v1/ai/owner-twin/${customerId}`).catch(() => null),
    ])
      .then(([c, t]) => { setCustomer(c); setTwin(t); })
      .catch((e) => Alert.alert("Error", e.message))
      .finally(() => setLoading(false));
  }, [customerId]);

  const runSupervisor = async () => {
    setAiRunning(true);
    try {
      const r = await staffFetch<SupervisorResult>("/api/v1/ai/supervisor/run", {
        method: "POST",
        body: JSON.stringify({ customer_id: customerId }),
      });
      setAiResult(r);
    } catch (e: any) {
      Alert.alert("Supervisor error", e.message);
    } finally {
      setAiRunning(false);
    }
  };

  if (loading) return <Spinner />;

  const churnRisk = twin ? Math.round(twin.churn_risk_score * 100) : 0;
  const riskColor = churnRisk > 60 ? colors.red : churnRisk > 30 ? colors.yellow : colors.green;
  const tierColors: Record<string, string> = { gold: colors.yellow, silver: "#cbd5e1", bronze: colors.orange };

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header
        title="Owner 360"
        subtitle={customer?.full_name}
        right={
          <TouchableOpacity onPress={runSupervisor} disabled={aiRunning}>
            {aiRunning
              ? <ActivityIndicator size="small" color={colors.teal} />
              : <Ionicons name="flash-outline" size={22} color={colors.teal} />
            }
          </TouchableOpacity>
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Customer card */}
        <Card style={styles.card}>
          <View style={styles.customerRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{customer?.full_name?.[0]?.toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.customerName}>{customer?.full_name}</Text>
              <Text style={styles.customerEmail}>{customer?.email}</Text>
            </View>
            {twin?.in_workshop && (
              <View style={styles.workshopBadge}>
                <Text style={styles.workshopText}>In Workshop</Text>
              </View>
            )}
          </View>
        </Card>

        {/* AI result */}
        {aiResult && (
          <Card variant={aiResult.decision === "send" ? "highlight" : "default"} style={styles.card}>
            <View style={styles.aiHeader}>
              <Ionicons name="flash" size={16} color={colors.teal} />
              <Text style={styles.aiTitle}>AI Supervisor Result</Text>
            </View>
            {aiResult.decision === "send" ? (
              <View style={{ gap: 6, marginTop: spacing.sm }}>
                {[
                  ["Agent", aiResult.agent],
                  ["Channel", aiResult.channel],
                  ["Score", aiResult.score?.toFixed(2)],
                ].map(([k, v]) => (
                  <View key={k} style={styles.aiRow}>
                    <Text style={styles.aiKey}>{k}</Text>
                    <Text style={styles.aiVal}>{v}</Text>
                  </View>
                ))}
                {aiResult.message_preview && (
                  <Text style={styles.msgPreview}>"{aiResult.message_preview}…"</Text>
                )}
              </View>
            ) : (
              <Text style={styles.aiDecision}>Decision: <Text style={{ color: colors.text }}>{aiResult.decision}</Text></Text>
            )}
          </Card>
        )}

        {/* Owner Twin */}
        {twin ? (
          <>
            <Text style={styles.sectionLabel}>Owner Twin</Text>
            <Card style={styles.card}>
              <View style={styles.twinGrid}>
                <View style={styles.twinItem}>
                  <Text style={styles.twinKey}>Daily KM</Text>
                  <Text style={styles.twinVal}>{twin.avg_daily_km?.toFixed(0) ?? "—"}</Text>
                </View>
                <View style={styles.twinItem}>
                  <Text style={styles.twinKey}>Odometer</Text>
                  <Text style={styles.twinVal}>{twin.estimated_odometer_km?.toLocaleString() ?? "—"}</Text>
                </View>
                <View style={styles.twinItem}>
                  <Text style={styles.twinKey}>Loyalty</Text>
                  <Text style={[styles.twinVal, { color: tierColors[twin.loyalty_tier] ?? colors.orange }]}>
                    {twin.loyalty_tier} · {twin.loyalty_points}
                  </Text>
                </View>
              </View>
            </Card>

            <View style={styles.row}>
              <Card style={[styles.halfCard]}>
                <Text style={styles.twinKey}>Churn Risk</Text>
                <Text style={[styles.twinBig, { color: riskColor }]}>{churnRisk}%</Text>
                <View style={styles.riskBar}>
                  <View style={[styles.riskFill, { width: `${churnRisk}%`, backgroundColor: riskColor }]} />
                </View>
              </Card>
              <Card style={[styles.halfCard]}>
                <Text style={styles.twinKey}>Next Service</Text>
                <Text style={styles.twinValMd}>{twin.next_service_due_date || "—"}</Text>
              </Card>
            </View>

            {twin.has_open_complaint && (
              <Card variant="danger" style={styles.card}>
                <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
                  <Ionicons name="warning-outline" size={18} color={colors.red} />
                  <Text style={{ color: colors.red, fontWeight: "600" }}>Open Complaint</Text>
                </View>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                  Customer has an unresolved case. Prioritize follow-up.
                </Text>
              </Card>
            )}
          </>
        ) : (
          <Card>
            <Text style={{ color: colors.textMuted, textAlign: "center" }}>
              Owner Twin not yet computed. Tap ⚡ to run.
            </Text>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  card: { marginBottom: spacing.sm },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 },
  customerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: `${colors.teal}20`, justifyContent: "center", alignItems: "center" },
  avatarText: { color: colors.teal, fontWeight: "800", fontSize: 18 },
  customerName: { color: colors.text, fontSize: 16, fontWeight: "700" },
  customerEmail: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  workshopBadge: { backgroundColor: `${colors.orange}20`, borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  workshopText: { color: colors.orange, fontSize: 10, fontWeight: "600" },
  aiHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  aiTitle: { color: colors.text, fontWeight: "600", fontSize: 14 },
  aiRow: { flexDirection: "row" },
  aiKey: { color: colors.textMuted, fontSize: 13, width: 60 },
  aiVal: { color: colors.text, fontSize: 13, fontWeight: "500", textTransform: "capitalize" },
  aiDecision: { color: colors.textMuted, fontSize: 13, marginTop: spacing.sm },
  msgPreview: { color: colors.textFaint, fontSize: 12, fontStyle: "italic", marginTop: spacing.sm },
  twinGrid: { flexDirection: "row" },
  twinItem: { flex: 1, alignItems: "center" },
  twinKey: { color: colors.textMuted, fontSize: 11, marginBottom: 4 },
  twinVal: { color: colors.text, fontWeight: "600", fontSize: 14, textTransform: "capitalize" },
  twinBig: { fontSize: 28, fontWeight: "800", marginTop: 4 },
  twinValMd: { color: colors.text, fontSize: 14, fontWeight: "600", marginTop: 4 },
  row: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.sm },
  halfCard: { flex: 1 },
  riskBar: { height: 4, backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden", marginTop: 6 },
  riskFill: { height: "100%", borderRadius: 2 },
});
