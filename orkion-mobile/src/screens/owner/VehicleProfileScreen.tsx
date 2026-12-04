import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Alert,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { JourneyVehicle, PartHealth } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const STATUS_COLOR: Record<string, string> = {
  good: colors.green,
  watch: colors.amber,
  due: colors.red,
};

const STATUS_LABEL: Record<string, string> = {
  good: "Good",
  watch: "Watch soon",
  due: "Due",
};

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** A plain top-down car outline with a dot on every part that has data. */
function CarDiagram({
  parts,
  selected,
  onSelect,
}: {
  parts: PartHealth[];
  selected: string | null;
  onSelect: (part: string) => void;
}) {
  const { width } = useWindowDimensions();
  const boxW = width - spacing.md * 2 - 32;
  const boxH = boxW * 1.25;

  return (
    <View style={[styles.diagram, { width: boxW, height: boxH }]}>
      {/* body */}
      <View style={styles.carBody} />
      {/* windscreen and rear glass */}
      <View style={[styles.glass, { top: "20%" }]} />
      <View style={[styles.glass, { top: "68%" }]} />
      {/* roof */}
      <View style={styles.roof} />

      {parts.map((p) => {
        const isSel = selected === p.part;
        return (
          <TouchableOpacity
            key={p.part}
            onPress={() => onSelect(p.part)}
            activeOpacity={0.7}
            style={[
              styles.dot,
              {
                left: `${p.position.x * 100}%`,
                top: `${p.position.y * 100}%`,
                backgroundColor: STATUS_COLOR[p.status],
                transform: [{ translateX: -9 }, { translateY: -9 }, { scale: isSel ? 1.45 : 1 }],
              },
              isSel && styles.dotSelected,
            ]}
          />
        );
      })}
    </View>
  );
}

