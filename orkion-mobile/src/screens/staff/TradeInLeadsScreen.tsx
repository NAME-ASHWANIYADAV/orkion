/**
 * Trade-in asks — the owners who said they were interested in changing the car.
 *
 * Each row is the owner, the car, where they stand against the loan, when they
 * asked and what we know of their history with us. Marking one contacted
 * completes the task with an outcome, so the next person reading the queue sees
 * what was said rather than a tick.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, staff } from "@/api";
import type { StaffIdentity } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel, fmtRelative, fmtRupeeRange, fmtRupees } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

interface Lead {
  task_id: string;
  status: string;
  priority: string;
  owner_name?: string | null;
  customer_id?: string | null;
  store_name?: string | null;
  car?: {
    make?: string | null;
    model?: string | null;
    year?: number | null;
    reg_number?: string | null;
  } | null;
  value_low?: number | null;
  value_high?: number | null;
  loan_payoff?: number | null;
  equity_low?: number | null;
  equity_high?: number | null;
  service_history?: {
    visits?: number;
    last_visit?: string | null;
    total_spend?: number | null;
  } | null;
  reason?: string | null;
  created_at?: string | null;
}

const TRADE_IN_ROLES = ["salesperson", "service_manager", "dealer_admin"];

function leadList(payload: unknown): Lead[] {
  if (Array.isArray(payload)) return payload as Lead[];
  const inner = (payload as Record<string, unknown>)?.leads;
  return Array.isArray(inner) ? (inner as Lead[]) : [];
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role does not work the trade-in queue.";
    if (e.status === 404) return "Nothing here yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

/** Where the owner stands: in the money, or still under it. */
function equityWord(lead: Lead): { text: string; tone: string } {
  const low = lead.equity_low;
  const high = lead.equity_high;
  if (low == null && high == null) {
    return { text: "Equity not worked out yet", tone: colors.textMuted };
  }
  const mid = low != null && high != null ? (low + high) / 2 : (low ?? high) as number;
  if (mid > 0) {
    return {
      text: `In the money by ${fmtRupeeRange(low, high)} once the loan is paid off`,
      tone: colors.green,
    };
  }
  if (mid < 0) {
    return {
      text: `Still ${fmtRupees(Math.abs(mid))} short of clearing the loan`,
      tone: colors.orange,
    };
  }
  return { text: "Roughly square with the loan", tone: colors.textMuted };
}

