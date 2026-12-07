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
import { loyalty } from "@/api";
import type { RewardItem, Redemption } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";
import { fmtDate, fmtLabel } from "@/lib/format";

interface RewardsData {
  tier: string;
  points_balance: number;
  rewards: RewardItem[];
  redemptions: Redemption[];
}

/** What came back from a redemption — richer than the stored row. */
interface RedeemResult {
  id: string;
  reward_title: string;
  points_spent: number;
  voucher_code: string | null;
  applied_appointment_id: string | null;
  points_balance: number;
  tier: string;
  message: string;
}

const CATEGORY_ICON: Record<string, string> = {
  service: "construct-outline",
  accessory: "cube-outline",
  wash: "water-outline",
  upgrade: "trending-up-outline",
  merchandise: "shirt-outline",
};

export default function RewardsScreen() {
  const { t } = useI18n();
  const [data, setData] = useState<RewardsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<RedeemResult | null>(null);

  const load = useCallback(async () => {
    try {
      setData((await loyalty.rewards()) as RewardsData);
    } catch (e: any) {
      Alert.alert("Could not load rewards", e?.message ?? "Please try again.");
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

  const doRedeem = async (reward: RewardItem) => {
    setBusyId(reward.id);
    try {
      const res = (await loyalty.redeem(reward.id)) as RedeemResult;
      setResult(res);
      await load();
    } catch (e: any) {
      Alert.alert("Could not redeem this", e?.message ?? "Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const confirmRedeem = (reward: RewardItem) => {
    Alert.alert(
      reward.title,
      `${reward.points_cost.toLocaleString("en-IN")} points will be taken from your balance of ${(
        data?.points_balance ?? 0
      ).toLocaleString("en-IN")}. A voucher code comes back straight away.`,
      [
        { text: "Keep my points", style: "cancel" },
        { text: "Spend the points", onPress: () => doRedeem(reward) },
      ]
    );
  };

  if (loading) return <Spinner />;
  if (!data) return null;

  const rewardTitle = (id: string) =>
    data.rewards.find((r) => r.id === id)?.title ?? "Reward";

  return (
    <View style={styles.flex}>
      <Header title={t("rew.title")} subtitle={t("rew.subtitle")} />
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
        {/* ---------- The voucher just redeemed ---------- */}
        {result ? (
          <Card variant="highlight">
            <View style={styles.row}>
              <Ionicons name="ticket-outline" size={20} color={colors.teal} />
              <Text style={styles.voucherHead}>{result.reward_title} is yours</Text>
            </View>
            <Text
              style={styles.voucherCode}
              accessibilityLabel={`Voucher code ${result.voucher_code ?? "pending"}`}
            >
              {result.voucher_code ?? "Code on its way"}
            </Text>
            <Text style={styles.voucherBody}>
              {result.applied_appointment_id
                ? "This has been attached to your next visit, so the store already has it. Nothing to show at the counter."
                : result.message}
            </Text>
            <Text style={styles.voucherMeta}>
              {result.points_spent.toLocaleString("en-IN")} points spent ·{" "}
              {result.points_balance.toLocaleString("en-IN")} left
            </Text>
          </Card>
        ) : null}

        {/* ---------- Balance ---------- */}
        <Card>
          <View style={styles.balanceRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.balanceBig}>
                {data.points_balance.toLocaleString("en-IN")}
              </Text>
              <Text style={styles.balanceUnit}>points to spend</Text>
            </View>
            <Text style={styles.tierPill}>{fmtLabel(data.tier)}</Text>
          </View>
        </Card>

        {/* ---------- Catalogue ---------- */}
        <Text style={styles.sectionLabel}>{t("rew.catalogue")}</Text>
        {data.rewards.length === 0 ? (
          <Card>
            <Text style={styles.empty}>
              No rewards are listed for your store at the moment.
            </Text>
          </Card>
        ) : (
          data.rewards.map((reward) => {
            const open = reward.affordable && reward.tier_ok;
            return (
              <Card key={reward.id} style={open ? undefined : styles.dimmed}>
                <View style={styles.rewardHead}>
                  <View style={styles.iconWrap}>
                    <Ionicons
                      name={(CATEGORY_ICON[reward.category] ?? "gift-outline") as any}
                      size={18}
                      color={open ? colors.teal : colors.textMuted}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rewardTitle}>{reward.title}</Text>
                    <Text style={styles.rewardCategory}>
                      {fmtLabel(reward.category)}
                    </Text>
                  </View>
                  <Text style={[styles.cost, !open && { color: colors.textMuted }]}>
                    {reward.points_cost.toLocaleString("en-IN")} pts
                  </Text>
                </View>

                {reward.description ? (
                  <Text style={styles.rewardBody}>{reward.description}</Text>
                ) : null}

                {open ? (
                  <Button
                    label={t("rew.redeem")}
                    onPress={() => confirmRedeem(reward)}
                    loading={busyId === reward.id}
                    style={{ marginTop: spacing.md }}
                  />
                ) : (
                  <View style={styles.blockedBox}>
                    <Ionicons
                      name={reward.tier_ok ? "wallet-outline" : "lock-closed-outline"}
                      size={14}
                      color={colors.textMuted}
                    />
                    <Text style={styles.blockedText}>
                      {reward.blocked_reason ?? "Not available yet."}
                      {reward.tier_ok && reward.points_short > 0
                        ? ` ${reward.points_short.toLocaleString("en-IN")} points to go.`
                        : ""}
                    </Text>
                  </View>
                )}
              </Card>
            );
          })
        )}

        {/* ---------- Your vouchers ---------- */}
        <Text style={styles.sectionLabel}>{t("rew.vouchers")}</Text>
        {data.redemptions.length === 0 ? (
          <Card>
            <Text style={styles.empty}>
              You have not redeemed anything yet. Vouchers you take will be listed
              here with their codes.
            </Text>
          </Card>
        ) : (
          data.redemptions.map((r) => (
            <Card key={r.id}>
              <View style={styles.row}>
                <Ionicons name="ticket-outline" size={16} color={colors.teal} />
                <Text style={styles.redTitle}>{rewardTitle(r.reward_id)}</Text>
                <Text style={styles.redStatus}>{fmtLabel(r.status)}</Text>
              </View>
              <Text style={styles.redCode}>{r.voucher_code ?? "No code on file"}</Text>
              <Text style={styles.redMeta}>
                {r.points_spent.toLocaleString("en-IN")} points ·{" "}
                {fmtDate(r.created_at)}
                {r.applied_appointment_id ? " · attached to a visit" : ""}
              </Text>
            </Card>
          ))
        )}

        <Text style={styles.footnote}>
          Points are spent the moment a voucher is created. A voucher attached to a
          booked visit is applied at the counter for you.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },

  voucherHead: { ...typography.h3, color: colors.teal, flex: 1 },
  voucherCode: {
    fontSize: 26,
    fontWeight: "800",
    color: colors.text,
    letterSpacing: 2,
    marginTop: spacing.sm,
  },
  voucherBody: { ...typography.body, color: colors.textMuted, marginTop: spacing.sm, lineHeight: 20 },
  voucherMeta: { ...typography.caption, marginTop: spacing.sm },

  balanceRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  balanceBig: { color: colors.text, fontSize: 30, fontWeight: "800" },
  balanceUnit: { ...typography.small, marginTop: 2 },
  tierPill: {
    ...typography.caption,
    color: colors.teal,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    overflow: "hidden",
  },

  sectionLabel: { ...typography.small, color: colors.textMuted, marginTop: spacing.sm },
  empty: { ...typography.body, color: colors.textMuted, lineHeight: 20 },
  dimmed: { opacity: 0.55 },

  rewardHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  rewardTitle: { ...typography.h3 },
  rewardCategory: { ...typography.caption, marginTop: 2 },
  cost: { ...typography.body, color: colors.teal, fontWeight: "700" },
  rewardBody: {
    ...typography.small,
    color: colors.text,
    marginTop: spacing.sm,
    lineHeight: 18,
  },
  blockedBox: {
    flexDirection: "row",
    gap: 6,
    marginTop: spacing.md,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  blockedText: { ...typography.small, flex: 1, lineHeight: 18 },

  redTitle: { ...typography.body, fontWeight: "600", flex: 1 },
  redStatus: { ...typography.caption, color: colors.textMuted },
  redCode: {
    ...typography.h3,
    letterSpacing: 1.5,
    marginTop: spacing.sm,
  },
  redMeta: { ...typography.caption, marginTop: 4, lineHeight: 15 },

  footnote: {
    ...typography.caption,
    textAlign: "center",
    lineHeight: 16,
    marginTop: spacing.sm,
  },
});