export default function VehicleProfileScreen() {
  const [vehicle, setVehicle] = useState<JourneyVehicle | null>(null);
  const [parts, setParts] = useState<PartHealth[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await journey.partHealth();
      setVehicle(data.vehicle);
      setParts(data.parts);
      setSelected((cur) => cur ?? data.parts[0]?.part ?? null);
    } catch (e: any) {
      Alert.alert("Could not load the car profile", e.message);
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

  if (loading) return <Spinner />;

  const sel = parts.find((p) => p.part === selected) ?? null;
  const needsAttention = parts.filter((p) => p.status !== "good");

  return (
    <View style={styles.flex}>
      <Header
        title={vehicle ? `${vehicle.make} ${vehicle.model}` : "My car"}
        subtitle={vehicle?.reg_number ?? undefined}
      />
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
        <Card>
          <View style={styles.summaryRow}>
            <View>
              <Text style={styles.summaryValue}>
                {vehicle?.odometer_km.toLocaleString("en-IN")} km
              </Text>
              <Text style={styles.summaryLabel}>Estimated today</Text>
            </View>
            <View style={styles.statusPills}>
              {(["due", "watch", "good"] as const).map((s) => {
                const n = parts.filter((p) => p.status === s).length;
                if (!n) return null;
                return (
                  <View key={s} style={[styles.pill, { borderColor: `${STATUS_COLOR[s]}55` }]}>
                    <View style={[styles.pillDot, { backgroundColor: STATUS_COLOR[s] }]} />
                    <Text style={styles.pillText}>
                      {n} {STATUS_LABEL[s].toLowerCase()}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          <Text style={styles.diagramHint}>Tap a part to see its health card</Text>
          <View style={styles.diagramWrap}>
            <CarDiagram parts={parts} selected={selected} onSelect={setSelected} />
          </View>
        </Card>

        {sel ? (
          <Card variant={sel.status === "due" ? "danger" : "default"}>
            <View style={styles.cardHead}>
              <Text style={styles.partName}>{sel.label}</Text>
              <View style={[styles.statusTag, { backgroundColor: `${STATUS_COLOR[sel.status]}22` }]}>
                <Text style={[styles.statusTagText, { color: STATUS_COLOR[sel.status] }]}>
                  {STATUS_LABEL[sel.status]}
                </Text>
              </View>
            </View>

            <View style={styles.bar}>
              <View
                style={[
                  styles.barFill,
                  { width: `${sel.percent_used}%`, backgroundColor: STATUS_COLOR[sel.status] },
                ]}
              />
            </View>
            <Text style={styles.barLabel}>
              {sel.percent_used}% of expected life used
              {sel.km_remaining > 0
                ? ` · about ${sel.km_remaining.toLocaleString("en-IN")} km left`
                : ""}
            </Text>

            <View style={styles.factGrid}>
              <View style={styles.fact}>
                <Text style={styles.factLabel}>Last measured</Text>
                <Text style={styles.factValue}>
                  {sel.last_measured_odometer_km.toLocaleString("en-IN")} km
                </Text>
                {fmtDate(sel.last_measured_date) ? (
                  <Text style={styles.factSub}>on {fmtDate(sel.last_measured_date)}</Text>
                ) : null}
              </View>
              <View style={styles.fact}>
                <Text style={styles.factLabel}>Expected life</Text>
                <Text style={styles.factValue}>
                  {sel.expected_life_km.toLocaleString("en-IN")} km
                </Text>
                <Text style={styles.factSub}>at your driving</Text>
              </View>
            </View>

            {sel.estimated_due ? (
              <View style={styles.dueBox}>
                <Ionicons name="calendar-outline" size={15} color={colors.teal} />
                <Text style={styles.dueText}>
                  Check between {fmtDate(sel.estimated_due.from)} and{" "}
                  {fmtDate(sel.estimated_due.to)}
                </Text>
              </View>
            ) : null}

            {sel.action ? (
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() =>
                  Alert.alert(
                    sel.action!,
                    `We will add a ${sel.label.toLowerCase()} check to your next visit.`
                  )
                }
              >
                <Text style={styles.actionText}>{sel.action}</Text>
                <Ionicons name="arrow-forward" size={15} color={colors.teal} />
              </TouchableOpacity>
            ) : null}
          </Card>
        ) : null}

        <Card>
          <Text style={styles.sectionTitle}>
            All parts{needsAttention.length ? ` · ${needsAttention.length} need attention` : ""}
          </Text>
          {parts.map((p) => (
            <TouchableOpacity
              key={p.part}
              onPress={() => setSelected(p.part)}
              style={[styles.listRow, selected === p.part && styles.listRowActive]}
            >
              <View style={[styles.listDot, { backgroundColor: STATUS_COLOR[p.status] }]} />
              <Text style={styles.listLabel}>{p.label}</Text>
              <Text style={[styles.listPct, { color: STATUS_COLOR[p.status] }]}>
                {p.percent_used}%
              </Text>
            </TouchableOpacity>
          ))}
        </Card>

        <Text style={styles.footnote}>
          These are estimates from your driving, not measurements. Every figure is
          corrected at each workshop inspection.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  summaryValue: { fontSize: 20, fontWeight: "700", color: colors.text },
  summaryLabel: { ...typography.caption, marginTop: 2 },
  statusPills: { alignItems: "flex-end", gap: 5 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { ...typography.caption, color: colors.text },

  diagramHint: { ...typography.caption, textAlign: "center", marginTop: spacing.md },
  diagramWrap: { alignItems: "center", marginTop: spacing.sm },
  diagram: { position: "relative", alignSelf: "center" },
  carBody: {
    position: "absolute",
    left: "14%",
    right: "14%",
    top: "6%",
    bottom: "6%",
    borderRadius: 46,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.14)",
  },
  roof: {
    position: "absolute",
    left: "24%",
    right: "24%",
    top: "32%",
    bottom: "28%",
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  glass: {
    position: "absolute",
    left: "26%",
    right: "26%",
    height: "11%",
    borderRadius: 10,
    backgroundColor: "rgba(0,191,165,0.07)",
    borderWidth: 1,
    borderColor: "rgba(0,191,165,0.18)",
  },
  dot: {
    position: "absolute",
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.midnight,
  },
  dotSelected: { borderColor: colors.text },

  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  partName: { ...typography.h3, flex: 1 },
  statusTag: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.full },
  statusTagText: { fontSize: 11, fontWeight: "700" },

  bar: {
    height: 7,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: spacing.md,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  barLabel: { ...typography.caption, marginTop: 6 },

  factGrid: { flexDirection: "row", gap: spacing.md, marginTop: spacing.md },
  fact: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  factLabel: { ...typography.caption },
  factValue: { ...typography.body, fontWeight: "600", marginTop: 3 },
  factSub: { ...typography.caption, marginTop: 1 },

  dueBox: {
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    marginTop: spacing.md,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
  },
  dueText: { ...typography.small, color: colors.text, flex: 1 },

  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}18`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  actionText: { color: colors.teal, fontWeight: "600", fontSize: 14 },

  sectionTitle: { ...typography.h3, marginBottom: spacing.sm },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 9,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  listRowActive: { backgroundColor: "rgba(255,255,255,0.05)" },
  listDot: { width: 8, height: 8, borderRadius: 4 },
  listLabel: { ...typography.body, flex: 1 },
  listPct: { ...typography.small, fontWeight: "600" },

  footnote: { ...typography.caption, textAlign: "center", lineHeight: 16 },
});
