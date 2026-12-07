import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { care, trips } from "@/api";
import type { Forecast, SeasonBanner, TripSummary } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { fmtDate, fmtKm, fmtLabel } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Insights, with nothing invented.
 *
 * The audit found this screen showing weekly km, road mix and traffic even
 * with driving insights switched off, and generic cold-climate tips for a car
 * in Delhi. Both are gone: every usage figure now comes from
 * `trips.summary()`, which answers with `consent: false` and no figures at all
 * when the owner has not opted in, and the seasonal advice comes from
 * `care.season()`.
 */

const minutesLabel = (minutes?: number | null): string => {
  if (minutes == null || Number.isNaN(minutes)) return "—";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
};

export default function InsightsScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();

  const [summary, setSummary] = useState<TripSummary | null>(null);
  const [banner, setBanner] = useState<SeasonBanner | null>(null);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [weekly, season] = await Promise.all([
      trips.summary(7).catch(() => null),
      care.season().catch(() => null),
    ]);
    setSummary(weekly);
    setBanner(season?.banner ?? null);
    setForecast(season?.forecast ?? null);
    setCity(season?.city ?? null);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (loading) return <Spinner />;

  const consent = Boolean(summary?.consent);
  const mix = summary?.road_mix;

  return (
    <View style={styles.flex}>
      <Header title={t("ins.title")} subtitle={t("ins.subtitle")} />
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
        {/* ------------------------------------------- usage, consent first */}
        {!consent ? (
          <Card>
            <Text style={styles.sectionTitle}>{t("privacy.insights")}</Text>
            <Text style={styles.body}>
              {summary?.message ?? t("home.healthHidden")}
            </Text>
            <Text style={styles.detail}>
              With them off there is nothing here to show: no weekly km, no road mix and no traffic,
              because none of it is being held.
            </Text>
            <Button
              label={t("ins.readCollects")}
              variant="secondary"
              onPress={() => navigation.navigate("Trips")}
              style={styles.action}
            />
          </Card>
        ) : (
          <Card>
            <Text style={styles.sectionTitle}>{t("ins.yourWeek")}</Text>
            <Text style={styles.sectionSub}>
              {fmtDate(summary?.from)} to {fmtDate(summary?.to)} · {summary?.trip_count ?? 0}{" "}
              {summary?.trip_count === 1 ? "drive" : "drives"} summarised on your phone
            </Text>

            <View style={styles.statRow}>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{fmtKm(summary?.total_km)}</Text>
                <Text style={styles.statLabel}>in all</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{fmtKm(summary?.avg_daily_km)}</Text>
                <Text style={styles.statLabel}>a day</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{minutesLabel(summary?.driving_minutes)}</Text>
                <Text style={styles.statLabel}>driving</Text>
              </View>
            </View>

            {mix ? (
              <>
                <View style={styles.mixBar}>
                  <View
                    style={[
                      styles.mixSeg,
                      { flex: Math.max(mix.highway_pct, 1), backgroundColor: colors.teal },
                    ]}
                  />
                  <View
                    style={[
                      styles.mixSeg,
                      { flex: Math.max(mix.city_pct, 1), backgroundColor: colors.blue },
                    ]}
                  />
                </View>
                <Text style={styles.detail}>
                  {mix.highway_pct}% highway · {mix.city_pct}% city · {mix.rough_pct}% rough
                  {summary?.traffic_intensity
                    ? ` · ${fmtLabel(summary.traffic_intensity).toLowerCase()} traffic`
                    : ""}
                </Text>
              </>
            ) : null}

            <Button
              label={t("ins.seeEachDrive")}
              variant="secondary"
              onPress={() => navigation.navigate("Trips")}
              style={styles.action}
            />
          </Card>
        )}

        {/* ------------------------------------------------- seasonal care */}
        {banner ? (
          <Card>
            <Text style={styles.sectionTitle}>{banner.label}</Text>
            <Text style={styles.body}>{banner.headline}</Text>
            {(banner.tips ?? []).map((tip) => (
              <View key={tip.title} style={styles.tipRow}>
                <View style={styles.tipIcon}>
                  <Ionicons name="partly-sunny-outline" size={15} color={colors.teal} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tipTitle}>{tip.title}</Text>
                  <Text style={styles.detail}>{tip.body}</Text>
                </View>
              </View>
            ))}
            {forecast ? (
              <Text style={styles.detail}>
                {forecast.city}: {Math.round(forecast.max_temp_c)}° high,{" "}
                {Math.round(forecast.min_temp_c)}° low, {Math.round(forecast.rain_total_mm)} mm of
                rain over {forecast.days.length} days. {forecast.note}
              </Text>
            ) : (
              <Text style={styles.detail}>From {fmtLabel(banner.source).toLowerCase()}.</Text>
            )}
          </Card>
        ) : (
          <Card>
            <Text style={styles.sectionTitle}>{t("ins.season")}</Text>
            <Text style={styles.detail}>
              {city
                ? `No seasonal advice for ${city} right now.`
                : "No seasonal advice right now. Add your city in Settings and we can read the local forecast."}
            </Text>
          </Card>
        )}

        {/* ------------------------------------------------- what wears out */}
        <Card>
          <Text style={styles.sectionTitle}>{t("ins.wearsNext")}</Text>
          <Text style={styles.detail}>
            Brakes, tyres, fluids and the rest sit on the car profile, each with the reading it was
            last measured from.
          </Text>
          <Button
            label={t("ins.fullProfile")}
            variant="secondary"
            onPress={() => navigation.navigate("VehicleProfile")}
            style={styles.action}
          />
        </Card>

        <View style={styles.privacyBox}>
          <Ionicons name="lock-closed-outline" size={15} color={colors.textMuted} />
          <Text style={styles.detail}>
            Driving data only changes timing and advice — it never prices, scores or judges you.
            Turn driving insights off and the stored drives are deleted in the same moment.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  sectionTitle: { ...typography.h3, marginBottom: 4 },
  sectionSub: { ...typography.small, lineHeight: 17, marginBottom: spacing.sm },
  body: { ...typography.body, lineHeight: 20 },
  detail: { ...typography.caption, lineHeight: 16, marginTop: 4, flex: 1 },

  statRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  stat: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
    alignItems: "center",
  },
  statValue: { ...typography.body, fontWeight: "700" },
  statLabel: { ...typography.caption, marginTop: 2 },

  mixBar: {
    flexDirection: "row",
    height: 8,
    borderRadius: radius.full,
    overflow: "hidden",
    marginTop: spacing.md,
  },
  mixSeg: { height: "100%" },

  tipRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  tipIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.sm,
    backgroundColor: `${colors.teal}18`,
    alignItems: "center",
    justifyContent: "center",
  },
  tipTitle: { ...typography.body, fontWeight: "600" },

  action: { marginTop: spacing.md },

  privacyBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
});
