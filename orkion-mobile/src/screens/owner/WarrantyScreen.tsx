import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { WarrantyStatus } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const STAGE_META: Record<string, { label: string; color: string; icon: string }> = {
  in_warranty: { label: "In warranty", color: colors.green, icon: "shield-checkmark" },
  ending: { label: "Ending soon", color: colors.amber, icon: "alert-circle" },
  expired: { label: "Out of warranty", color: colors.red, icon: "shield-outline" },
  unknown: { label: "Not on file", color: colors.textMuted, icon: "help-circle-outline" },
};

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function WarrantyScreen() {
  const [data, setData] = useState<WarrantyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await journey.warranty());
    } catch (e: any) {
      Alert.alert("Could not load warranty", e.message);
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
  if (!data) return null;

  const meta = STAGE_META[data.stage] ?? STAGE_META.unknown;
  const kmPct =
    data.distance_limit_km && data.distance_limit_km > 0
      ? Math.min(data.odometer_km / data.distance_limit_km, 1)
      : 0;

  return (
    <View style={styles.flex}>
      <Header title="Warranty" subtitle="What is covered, and until when" />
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
        <Card variant={data.stage === "in_warranty" ? "highlight" : "default"}>
          <View style={styles.statusRow}>
            <Ionicons name={meta.icon as any} size={26} color={meta.color} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.statusLabel, { color: meta.color }]}>{meta.label}</Text>
              {data.effective_days_remaining !== null && data.effective_days_remaining > 0 ? (
                <Text style={styles.statusSub}>
                  About {data.effective_days_remaining} days left
                  {data.limited_by ? `, limited by ${data.limited_by}` : ""}
                </Text>
              ) : (
                <Text style={styles.statusSub}>Cover has ended on this car</Text>
              )}
            </View>
          </View>
        </Card>

        <Card>
          <Text style={styles.sectionTitle}>Two limits, whichever comes first</Text>

          <View style={styles.limitBlock}>
            <View style={styles.limitHead}>
              <Text style={styles.limitLabel}>By time</Text>
              <Text style={styles.limitValue}>{fmtDate(data.expiry_date)}</Text>
            </View>
            <Text style={styles.limitNote}>
              {data.days_remaining !== null
                ? data.days_remaining > 0
                  ? `${data.days_remaining} days remaining`
                  : "Passed"
                : "No date on file"}
            </Text>
          </View>

          <View style={styles.limitBlock}>
            <View style={styles.limitHead}>
              <Text style={styles.limitLabel}>By distance</Text>
              <Text style={styles.limitValue}>
                {data.distance_limit_km
                  ? `${data.distance_limit_km.toLocaleString("en-IN")} km`
                  : "—"}
              </Text>
            </View>
            <View style={styles.bar}>
              <View
                style={[
                  styles.barFill,
                  { width: `${kmPct * 100}%`, backgroundColor: kmPct > 0.85 ? colors.amber : colors.teal },
                ]}
              />
            </View>
            <Text style={styles.limitNote}>
              {data.odometer_km.toLocaleString("en-IN")} km estimated today
              {data.km_remaining !== null && data.km_remaining > 0
                ? ` · ${data.km_remaining.toLocaleString("en-IN")} km left`
                : ""}
            </Text>
          </View>

          {data.limited_by ? (
            <View style={styles.calloutBox}>
              <Ionicons name="information-circle-outline" size={15} color={colors.teal} />
              <Text style={styles.callout}>
                At your current driving, the {data.limited_by} limit is the one you will
                reach first.
              </Text>
            </View>
          ) : null}
        </Card>

        {data.covered ? (
          <Card>
            <Text style={styles.sectionTitle}>Covered</Text>
            {data.covered.map((item) => (
              <View key={item} style={styles.listRow}>
                <Ionicons name="checkmark-circle" size={16} color={colors.green} />
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {data.not_covered ? (
          <Card>
            <Text style={styles.sectionTitle}>Not covered</Text>
            {data.not_covered.map((item) => (
              <View key={item} style={styles.listRow}>
                <Ionicons name="close-circle" size={16} color={colors.textFaint} />
                <Text style={[styles.listText, { color: colors.textMuted }]}>{item}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {data.plans?.length ? (
          <Card>
            <Text style={styles.sectionTitle}>
              {data.stage === "expired" ? "Service packages" : "Keep your cover going"}
            </Text>
            {data.plans.map((plan) => (
              <View key={plan.name} style={styles.plan}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <Text style={styles.planDetail}>{plan.detail}</Text>
                </View>
                <Text style={styles.planPrice}>
                  from Rs {plan.price_from.toLocaleString("en-IN")}
                </Text>
              </View>
            ))}
            <Button
              label="Talk to an advisor"
              variant="secondary"
              onPress={() =>
                Alert.alert(
                  "Advisor requested",
                  "An advisor who already knows your car will reach out in your usual channel."
                )
              }
              style={{ marginTop: spacing.sm }}
            />
          </Card>
        ) : null}

        <Text style={styles.footnote}>
          Distance figures are estimates from your driving, corrected at each
          workshop visit.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  statusRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  statusLabel: { fontSize: 17, fontWeight: "700" },
  statusSub: { ...typography.small, marginTop: 2 },
  sectionTitle: { ...typography.h3, marginBottom: spacing.md },
  limitBlock: { marginBottom: spacing.md },
  limitHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  limitLabel: { ...typography.small, color: colors.textMuted },
  limitValue: { ...typography.body, fontWeight: "600" },
  limitNote: { ...typography.caption, marginTop: 4 },
  bar: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: spacing.sm,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  calloutBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
  },
  callout: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, marginBottom: spacing.sm },
  listText: { ...typography.body, flex: 1, lineHeight: 19 },
  plan: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  planName: { ...typography.body, fontWeight: "600" },
  planDetail: { ...typography.caption, marginTop: 2, lineHeight: 15 },
  planPrice: { ...typography.small, color: colors.teal, fontWeight: "600" },
  footnote: { ...typography.caption, textAlign: "center", lineHeight: 16 },
});
