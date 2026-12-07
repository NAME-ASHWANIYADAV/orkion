import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Alert,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { loyalty } from "@/api";
import type { LedgerEntry, LoyaltyData } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";
import { fmtDate, fmtLabel } from "@/lib/format";

const TIER_COLORS: Record<string, string> = {
  gold: colors.yellow,
  silver: "#cbd5e1",
  bronze: colors.orange,
};

interface LedgerData {
  points_balance: number;
  lifetime_points: number;
  earned: number;
  spent: number;
  count: number;
  entries: LedgerEntry[];
  earn_rules: Array<{ event_type: string; label: string; points: number }>;
}

interface BenefitsData {
  tier: string;
  benefits: string[];
  all_tiers: Array<{ tier: string; at: number; benefits: string[] }>;
  next_tier: string | null;
  points_to_next_tier: number;
  applies_to: string;
}

export default function LoyaltyScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<any>();
  const [me, setMe] = useState<LoyaltyData | null>(null);
  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [benefits, setBenefits] = useState<BenefitsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [m, l, b] = await Promise.all([
        loyalty.me(),
        loyalty.ledger(),
        loyalty.benefits(),
      ]);
      setMe(m);
      setLedger(l as LedgerData);
      setBenefits(b as BenefitsData);
    } catch (e: any) {
      Alert.alert("Could not load loyalty", e?.message ?? "Please try again.");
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
  if (!me) return null;

  const tierColor = TIER_COLORS[me.tier] ?? colors.orange;
  const pct = Math.max(0, Math.min(100, me.progress_pct ?? 0));
  const entries = ledger?.entries ?? me.ledger ?? [];

  return (
    <View style={styles.flex}>
      <Header
        title={t("loy.title")}
        subtitle={t("loy.subtitle")}
        showBack={false}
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
        {/* ---------- Tier, balance, progress ---------- */}
        <Card style={[styles.tierCard, { borderColor: `${tierColor}40` }]}>
          <Text style={[styles.tierLabel, { color: tierColor }]}>
            {me.tier.toUpperCase()} MEMBER
          </Text>

          <View style={styles.balanceRow}>
            <Text style={styles.balanceBig}>
              {me.points_balance.toLocaleString("en-IN")}
            </Text>
            <Text style={styles.balanceUnit}>points to spend</Text>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statVal}>
                {me.lifetime_points.toLocaleString("en-IN")}
              </Text>
              <Text style={styles.statKey}>{t("loy.lifetime")}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statVal}>
                {me.points_last_12_months.toLocaleString("en-IN")}
              </Text>
              <Text style={styles.statKey}>{t("loy.last12")}</Text>
            </View>
          </View>

          {me.next_tier ? (
            <View style={styles.progressWrap}>
              <View style={styles.progressHead}>
                <Text style={styles.progressFrom}>{fmtLabel(me.tier)}</Text>
                <Text style={styles.progressTo}>{fmtLabel(me.next_tier)}</Text>
              </View>
              <View
                style={styles.bar}
                accessibilityRole="progressbar"
                accessibilityLabel={`${pct} percent of the way to ${me.next_tier}`}
              >
                <View
                  style={[styles.barFill, { width: `${pct}%`, backgroundColor: tierColor }]}
                />
              </View>
              <Text style={styles.progressNote}>
                {me.points_to_next_tier > 0
                  ? `${me.points_to_next_tier.toLocaleString("en-IN")} points to ${fmtLabel(
                      me.next_tier
                    )}`
                  : `You have reached ${fmtLabel(me.next_tier)}`}
                {me.next_tier_at != null
                  ? `, which starts at ${me.next_tier_at.toLocaleString("en-IN")} points`
                  : ""}
                .
              </Text>
            </View>
          ) : (
            <Text style={styles.progressNote}>
              This is the top tier. Nothing more to climb.
            </Text>
          )}

          <Text style={styles.basis}>{me.tier_basis}</Text>
        </Card>

        {/* ---------- The ledger: every point traceable ---------- */}
        <Card>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>{t("loy.lineByLine")}</Text>
            {ledger ? (
              <Text style={styles.sectionCount}>
                {ledger.count} {ledger.count === 1 ? "entry" : "entries"}
              </Text>
            ) : null}
          </View>

          {ledger ? (
            <View style={styles.totalsRow}>
              <View style={styles.total}>
                <Text style={[styles.totalVal, { color: colors.teal }]}>
                  +{ledger.earned.toLocaleString("en-IN")}
                </Text>
                <Text style={styles.totalKey}>{t("loy.earned")}</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.total}>
                <Text style={[styles.totalVal, { color: colors.orange }]}>
                  −{ledger.spent.toLocaleString("en-IN")}
                </Text>
                <Text style={styles.totalKey}>{t("loy.spent")}</Text>
              </View>
            </View>
          ) : null}

          {entries.length === 0 ? (
            <Text style={styles.emptyLedger}>
              Nothing here yet. Points land when a workshop visit is closed, so your
              first service will show up on this list.
            </Text>
          ) : (
            entries.map((entry: LedgerEntry) => (
              <View key={entry.id} style={styles.ledgerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.ledgerDesc}>
                    {entry.description || fmtLabel(entry.event_type)}
                  </Text>
                  <Text style={styles.ledgerMeta}>
                    {fmtLabel(entry.event_type)} · {fmtDate(entry.created_at)}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.ledgerPts,
                    { color: entry.points >= 0 ? colors.teal : colors.orange },
                  ]}
                >
                  {entry.points >= 0 ? "+" : "−"}
                  {Math.abs(entry.points).toLocaleString("en-IN")}
                </Text>
              </View>
            ))
          )}
        </Card>

        {/* ---------- How you earn ---------- */}
        {ledger?.earn_rules?.length ? (
          <Card>
            <Text style={styles.sectionTitle}>{t("loy.howEarn")}</Text>
            {ledger.earn_rules.map((rule) => (
              <View key={rule.event_type} style={styles.ruleRow}>
                <Ionicons name="add-circle-outline" size={16} color={colors.teal} />
                <Text style={styles.ruleLabel}>{rule.label}</Text>
                <Text style={styles.rulePoints}>
                  {rule.points > 0 ? "+" : ""}
                  {rule.points.toLocaleString("en-IN")}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}

        {/* ---------- Tier benefits ---------- */}
        {benefits?.benefits?.length ? (
          <Card>
            <Text style={styles.sectionTitle}>
              What {fmtLabel(benefits.tier)} gets you
            </Text>
            {benefits.benefits.map((b) => (
              <View key={b} style={styles.benefitRow}>
                <Ionicons name="checkmark-circle" size={16} color={colors.green} />
                <Text style={styles.benefitText}>{b}</Text>
              </View>
            ))}
            <View style={styles.appliedBox}>
              <Ionicons name="information-circle-outline" size={15} color={colors.teal} />
              <Text style={styles.appliedText}>
                These are applied automatically when a visit is booked — you do not
                need to ask for them. {benefits.applies_to}
              </Text>
            </View>
          </Card>
        ) : null}

        {/* ---------- Rewards ---------- */}
        <TouchableOpacity
          onPress={() => navigation.navigate("Rewards")}
          accessibilityRole="button"
          accessibilityLabel="Open the rewards catalogue and spend your points"
        >
          <Card variant="highlight">
            <View style={styles.rewardsRow}>
              <Ionicons name="gift-outline" size={22} color={colors.teal} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rewardsTitle}>{t("loy.spendPoints")}</Text>
                <Text style={styles.rewardsBody}>
                  The rewards catalogue, and the vouchers you already hold.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </View>
          </Card>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  tierCard: { borderWidth: 1 },
  tierLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 2 },
  balanceRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, marginTop: spacing.sm },
  balanceBig: { color: colors.text, fontSize: 34, fontWeight: "800" },
  balanceUnit: { ...typography.small, marginBottom: 6 },

  statsRow: {
    flexDirection: "row",
    marginTop: spacing.md,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  stat: { flex: 1, alignItems: "center", paddingVertical: spacing.sm },
  statVal: { color: colors.text, fontSize: 18, fontWeight: "700" },
  statKey: { ...typography.caption, marginTop: 2 },
  statDivider: { width: 1, backgroundColor: "rgba(255,255,255,0.08)", marginVertical: spacing.sm },

  progressWrap: { marginTop: spacing.md },
  progressHead: { flexDirection: "row", justifyContent: "space-between" },
  progressFrom: { ...typography.caption },
  progressTo: { ...typography.caption },
  bar: {
    height: 8,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: 4,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  progressNote: { ...typography.small, marginTop: spacing.sm, lineHeight: 18 },
  basis: { ...typography.caption, marginTop: spacing.sm, lineHeight: 16 },

  sectionHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: { ...typography.h3, marginBottom: spacing.md },
  sectionCount: { ...typography.caption, marginBottom: spacing.md },

  totalsRow: {
    flexDirection: "row",
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.04)",
    marginBottom: spacing.md,
  },
  total: { flex: 1, alignItems: "center", paddingVertical: spacing.sm },
  totalVal: { fontSize: 16, fontWeight: "700" },
  totalKey: { ...typography.caption, marginTop: 2 },

  emptyLedger: { ...typography.body, color: colors.textMuted, lineHeight: 20 },
  ledgerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  ledgerDesc: { ...typography.body, lineHeight: 19 },
  ledgerMeta: { ...typography.caption, marginTop: 2 },
  ledgerPts: { fontSize: 15, fontWeight: "700" },

  ruleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 6,
  },
  ruleLabel: { ...typography.body, flex: 1, lineHeight: 19 },
  rulePoints: { ...typography.body, color: colors.teal, fontWeight: "700" },

  benefitRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  benefitText: { ...typography.body, flex: 1, lineHeight: 19 },
  appliedBox: {
    flexDirection: "row",
    gap: 6,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
    marginTop: spacing.xs,
  },
  appliedText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  rewardsRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  rewardsTitle: { ...typography.h3, color: colors.teal },
  rewardsBody: { ...typography.small, marginTop: 2, lineHeight: 17 },
});
