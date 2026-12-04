import React, { useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from "react-native";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { owner, journey, cases, clearTokens } from "@/api";
import type { OwnerProfile, JourneyHome, CaseItem } from "@/api";
import Card from "@/components/Card";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius, typography } from "@/theme";

const TILES = [
  { label: "My Car", icon: "car-sport-outline", screen: "VehicleProfile", color: colors.teal },
  { label: "Timeline", icon: "calendar-outline", screen: "Timeline", color: colors.blue },
  { label: "Service", icon: "construct-outline", screen: "Service", color: colors.blue },
  { label: "Offers", icon: "pricetag-outline", screen: "Offers", color: colors.green },
  { label: "Warranty", icon: "shield-checkmark-outline", screen: "Warranty", color: colors.orange },
  { label: "Trade-in", icon: "trending-up-outline", screen: "TradeIn", color: colors.purple },
  { label: "Documents", icon: "document-text-outline", screen: "Documents", color: colors.purple },
  { label: "Insights", icon: "stats-chart-outline", screen: "Insights", color: "#22d3ee" },
  { label: "Loyalty", icon: "gift-outline", screen: "Loyalty", color: colors.yellow },
  { label: "Chat", icon: "chatbubble-ellipses-outline", screen: "Chat", color: colors.teal },
  { label: "Cases", icon: "alert-circle-outline", screen: "Cases", color: colors.red },
  { label: "Settings", icon: "settings-outline", screen: "Preferences", color: colors.textMuted },
] as const;

// Tiles that live in the bottom tab bar rather than the stack.
const TAB_SCREENS = new Set(["Service", "Chat", "Loyalty", "Preferences"]);

const STAGE_STYLE: Record<string, { color: string; icon: string }> = {
  new_owner: { color: colors.blue, icon: "sparkles-outline" },
  routine: { color: colors.green, icon: "checkmark-circle-outline" },
  warranty_ending: { color: colors.amber, icon: "alert-circle-outline" },
  out_of_warranty: { color: colors.orange, icon: "shield-outline" },
  replacement_window: { color: colors.purple, icon: "trending-up-outline" },
  in_workshop: { color: colors.teal, icon: "construct-outline" },
};

