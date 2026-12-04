import React, { useEffect, useState, useRef } from "react";
import { View, Text, StyleSheet, ScrollView, Animated } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { loyalty } from "@/api";
import type { LoyaltyData } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

const TIER_COLORS: Record<string, string> = {
  gold: colors.yellow,
  silver: "#cbd5e1",
  bronze: colors.orange,
};

const R = 70;
const CIRCUMFERENCE = 2 * Math.PI * R;

export default function LoyaltyScreen() {
  const [data, setData] = useState<LoyaltyData | null>(null);
  const [loading, setLoading] = useState(true);
  const animValue = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    loyalty.getMe()
      .then((d) => {
        setData(d);
        const pct = d.next_tier_threshold > 0
          ? Math.min(1, (d.next_tier_threshold - d.points_to_next_tier) / d.next_tier_threshold)
          : 0;
        Animated.timing(animValue, {
          toValue: pct,
          duration: 1200,
          useNativeDriver: false,
        }).start();
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Spinner />;
  if (!data) return null;

  const tierColor = TIER_COLORS[data.tier] ?? colors.orange;

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header title="Loyalty Rewards" />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Ring card */}
        <Card style={[styles.ringCard, { borderColor: `${tierColor}40` }]}>
          <View style={styles.tierRow}>
            <Text style={[styles.tierLabel, { color: tierColor }]}>
              {data.tier.toUpperCase()} MEMBER
            </Text>
          </View>

          <View style={styles.ringWrap}>
            <Svg width={180} height={180} viewBox="0 0 180 180">
              {/* Background track */}
              <Circle
                cx={90} cy={90} r={R}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth={12}
                strokeLinecap="round"
                rotation={-90}
                origin="90, 90"
              />
              {/* Animated fill */}
              <AnimatedCircle
                cx={90} cy={90} r={R}
                fill="none"
                stroke={tierColor}
                strokeWidth={12}
                strokeLinecap="round"
                rotation={-90}
                origin="90, 90"
                strokeDasharray={CIRCUMFERENCE}
                animValue={animValue}
                circumference={CIRCUMFERENCE}
                tierColor={tierColor}
              />
            </Svg>
            <View style={styles.ringCenter}>
              <Text style={styles.pointsBig}>{data.points_balance.toLocaleString()}</Text>
              <Text style={styles.pointsSub}>points</Text>
            </View>
          </View>

          {data.next_tier && (
            <Text style={styles.nextTierText}>
              <Text style={{ color: tierColor }}>{data.points_to_next_tier.toLocaleString()} pts</Text>
              {" "}to unlock{" "}
              <Text style={{ color: colors.text, fontWeight: "600" }}>
                {data.next_tier.charAt(0).toUpperCase() + data.next_tier.slice(1)}
              </Text>
            </Text>
          )}
        </Card>

        {/* Stats */}
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statVal}>{data.lifetime_points.toLocaleString()}</Text>
            <Text style={styles.statKey}>Lifetime</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statVal}>{data.points_balance.toLocaleString()}</Text>
            <Text style={styles.statKey}>Balance</Text>
          </View>
        </View>

        {/* Ledger */}
        <Text style={styles.heading}>Recent Activity</Text>
        {data.ledger.slice(0, 10).map((entry) => (
          <Card key={entry.id} style={styles.ledgerItem}>
            <View style={styles.ledgerRow}>
              <Text style={styles.ledgerDesc}>{entry.description || entry.event_type.replace(/_/g, " ")}</Text>
              <Text style={[styles.ledgerPts, { color: entry.points >= 0 ? colors.teal : colors.red }]}>
                {entry.points >= 0 ? "+" : ""}{entry.points}
              </Text>
            </View>
            <Text style={styles.ledgerDate}>
              {new Date(entry.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </Text>
          </Card>
        ))}
      </ScrollView>
    </View>
  );
}

// Animated SVG circle wrapper
function AnimatedCircle({
  animValue,
  circumference,
  tierColor,
  ...props
}: any) {
  const strokeDashoffset = animValue.interpolate({
    inputRange: [0, 1],
    outputRange: [circumference, 0],
  });
  const AnimatedCircleNative = Animated.createAnimatedComponent(Circle);
  return (
    <AnimatedCircleNative
      {...props}
      strokeDashoffset={strokeDashoffset}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  ringCard: { alignItems: "center", borderWidth: 1 },
  tierRow: { marginBottom: spacing.sm },
  tierLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 2 },
  ringWrap: { position: "relative", width: 180, height: 180, justifyContent: "center", alignItems: "center" },
  ringCenter: { position: "absolute", alignItems: "center" },
  pointsBig: { color: colors.text, fontSize: 32, fontWeight: "800" },
  pointsSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  nextTierText: { color: colors.textMuted, fontSize: 13, marginTop: spacing.sm, textAlign: "center" },
  statsRow: {
    flexDirection: "row", backgroundColor: colors.card,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.cardBorder,
    marginVertical: spacing.sm,
  },
  stat: { flex: 1, alignItems: "center", padding: spacing.md },
  statVal: { color: colors.text, fontSize: 20, fontWeight: "700" },
  statKey: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
  statDivider: { width: 1, backgroundColor: "rgba(255,255,255,0.08)", marginVertical: spacing.sm },
  heading: { color: colors.textMuted, fontSize: 14, fontWeight: "600", marginBottom: spacing.sm, marginTop: spacing.sm },
  ledgerItem: { marginBottom: spacing.sm - 4 },
  ledgerRow: { flexDirection: "row", justifyContent: "space-between" },
  ledgerDesc: { color: colors.text, fontSize: 13, flex: 1, textTransform: "capitalize" },
  ledgerPts: { fontSize: 14, fontWeight: "700" },
  ledgerDate: { color: colors.textFaint, fontSize: 11, marginTop: 3 },
});