export default function TradeInLeadsScreen() {
  const navigation = useNavigation<any>();
  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  const [marking, setMarking] = useState<Lead | null>(null);
  const [outcome, setOutcome] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const identity = await staff.me().catch(() => null);
      if (identity) setMe(identity);
      if (identity && !TRADE_IN_ROLES.includes(identity.role)) {
        setError("Your role does not work the trade-in queue. Sales and managers do.");
        return;
      }
      const payload = await staff.tradeInLeads();
      setLeads(leadList(payload));
    } catch (e) {
      setError(explain(e, "Could not load the trade-in asks."));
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

  const visible = useMemo(
    () => leads.filter((l) => (showDone ? l.status === "done" : l.status !== "done")),
    [leads, showDone]
  );

  const markContacted = async () => {
    if (!marking) return;
    const text = outcome.trim() || "Spoke to the owner about changing the car.";
    setSaving(true);
    try {
      // The server completes a task with an action and an outcome; the body the
      // API layer declares for this call is the older one.
      await staff.updateTask(marking.task_id, { action: "complete", outcome: text } as any);
      setMarking(null);
      setOutcome("");
      await load();
    } catch (e) {
      Alert.alert("Could not mark it contacted", explain(e, "Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.flex}>
      <Header
        title="Trade-in asks"
        subtitle={me?.store_name ?? me?.role_label ?? fmtLabel(me?.role)}
      />
      <ServerBanner />

      <View style={styles.filterRow}>
        {([
          { key: false, label: "To call" },
          { key: true, label: "Contacted" },
        ]).map((chip) => (
          <TouchableOpacity
            key={String(chip.key)}
            onPress={() => setShowDone(chip.key)}
            style={[styles.chip, showDone === chip.key && styles.chipOn]}
          >
            <Text style={[styles.chipText, showDone === chip.key && styles.chipTextOn]}>
              {chip.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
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
        {loading ? (
          <Card>
            <Text style={styles.muted}>Loading the asks…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when idle and can take a minute to wake.
            </Text>
          </Card>
        ) : error ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>{error}</Text>
            <TouchableOpacity onPress={load} style={styles.retry}>
              <Ionicons name="refresh" size={14} color={colors.teal} />
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : visible.length === 0 ? (
          <Card>
            <Text style={styles.muted}>
              {showDone
                ? "Nobody has been marked contacted yet."
                : "No owner has asked about trading in. ORKION raises one here the moment they do."}
            </Text>
          </Card>
        ) : (
          visible.map((lead) => {
            const equity = equityWord(lead);
            const car = lead.car;
            const carLine =
              [car?.year, car?.make, car?.model].filter(Boolean).join(" ") || "Car not on file";
            return (
              <Card key={lead.task_id} style={{ gap: 6 }}>
                <View style={styles.row}>
                  <Text style={[styles.cardTitle, { flex: 1 }]}>
                    {lead.owner_name ?? "An owner"}
                  </Text>
                  {lead.priority === "urgent" || lead.priority === "high" ? (
                    <View style={[styles.tag, { backgroundColor: `${colors.orange}22` }]}>
                      <Text style={[styles.tagText, { color: colors.orange }]}>
                        {fmtLabel(lead.priority)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.muted}>
                  {carLine}
                  {car?.reg_number ? ` · ${car.reg_number}` : ""}
                </Text>
                <Text style={styles.muted}>
                  Worth {fmtRupeeRange(lead.value_low, lead.value_high)}
                  {lead.loan_payoff != null
                    ? ` · loan still to pay ${fmtRupees(lead.loan_payoff)}`
                    : ""}
                </Text>
                <Text style={[styles.muted, { color: equity.tone }]}>{equity.text}</Text>
                <Text style={styles.footnote}>
                  Asked {fmtRelative(lead.created_at)}
                  {lead.created_at ? ` · ${fmtDate(lead.created_at)}` : ""}
                  {lead.store_name ? ` · ${lead.store_name}` : ""}
                </Text>
                {lead.service_history?.visits ? (
                  <Text style={styles.footnote}>
                    {lead.service_history.visits} visit
                    {lead.service_history.visits === 1 ? "" : "s"} with us
                    {lead.service_history.last_visit
                      ? `, last on ${fmtDate(lead.service_history.last_visit)}`
                      : ""}
                    {lead.service_history.total_spend
                      ? ` · ${fmtRupees(lead.service_history.total_spend)} spent`
                      : ""}
                  </Text>
                ) : null}
                {lead.reason ? <Text style={styles.footnote}>Why: {lead.reason}</Text> : null}

                <View style={styles.actionRow}>
                  {lead.customer_id ? (
                    <TouchableOpacity
                      style={styles.pill}
                      onPress={() =>
                        navigation.navigate("Owner360", { customerId: lead.customer_id })
                      }
                    >
                      <Ionicons name="person-circle-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>Open the owner</Text>
                    </TouchableOpacity>
                  ) : null}
                  {lead.status !== "done" ? (
                    <TouchableOpacity
                      style={styles.pill}
                      onPress={() => {
                        setMarking(lead);
                        setOutcome("");
                      }}
                    >
                      <Ionicons name="call-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>Mark contacted</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.footnote}>Contacted.</Text>
                  )}
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      <Modal
        visible={!!marking}
        transparent
        animationType="slide"
        onRequestClose={() => setMarking(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.row}>
              <Text style={[styles.sheetTitle, { flex: 1 }]}>Mark contacted</Text>
              <TouchableOpacity onPress={() => setMarking(null)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.muted}>{marking?.owner_name ?? "This owner"}</Text>
            <Text style={styles.footnote}>What was said, so the next person knows.</Text>
            <TextInput
              style={styles.noteInput}
              value={outcome}
              onChangeText={setOutcome}
              placeholder="Quoted the exchange, coming in on Saturday"
              placeholderTextColor={colors.textFaint}
              multiline
            />
            <TouchableOpacity style={styles.moveBtn} disabled={saving} onPress={markContacted}>
              {saving ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={styles.moveBtnText}>Save it</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  filterRow: { flexDirection: "row", gap: spacing.sm, padding: spacing.md, paddingBottom: 0 },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  chipOn: { backgroundColor: `${colors.teal}1f`, borderColor: `${colors.teal}66` },
  chipText: { ...typography.small, fontWeight: "600" },
  chipTextOn: { color: colors.teal },

  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.full },
  tagText: { fontSize: 10, fontWeight: "700" },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  actionRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm, marginTop: 4 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillText: { color: colors.teal, fontSize: 12, fontWeight: "600" },

  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.midnight,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  sheetTitle: { ...typography.h3 },
  noteInput: {
    minHeight: 72,
    color: colors.text,
    fontSize: 14,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  moveBtn: {
    backgroundColor: colors.teal,
    borderRadius: radius.md,
    paddingVertical: 13,
    alignItems: "center",
  },
  moveBtnText: { color: "#000", fontSize: 15, fontWeight: "600" },
});