export default function DashboardScreen() {
  const navigation = useNavigation<any>();
  const [profile, setProfile] = useState<OwnerProfile | null>(null);
  const [home, setHome] = useState<JourneyHome | null>(null);
  const [openCases, setOpenCases] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, h, cs] = await Promise.all([
        owner.getProfile(),
        journey.home().catch(() => null),
        cases.myCases().catch(() => [] as CaseItem[]),
      ]);
      setProfile(p);
      setHome(h);
      setOpenCases(cs.filter((c) => c.status === "open" || c.status === "in_progress").length);
    } catch (e: any) {
      Alert.alert("Could not load your home screen", e.message);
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

  const go = (screen: string) => {
    if (TAB_SCREENS.has(screen)) navigation.navigate("OwnerTabs", { screen });
    else navigation.navigate(screen);
  };

  const signOut = async () => {
    await clearTokens();
    navigation.replace("Login");
  };

  if (loading) return <Spinner />;

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";
  const stage = home ? STAGE_STYLE[home.stage] ?? STAGE_STYLE.routine : null;
  const hc = home?.health_card;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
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
      <View style={styles.topBar}>
        <Text style={styles.logo}>
          <Text style={{ color: colors.teal }}>ORK</Text>ION
        </Text>
        <View style={styles.topRight}>
          <Text style={styles.greetText}>Hello, {firstName}</Text>
          <TouchableOpacity onPress={signOut}>
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Anything urgent sits above everything else. */}
      {home?.in_workshop ? (
        <Card variant="highlight" style={styles.alert}>
          <View style={styles.alertRow}>
            <Ionicons name="construct" size={18} color={colors.teal} />
            <Text style={styles.alertText}>
              Your car is in the workshop. We will only send status updates until it is
              back with you.
            </Text>
          </View>
        </Card>
      ) : null}

      {openCases > 0 ? (
        <TouchableOpacity onPress={() => navigation.navigate("Cases")} activeOpacity={0.8}>
          <Card variant="danger" style={styles.alert}>
            <View style={styles.alertRow}>
              <Ionicons name="alert-circle" size={18} color={colors.red} />
              <Text style={[styles.alertText, { color: colors.red }]}>
                {openCases} open {openCases === 1 ? "complaint" : "complaints"} — we have paused
                every offer until this is sorted.
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.red} />
            </View>
          </Card>
        </TouchableOpacity>
      ) : null}

      {/* Stage banner: the home screen changes with where the owner is. */}
      {home && stage ? (
        <Card style={[styles.stageCard, { borderColor: `${stage.color}40` }]}>
          <View style={styles.stageHead}>
            <Ionicons name={stage.icon as any} size={22} color={stage.color} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.stageTitle, { color: stage.color }]}>{home.stage_title}</Text>
              <Text style={styles.stageSub}>{home.stage_subtitle}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.vehicleStrip}
            onPress={() => navigation.navigate("VehicleProfile")}
            activeOpacity={0.75}
          >
            <Ionicons name="car-sport" size={18} color={colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Text style={styles.vehicleName}>
                {home.vehicle.make} {home.vehicle.model} {home.vehicle.year}
              </Text>
              <Text style={styles.vehicleSub}>
                {home.vehicle.reg_number} · {home.vehicle.odometer_km.toLocaleString("en-IN")} km
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
          </TouchableOpacity>
        </Card>
      ) : null}

      {/* Weekly health card — read-only, never pushed as a message. */}
      {hc ? (
        <Card style={styles.block}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>This week</Text>
            <TouchableOpacity onPress={() => navigation.navigate("VehicleProfile")}>
              <Text style={styles.link}>Car health</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.statRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{hc.km_this_week.toLocaleString("en-IN")}</Text>
              <Text style={styles.statLabel}>km this week</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{hc.road_mix.highway_pct}%</Text>
              <Text style={styles.statLabel}>highway</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{hc.traffic}</Text>
              <Text style={styles.statLabel}>traffic</Text>
            </View>
          </View>

          <Text style={styles.headline}>{hc.headline}</Text>

          {hc.needs_attention.length > 0 ? (
            <View style={styles.chipRow}>
              {hc.needs_attention.map((p) => (
                <View
                  key={p.part}
                  style={[
                    styles.chip,
                    { borderColor: p.status === "due" ? `${colors.red}55` : `${colors.amber}55` },
                  ]}
                >
                  <View
                    style={[
                      styles.chipDot,
                      { backgroundColor: p.status === "due" ? colors.red : colors.amber },
                    ]}
                  />
                  <Text style={styles.chipText}>{p.label}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {hc.next_service.estimated ? (
            <TouchableOpacity
              style={styles.nextService}
              onPress={() => go("Service")}
              activeOpacity={0.75}
            >
              <Ionicons name="calendar-outline" size={15} color={colors.teal} />
              <Text style={styles.nextServiceText}>
                Next service in about {hc.next_service.km_remaining.toLocaleString("en-IN")} km
              </Text>
              <Text style={styles.link}>Book</Text>
            </TouchableOpacity>
          ) : null}
        </Card>
      ) : null}

      {/* Documents coming up for renewal. */}
      {home?.documents_expiring?.length ? (
        <TouchableOpacity onPress={() => navigation.navigate("Documents")} activeOpacity={0.8}>
          <Card style={styles.block}>
            <View style={styles.blockHead}>
              <Text style={styles.blockTitle}>Renewals coming up</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
            </View>
            {home.documents_expiring.map((d) => (
              <View key={d.doc_type} style={styles.docRow}>
                <Ionicons name="document-text-outline" size={15} color={colors.purple} />
                <Text style={styles.docName}>{d.doc_type.replace(/_/g, " ")}</Text>
                <Text style={styles.docDays}>
                  {d.days_to_expiry !== null ? `${d.days_to_expiry} days` : ""}
                </Text>
              </View>
            ))}
          </Card>
        </TouchableOpacity>
      ) : null}

      {/* Loyalty strip. */}
      {home ? (
        <TouchableOpacity onPress={() => go("Loyalty")} activeOpacity={0.8}>
          <Card style={styles.block}>
            <View style={styles.loyaltyRow}>
              <Ionicons name="gift" size={18} color={colors.yellow} />
              <Text style={styles.loyaltyText}>
                <Text style={{ textTransform: "capitalize" }}>{home.loyalty.tier}</Text> tier ·{" "}
                {home.loyalty.points.toLocaleString("en-IN")} points
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
            </View>
          </Card>
        </TouchableOpacity>
      ) : null}

      <Text style={styles.sectionTitle}>Everything else</Text>
      <View style={styles.grid}>
        {TILES.map((tile) => {
          const badge = tile.screen === "Cases" && openCases > 0 ? openCases : 0;
          return (
            <TouchableOpacity
              key={tile.screen}
              style={styles.tile}
              onPress={() => go(tile.screen)}
              activeOpacity={0.7}
            >
              <View>
                <Ionicons name={tile.icon as any} size={24} color={tile.color} />
                {badge > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.tileLabel}>{tile.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.midnight },
  content: { paddingBottom: 40 },

  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: spacing.md,
    paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  logo: { fontSize: 22, fontWeight: "800", color: colors.text },
  topRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  greetText: { color: colors.textMuted, fontSize: 12 },
  signOut: { color: colors.textFaint, fontSize: 11 },

  alert: { marginHorizontal: spacing.md, marginTop: spacing.md },
  alertRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  alertText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  stageCard: { marginHorizontal: spacing.md, marginTop: spacing.md, borderWidth: 1 },
  stageHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stageTitle: { fontSize: 16, fontWeight: "700" },
  stageSub: { ...typography.small, marginTop: 2, lineHeight: 17 },
  vehicleStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  vehicleName: { ...typography.body, fontWeight: "600" },
  vehicleSub: { ...typography.caption, marginTop: 2 },

  block: { marginHorizontal: spacing.md, marginTop: spacing.md },
  blockHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.md,
  },
  blockTitle: { ...typography.h3 },
  link: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  statRow: { flexDirection: "row", gap: spacing.sm },
  stat: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
    alignItems: "center",
  },
  statValue: { ...typography.body, fontWeight: "700", textTransform: "capitalize" },
  statLabel: { ...typography.caption, marginTop: 2 },

  headline: { ...typography.small, color: colors.text, marginTop: spacing.md, lineHeight: 18 },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: spacing.sm },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { ...typography.caption, color: colors.text },

  nextService: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  nextServiceText: { ...typography.small, color: colors.text, flex: 1 },

  docRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 5 },
  docName: { ...typography.body, flex: 1, textTransform: "capitalize" },
  docDays: { ...typography.caption, color: colors.amber },

  loyaltyRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  loyaltyText: { ...typography.body, flex: 1 },

  sectionTitle: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  grid: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: spacing.md, gap: spacing.sm },
  tile: {
    width: "22.4%",
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: "center",
    paddingVertical: 14,
    gap: 6,
  },
  tileLabel: { color: colors.textMuted, fontSize: 10, textAlign: "center" },
  badge: {
    position: "absolute",
    top: -4,
    right: -6,
    backgroundColor: colors.red,
    borderRadius: radius.full,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    justifyContent: "center",
    alignItems: "center",
  },
  badgeText: { color: "#fff", fontSize: 8, fontWeight: "700" },
});
