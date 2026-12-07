import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { WarrantyStatus } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";
import { fmtDate, fmtKm, fmtRupees } from "@/lib/format";

const STAGE_META: Record<string, { label: string; color: string; icon: string }> = {
  in_warranty: { label: "In warranty", color: colors.green, icon: "shield-checkmark" },
  ending: { label: "Ending soon", color: colors.amber, icon: "alert-circle" },
  expired: { label: "Out of warranty", color: colors.red, icon: "shield-outline" },
  unknown: { label: "Not on file", color: colors.textMuted, icon: "help-circle-outline" },
};

const LIMIT_WORD: Record<string, string> = {
  time: "the date",
  distance: "the distance",
};

export default function WarrantyScreen() {
  const { t } = useI18n();
  const [data, setData] = useState<WarrantyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await journey.warranty());
    } catch (e: any) {
      Alert.alert("Could not load warranty", e?.message ?? "Please try again.");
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
  const nearExpiry = data.stage === "ending" || data.stage === "expired";
  const limitWord = data.limited_by ? LIMIT_WORD[data.limited_by] ?? data.limited_by : null;

  return (
    <View style={styles.flex}>
      <Header title={t("warr.title")} subtitle={t("warr.subtitle")} />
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
        {/* ---------- Status ---------- */}
        <Card variant={data.stage === "in_warranty" ? "highlight" : "default"}>
          <View style={styles.statusRow}>
            <Ionicons name={meta.icon as any} size={26} color={meta.color} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.statusLabel, { color: meta.color }]}>
                {meta.label}
              </Text>
              {data.effective_days_remaining !== null &&
              data.effective_days_remaining > 0 ? (
                <Text style={styles.statusSub}>
                  About {data.effective_days_remaining.toLocaleString("en-IN")} days
                  left
                  {limitWord ? `, because ${limitWord} runs out first` : ""}
                </Text>
              ) : (
                <Text style={styles.statusSub}>{t("warr.ended")}</Text>
              )}
            </View>
          </View>
        </Card>

        {/* ---------- Two limits, side by side ---------- */}
        <Card>
          <Text style={styles.sectionTitle}>{t("warr.twoLimits")}</Text>

          <View style={styles.twoUp}>
            <View
              style={[
                styles.side,
                data.limited_by === "time" && styles.sideFirst,
              ]}
            >
              <Text style={styles.sideLabel}>{t("warr.byDate")}</Text>
              <Text style={styles.sideValue}>{fmtDate(data.expiry_date)}</Text>
              <Text style={styles.sideNote}>
                {data.days_remaining !== null
                  ? data.days_remaining > 0
                    ? `${data.days_remaining.toLocaleString("en-IN")} days remaining`
                    : "Passed"
                  : "No date on file"}
              </Text>
              {data.limited_by === "time" ? (
                <Text style={styles.firstTag}>{t("warr.reachedFirst")}</Text>
              ) : null}
            </View>

            <View
              style={[
                styles.side,
                data.limited_by === "distance" && styles.sideFirst,
              ]}
            >
              <Text style={styles.sideLabel}>{t("warr.byDistance")}</Text>
              <Text style={styles.sideValue}>{fmtKm(data.distance_limit_km)}</Text>
              <Text style={styles.sideNote}>
                {data.km_remaining !== null
                  ? data.km_remaining > 0
                    ? `${fmtKm(data.km_remaining)} remaining`
                    : "Passed"
                  : "No limit on file"}
              </Text>
              {data.limited_by === "distance" ? (
                <Text style={styles.firstTag}>{t("warr.reachedFirst")}</Text>
              ) : null}
            </View>
          </View>

          <View style={styles.bar}>
            <View
              style={[
                styles.barFill,
                {
                  width: `${kmPct * 100}%`,
                  backgroundColor: kmPct > 0.85 ? colors.amber : colors.teal,
                },
              ]}
            />
          </View>
          <Text style={styles.barNote}>
            {fmtKm(data.odometer_km)} estimated today
            {data.distance_limit_km ? ` of ${fmtKm(data.distance_limit_km)}` : ""}
          </Text>

          {data.limited_by ? (
            <View style={styles.calloutBox}>
              <Ionicons
                name="information-circle-outline"
                size={15}
                color={colors.teal}
              />
              <Text style={styles.callout}>
                At the rate you drive, {limitWord} is the limit you will reach first,
                so that is the one this screen counts down.
              </Text>
            </View>
          ) : null}
        </Card>

        {/* ---------- Covered ---------- */}
        {data.covered?.length ? (
          <Card>
            <Text style={styles.sectionTitle}>{t("warr.covered")}</Text>
            {data.covered.map((item) => (
              <View key={item} style={styles.listRow}>
                <Ionicons name="checkmark-circle" size={16} color={colors.green} />
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {/* ---------- Not covered ---------- */}
        {data.not_covered?.length ? (
          <Card>
            <Text style={styles.sectionTitle}>{t("warr.notCovered")}</Text>
            {data.not_covered.map((item) => (
              <View key={item} style={styles.listRow}>
                <Ionicons name="close-circle" size={16} color={colors.textFaint} />
                <Text style={[styles.listText, { color: colors.textMuted }]}>
                  {item}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}

        {/* ---------- Plans ---------- */}
        {data.plans?.length ? (
          <Card variant={nearExpiry ? "highlight" : "default"}>
            <Text style={styles.sectionTitle}>
              {data.stage === "expired" ? "Service packages" : "Keep your cover going"}
            </Text>
            {nearExpiry ? (
              <Text style={styles.plansIntro}>
                {data.stage === "expired"
                  ? "Factory cover has ended. These packages pick up where it left off."
                  : "Cover is close enough to its end that extending it is worth a look. Prices start at the figures below and depend on the car's condition."}
              </Text>
            ) : null}
            {data.plans.map((plan) => (
              <View key={plan.name} style={styles.plan}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <Text style={styles.planDetail}>{plan.detail}</Text>
                </View>
                <Text style={styles.planPrice}>from {fmtRupees(plan.price_from)}</Text>
              </View>
            ))}
            <Button
              label={t("warr.talkAdvisor")}
              variant="secondary"
              onPress={() =>
                Alert.alert(
                  "Advisor requested",
                  "An advisor who already knows your car will reach out on your usual channel."
                )
              }
              style={{ marginTop: spacing.sm }}
            />
          </Card>
        ) : null}

        <Text style={styles.footnote}>
          Distance figures are estimates from your own driving, corrected at each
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
  statusSub: { ...typography.small, marginTop: 2, lineHeight: 18 },

  sectionTitle: { ...typography.h3, marginBottom: spacing.md },

  twoUp: { flexDirection: "row", gap: spacing.sm },
  side: {
    flex: 1,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  sideFirst: {
    borderColor: `${colors.teal}50`,
    backgroundColor: `${colors.teal}10`,
  },
  sideLabel: { ...typography.caption },
  sideValue: { ...typography.body, fontWeight: "700", marginTop: 3 },
  sideNote: { ...typography.caption, marginTop: 3, lineHeight: 15 },
  firstTag: {
    ...typography.caption,
    color: colors.teal,
    marginTop: 6,
    fontWeight: "600",
  },

  bar: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: spacing.md,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  barNote: { ...typography.caption, marginTop: 4, marginBottom: spacing.md },

  calloutBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
  },
  callout: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  listText: { ...typography.body, flex: 1, lineHeight: 19 },

  plansIntro: {
    ...typography.small,
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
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
