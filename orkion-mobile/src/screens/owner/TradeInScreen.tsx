import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { TradeIn } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

function rupees(n: number) {
  return `Rs ${n.toLocaleString("en-IN")}`;
}

export default function TradeInScreen() {
  const [data, setData] = useState<TradeIn | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [requested, setRequested] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await journey.tradein());
    } catch (e: any) {
      Alert.alert("Could not load trade-in", e.message);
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

  const hasEquity = data.equity_high > 0;

  return (
    <View style={styles.flex}>
      <Header title="Trade-in" subtitle="What your car is worth today" />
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
        {data.hold_reason ? (
          <Card variant="danger">
            <View style={styles.row}>
              <Ionicons name="pause-circle-outline" size={20} color={colors.red} />
              <Text style={styles.holdText}>{data.hold_reason}</Text>
            </View>
          </Card>
        ) : null}

        <Card variant={data.open ? "highlight" : "default"}>
          <Text style={styles.label}>Estimated value</Text>
          <Text style={styles.bigRange}>
            {rupees(data.value_low)}
            <Text style={styles.dash}> – </Text>
            {rupees(data.value_high)}
          </Text>
          <Text style={styles.sourceNote}>
            {data.source === "estimate"
              ? "Estimated from the sale price, age and your distance"
              : "From the latest valuation on file"}
            {" · "}
            {data.odometer_km.toLocaleString("en-IN")} km
            {" · "}
            {data.years_owned} years owned
          </Text>
        </Card>

        <Card>
          <Text style={styles.sectionTitle}>Where you stand</Text>

          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>Car value (low end)</Text>
            <Text style={styles.lineValue}>{rupees(data.value_low)}</Text>
          </View>
          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>Left on the loan</Text>
            <Text style={[styles.lineValue, { color: colors.textMuted }]}>
              {data.loan_payoff > 0 ? `- ${rupees(data.loan_payoff)}` : "Nothing outstanding"}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.lineRow}>
            <Text style={[styles.lineLabel, { color: colors.text, fontWeight: "600" }]}>
              Your equity
            </Text>
            <Text
              style={[
                styles.lineValue,
                { color: hasEquity ? colors.green : colors.red, fontWeight: "700" },
              ]}
            >
              {rupees(data.equity_low)} – {rupees(data.equity_high)}
            </Text>
          </View>

          <Text style={styles.equityNote}>
            {hasEquity
              ? "This is what you could put towards your next car after the loan is settled."
              : "The loan is currently larger than the car's value, so there is nothing to carry over yet."}
          </Text>
        </Card>

        {data.open ? (
          <Card variant="highlight">
            <View style={styles.row}>
              <Ionicons name="trending-up" size={20} color={colors.teal} />
              <Text style={styles.openTitle}>Your upgrade window is open</Text>
            </View>
            <Text style={styles.openBody}>
              Your car is worth more than what is left on the loan. A salesperson who
              already has your service history can walk you through the options — no
              forms, no repeating yourself.
            </Text>
            <Button
              label={requested ? "A salesperson will call you" : "Talk to a salesperson"}
              variant={requested ? "secondary" : "primary"}
              disabled={requested}
              onPress={() => {
                setRequested(true);
                Alert.alert(
                  "Hand-off created",
                  "A salesperson has your value range, loan payoff and full service history. They will reach you in your usual channel."
                );
              }}
              style={{ marginTop: spacing.md }}
            />
          </Card>
        ) : (
          <Card>
            <View style={styles.row}>
              <Ionicons name="time-outline" size={20} color={colors.textMuted} />
              <Text style={styles.closedTitle}>Not the right moment yet</Text>
            </View>
            <Text style={styles.closedBody}>
              We will tell you the moment an upgrade actually makes sense for you —
              when the value clears the loan, a lease is ending, or a large repair is
              quoted. Until then there is nothing worth acting on.
            </Text>
          </Card>
        )}

        <View style={styles.noteBox}>
          <Ionicons name="information-circle-outline" size={15} color={colors.textMuted} />
          <Text style={styles.note}>{data.note}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  holdText: { ...typography.body, color: colors.red, flex: 1, lineHeight: 19 },
  label: { ...typography.small, color: colors.textMuted },
  bigRange: { fontSize: 22, fontWeight: "700", color: colors.text, marginTop: 6 },
  dash: { color: colors.textFaint, fontWeight: "400" },
  sourceNote: { ...typography.caption, marginTop: 6, lineHeight: 16 },
  sectionTitle: { ...typography.h3, marginBottom: spacing.md },
  lineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 7,
  },
  lineLabel: { ...typography.body, color: colors.textMuted },
  lineValue: { ...typography.body, fontWeight: "600" },
  divider: { height: 1, backgroundColor: colors.cardBorder, marginVertical: spacing.sm },
  equityNote: { ...typography.caption, marginTop: spacing.sm, lineHeight: 16 },
  openTitle: { ...typography.h3, color: colors.teal, flex: 1 },
  openBody: { ...typography.body, color: colors.textMuted, marginTop: spacing.sm, lineHeight: 20 },
  closedTitle: { ...typography.h3, flex: 1 },
  closedBody: { ...typography.body, color: colors.textMuted, marginTop: spacing.sm, lineHeight: 20 },
  noteBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  note: { ...typography.caption, flex: 1, lineHeight: 16 },
});
