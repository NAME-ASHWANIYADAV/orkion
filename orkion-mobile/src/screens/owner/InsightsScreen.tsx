import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { insights, journey } from "@/api";
import type { HealthCard, PartHealth, WeatherTip } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const TIP_ICON: Record<string, string> = {
  fluid: "water-outline",
  battery: "battery-charging-outline",
  tyre: "ellipse-outline",
  visibility: "eye-outline",
  ac: "snow-outline",
  brake: "disc-outline",
};

const STATUS_COLOR: Record<string, string> = {
  good: colors.green,
  watch: colors.amber,
  due: colors.red,
};

export default function InsightsScreen() {
  const navigation = useNavigation<any>();
  const [health, setHealth] = useState<HealthCard | null>(null);
  const [parts, setParts] = useState<PartHealth[]>([]);
  const [tips, setTips] = useState<WeatherTip[]>([]);
  const [odometer, setOdometer] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [home, ph, weather] = await Promise.all([
        journey.home().catch(() => null),
        journey.partHealth().catch(() => null),
        insights.weatherTips().catch(() => ({ recommendations: [] as WeatherTip[] })),
      ]);
      if (home) {
        setHealth(home.health_card);
        setOdometer(home.vehicle.odometer_km);
      }
      if (ph) setParts(ph.parts);
      setTips(weather.recommendations);
    } catch (e: any) {
      Alert.alert("Could not load insights", e.message);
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

  const wearing = parts.filter((p) => p.status !== "good").slice(0, 5);

  return (
    <View style={styles.flex}>
      <Header title="Driving insights" subtitle="How your driving shapes your car" />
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
        {health ? (
          <Card>
            <Text style={styles.sectionTitle}>Your driving profile</Text>

            <View style={styles.mixBar}>
              <View
                style={[
                  styles.mixSeg,
                  { flex: Math.max(health.road_mix.highway_pct, 1), backgroundColor: colors.teal },
                ]}
              />
              <View
                style={[
                  styles.mixSeg,
                  { flex: Math.max(health.road_mix.city_pct, 1), backgroundColor: colors.blue },
                ]}
              />
            </View>
            <View style={styles.legendRow}>
              <View style={styles.legend}>
                <View style={[styles.legendDot, { backgroundColor: colors.teal }]} />
                <Text style={styles.legendText}>{health.road_mix.highway_pct}% highway</Text>
              </View>
              <View style={styles.legend}>
                <View style={[styles.legendDot, { backgroundColor: colors.blue }]} />
                <Text style={styles.legendText}>{health.road_mix.city_pct}% city</Text>
              </View>
            </View>

            <View style={styles.statRow}>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{health.km_this_week.toLocaleString("en-IN")}</Text>
                <Text style={styles.statLabel}>km this week</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{health.traffic}</Text>
                <Text style={styles.statLabel}>traffic</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{health.rough_road_pct}%</Text>
                <Text style={styles.statLabel}>rough roads</Text>
              </View>
            </View>

            {odometer !== null ? (
              <Text style={styles.odo}>
                {odometer.toLocaleString("en-IN")} km estimated on the clock today
              </Text>
            ) : null}
          </Card>
        ) : null}

        <Card>
          <Text style={styles.sectionTitle}>What your driving is wearing</Text>
          {wearing.length === 0 ? (
            <Text style={styles.empty}>
              Nothing is wearing faster than expected. Your driving is gentle on the car.
            </Text>
          ) : (
            wearing.map((p) => (
              <View key={p.part} style={styles.wearRow}>
                <View style={styles.wearHead}>
                  <Text style={styles.wearLabel}>{p.label}</Text>
                  <Text style={[styles.wearPct, { color: STATUS_COLOR[p.status] }]}>
                    {p.percent_used}%
                  </Text>
                </View>
                <View style={styles.bar}>
                  <View
                    style={[
                      styles.barFill,
                      { width: `${p.percent_used}%`, backgroundColor: STATUS_COLOR[p.status] },
                    ]}
                  />
                </View>
                {p.estimated_due ? (
                  <Text style={styles.wearDue}>
                    Check between{" "}
                    {new Date(p.estimated_due.from).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}{" "}
                    and{" "}
                    {new Date(p.estimated_due.to).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}
                  </Text>
                ) : null}
              </View>
            ))
          )}
          <Button
            label="See the full car profile"
            variant="secondary"
            onPress={() => navigation.navigate("VehicleProfile")}
            style={{ marginTop: spacing.sm }}
          />
        </Card>

        {tips.length > 0 ? (
          <Card>
            <Text style={styles.sectionTitle}>Care for the season ahead</Text>
            {tips.map((tip) => (
              <View key={tip.title} style={styles.tipRow}>
                <View style={styles.tipIcon}>
                  <Ionicons
                    name={(TIP_ICON[tip.type] ?? "sunny-outline") as any}
                    size={16}
                    color={colors.teal}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tipTitle}>{tip.title}</Text>
                  <Text style={styles.tipDetail}>{tip.detail}</Text>
                </View>
              </View>
            ))}
          </Card>
        ) : null}

        <View style={styles.privacyBox}>
          <Ionicons name="lock-closed-outline" size={15} color={colors.textMuted} />
          <Text style={styles.privacy}>
            Driving data only changes timing and advice — it never prices, scores or
            judges you. Turn usage insights off in Preferences and the stored trip
            summaries are deleted.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  sectionTitle: { ...typography.h3, marginBottom: spacing.md },
  empty: { ...typography.body, color: colors.textMuted, lineHeight: 20 },

  mixBar: { flexDirection: "row", height: 8, borderRadius: radius.full, overflow: "hidden" },
  mixSeg: { height: "100%" },
  legendRow: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  legend: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { ...typography.caption, color: colors.text },

  statRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  stat: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
    alignItems: "center",
  },
  statValue: { ...typography.body, fontWeight: "700", textTransform: "capitalize" },
  statLabel: { ...typography.caption, marginTop: 2 },
  odo: { ...typography.caption, marginTop: spacing.sm, textAlign: "center" },

  wearRow: { marginBottom: spacing.md },
  wearHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  wearLabel: { ...typography.body },
  wearPct: { ...typography.small, fontWeight: "700" },
  bar: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: 6,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  wearDue: { ...typography.caption, marginTop: 5 },

  tipRow: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md },
  tipIcon: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    backgroundColor: `${colors.teal}18`,
    alignItems: "center",
    justifyContent: "center",
  },
  tipTitle: { ...typography.body, fontWeight: "600" },
  tipDetail: { ...typography.caption, marginTop: 2, lineHeight: 16 },

  privacyBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  privacy: { ...typography.caption, flex: 1, lineHeight: 16 },
});
