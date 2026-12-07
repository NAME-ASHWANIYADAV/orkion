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
import { offers as offersApi } from "@/api";
import type { TradeIn } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import WhyChip from "@/components/WhyChip";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";
import { fmtDate, fmtKm, fmtRupeeRange, fmtRupees } from "@/lib/format";

export default function TradeInScreen() {
  const { t } = useI18n();
  const [data, setData] = useState<TradeIn | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [interested, setInterested] = useState(false);
  const [snoozedTo, setSnoozedTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await offersApi.tradeIn();
      setData(res);
      setInterested(false);
      setSnoozedTo(null);
    } catch (e: any) {
      Alert.alert("Could not load trade-in", e?.message ?? "Please try again.");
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

  const onInterested = async () => {
    setBusy(true);
    try {
      await offersApi.tradeInInterest();
      setInterested(true);
    } catch (e: any) {
      Alert.alert("Could not pass this on", e?.message ?? "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const onNotNow = async () => {
    setBusy(true);
    try {
      const res = await offersApi.tradeInNotNow();
      setSnoozedTo(res.snoozed_until ?? null);
    } catch (e: any) {
      Alert.alert("Could not record that", e?.message ?? "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner />;
  if (!data) return null;

  const hasEquity = data.equity > 0;
  const snoozeDate = snoozedTo ?? data.snoozed_until;

  return (
    <View style={styles.flex}>
      <Header title={t("ti.title")} subtitle={t("ti.subtitle")} />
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
        {/* ---------- The value range ---------- */}
        <Card variant={data.open && !data.held ? "highlight" : "default"}>
          <Text style={styles.label}>{t("ti.estimated")}</Text>
          <Text style={styles.bigRange}>
            {fmtRupeeRange(data.value_low, data.value_high)}
          </Text>
          <Text style={styles.sourceNote}>
            {data.source === "estimate"
              ? "Estimated from the sale price, the car's age and your own distance"
              : "From the latest valuation on file"}
            {" · "}
            {fmtKm(data.odometer_km)}
            {" · "}
            {data.years_owned} {data.years_owned === 1 ? "year" : "years"} owned
          </Text>
          {data.valid_until ? (
            <Text style={styles.sourceNote}>
              Good until {fmtDate(data.valid_until)}
            </Text>
          ) : null}
        </Card>

        {/* ---------- Stale valuation, said plainly ---------- */}
        {data.valuation_stale ? (
          <Card>
            <View style={styles.row}>
              <Ionicons name="time-outline" size={18} color={colors.amber} />
              <Text style={styles.staleText}>
                This valuation is old, so treat the range as a starting point rather
                than a quote. A salesperson can price the car properly once they see
                it.
              </Text>
            </View>
          </Card>
        ) : null}

        {/* ---------- Equity, spelled out ---------- */}
        <Card>
          <Text style={styles.sectionTitle}>{t("ti.whereStand")}</Text>

          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>{t("ti.lowEnd")}</Text>
            <Text style={styles.lineValue}>{fmtRupees(data.value_low)}</Text>
          </View>
          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>{t("ti.loanLeft")}</Text>
            <Text style={[styles.lineValue, { color: colors.textMuted }]}>
              {data.loan_payoff > 0
                ? `− ${fmtRupees(data.loan_payoff)}`
                : "Nothing outstanding"}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.lineRow}>
            <Text style={[styles.lineLabel, styles.lineLabelStrong]}>{t("ti.equity")}</Text>
            <Text
              style={[
                styles.lineValue,
                { color: hasEquity ? colors.green : colors.red, fontWeight: "700" },
              ]}
            >
              {fmtRupees(data.equity)}
            </Text>
          </View>

          <Text style={styles.equityNote}>
            That is the low end of the range minus what is left on your loan — the
            cautious figure, so there is no unpleasant surprise. At the high end of
            the range it would be {fmtRupees(data.equity_high)}.
          </Text>

          <Text style={styles.equityNote}>
            {hasEquity
              ? "This is what you could put towards your next car once the loan is settled."
              : "The loan is currently larger than the car's value, so there is nothing to carry over yet."}
          </Text>
        </Card>

        {/* ---------- Held, with the rule named ---------- */}
        {data.held ? (
          <Card variant="danger">
            <View style={styles.row}>
              <Ionicons name="pause-circle-outline" size={20} color={colors.red} />
              <Text style={styles.holdTitle}>{t("ti.notRaised")}</Text>
            </View>
            <Text style={styles.holdBody}>
              {data.hold_reason ?? "A rule is holding this back."}
            </Text>
            {data.plain?.length ? (
              <View style={styles.plainBox}>
                {data.plain.map((line, i) => (
                  <View key={`${i}-${line}`} style={styles.plainRow}>
                    <Text style={styles.bullet}>·</Text>
                    <Text style={styles.plainText}>{line}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            <WhyChip ruleIds={data.rule_ids ?? []} plain={data.plain ?? []} />
          </Card>
        ) : null}

        {/* ---------- Snoozed ---------- */}
        {snoozeDate ? (
          <Card>
            <View style={styles.row}>
              <Ionicons name="moon-outline" size={18} color={colors.textMuted} />
              <Text style={styles.snoozeText}>
                You asked us to leave this alone. ORKION will not raise a trade-in
                again until {fmtDate(snoozeDate)}. The figures stay on this screen
                if you want to look.
              </Text>
            </View>
          </Card>
        ) : null}

        {/* ---------- After "I'm interested" ---------- */}
        {interested ? (
          <Card variant="highlight">
            <View style={styles.row}>
              <Ionicons name="checkmark-circle" size={20} color={colors.teal} />
              <Text style={styles.sentTitle}>A salesperson has your figures</Text>
            </View>
            <Text style={styles.sentBody}>
              They were sent exactly what you see here, so you will not be asked to
              repeat any of it:
            </Text>
            <View style={styles.sentList}>
              <Text style={styles.sentItem}>
                · The value range, {fmtRupeeRange(data.value_low, data.value_high)}
              </Text>
              <Text style={styles.sentItem}>
                · What is left on the loan, {fmtRupees(data.loan_payoff)}
              </Text>
              <Text style={styles.sentItem}>
                · Your equity, {fmtRupees(data.equity)}
              </Text>
              <Text style={styles.sentItem}>
                · The odometer, {fmtKm(data.odometer_km)}, and {data.years_owned}{" "}
                {data.years_owned === 1 ? "year" : "years"} of ownership
              </Text>
              <Text style={styles.sentItem}>
                · Your car's full service history at this dealer
              </Text>
            </View>
            <Text style={styles.sentFoot}>
              They will reach you on your usual channel, inside your quiet hours.
            </Text>
          </Card>
        ) : null}

        {/* ---------- The two actions ---------- */}
        {!interested && !snoozeDate ? (
          <Card variant={data.open && !data.held ? "highlight" : "default"}>
            {data.proposal_open ? (
              <Text style={styles.openBody}>
                A trade-in proposal is already open on your car, so the figures above
                are being worked on.
              </Text>
            ) : (
              <Text style={styles.openBody}>
                {data.open && !data.held
                  ? "Your car is worth more than what is left on the loan. A salesperson who already has your service history can walk you through the options — no forms, no repeating yourself."
                  : "You can still ask about this whenever you like. ORKION simply will not push it until the numbers are in your favour."}
              </Text>
            )}

            <Button
              label={t("ti.interested")}
              onPress={onInterested}
              loading={busy}
              style={{ marginTop: spacing.md }}
            />
            <Button
              label={t("ti.notNow")}
              variant="ghost"
              disabled={busy}
              onPress={onNotNow}
              style={{ marginTop: spacing.xs }}
            />
          </Card>
        ) : null}

        <View style={styles.noteBox}>
          <Ionicons
            name="information-circle-outline"
            size={15}
            color={colors.textMuted}
          />
          <Text style={styles.note}>
            {data.note}
            {data.as_of ? ` Figures as of ${fmtDate(data.as_of)}.` : ""}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },

  label: { ...typography.small, color: colors.textMuted },
  bigRange: { fontSize: 22, fontWeight: "700", color: colors.text, marginTop: 6 },
  sourceNote: { ...typography.caption, marginTop: 6, lineHeight: 16 },
  staleText: { ...typography.small, flex: 1, color: colors.text, lineHeight: 18 },

  sectionTitle: { ...typography.h3, marginBottom: spacing.md },
  lineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 7,
  },
  lineLabel: { ...typography.body, color: colors.textMuted },
  lineLabelStrong: { color: colors.text, fontWeight: "600" },
  lineValue: { ...typography.body, fontWeight: "600" },
  divider: { height: 1, backgroundColor: colors.cardBorder, marginVertical: spacing.sm },
  equityNote: { ...typography.caption, marginTop: spacing.sm, lineHeight: 16 },

  holdTitle: { ...typography.h3, color: colors.red, flex: 1 },
  holdBody: { ...typography.body, marginTop: spacing.sm, lineHeight: 20 },
  plainBox: { marginTop: spacing.sm, gap: 2 },
  plainRow: { flexDirection: "row", gap: 6 },
  bullet: { ...typography.small, color: colors.textFaint },
  plainText: { ...typography.small, flex: 1, lineHeight: 18 },

  snoozeText: { ...typography.small, flex: 1, lineHeight: 18 },

  sentTitle: { ...typography.h3, color: colors.teal, flex: 1 },
  sentBody: { ...typography.body, color: colors.textMuted, marginTop: spacing.sm, lineHeight: 20 },
  sentList: { marginTop: spacing.sm, gap: 3 },
  sentItem: { ...typography.small, color: colors.text, lineHeight: 18 },
  sentFoot: { ...typography.caption, marginTop: spacing.sm, lineHeight: 16 },

  openBody: { ...typography.body, color: colors.textMuted, lineHeight: 20 },

  noteBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  note: { ...typography.caption, flex: 1, lineHeight: 16 },
});
