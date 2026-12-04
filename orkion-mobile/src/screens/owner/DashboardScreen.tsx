import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  RefreshControl, Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { owner, vehicles, cases, clearTokens } from "@/api";
import type { Vehicle, OwnerProfile, CaseItem } from "@/api";
import Card from "@/components/Card";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

const TILES = [
  { label: "My Car", icon: "car-outline", screen: "MyCar", color: colors.teal },
  { label: "Service", icon: "construct-outline", screen: "Service", color: colors.blue },
  { label: "Documents", icon: "document-outline", screen: "Documents", color: colors.purple },
  { label: "AI Chat", icon: "chatbubble-ellipses-outline", screen: "Chat", color: colors.teal },
  { label: "Loyalty", icon: "gift-outline", screen: "Loyalty", color: colors.yellow },
  { label: "Cases", icon: "shield-outline", screen: "Cases", color: colors.red },
  { label: "Insights", icon: "stats-chart-outline", screen: "Insights", color: "#22d3ee" },
  { label: "Settings", icon: "settings-outline", screen: "Preferences", color: colors.textMuted },
] as const;

const STAGE_COLORS: Record<string, string> = {
  delivered: colors.blue,
  service_due: colors.yellow,
  in_service: colors.orange,
  warranty_active: colors.green,
  warranty_expiring: colors.red,
  trade_in_candidate: colors.purple,
};

export default function DashboardScreen() {
  const navigation = useNavigation<any>();
  const [profile, setProfile] = useState<OwnerProfile | null>(null);
  const [vehicleList, setVehicleList] = useState<Vehicle[]>([]);
  const [openCases, setOpenCases] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, v, cs] = await Promise.all([
        owner.getProfile(),
        vehicles.list(),
        cases.myCases().catch(() => [] as CaseItem[]),
      ]);
      setProfile(p);
      setVehicleList(v);
      setOpenCases(cs.filter((c) => c.status === "open" || c.status === "in_progress").length);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSignOut = async () => {
    await clearTokens();
    navigation.replace("Login");
  };

  if (loading) return <Spinner />;

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.teal} />}
    >
      {/* Top bar */}
      <View style={styles.topBar}>
        <Text style={styles.logo}><Text style={{ color: colors.teal }}>ORK</Text>ION</Text>
        <View style={styles.topRight}>
          {openCases > 0 && (
            <TouchableOpacity onPress={() => navigation.navigate("Cases")} style={styles.caseBadge}>
              <Ionicons name="shield-outline" size={12} color={colors.red} />
              <Text style={styles.caseBadgeText}>{openCases} open</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.greetText}>Hello, {firstName}</Text>
          <TouchableOpacity onPress={handleSignOut}>
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Greeting */}
      <View style={styles.greetWrap}>
        <Text style={styles.greetH1}>Your Ownership Journey</Text>
        <Text style={styles.greetSub}>Everything about your vehicle, in one place.</Text>
      </View>

      {/* Quick nav grid */}
      <View style={styles.grid}>
        {TILES.map((tile) => {
          const badge = tile.screen === "Cases" && openCases > 0 ? openCases : 0;
          return (
            <TouchableOpacity
              key={tile.screen}
              style={styles.tile}
              onPress={() => navigation.navigate(tile.screen)}
              activeOpacity={0.7}
            >
              <View>
                <Ionicons name={tile.icon as any} size={26} color={tile.color} />
                {badge > 0 && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.tileLabel}>{tile.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Vehicles */}
      <Text style={styles.sectionTitle}>Your Vehicles</Text>
      {vehicleList.length === 0 ? (
        <Card><Text style={{ color: colors.textMuted, textAlign: "center" }}>No vehicles registered yet.</Text></Card>
      ) : (
        vehicleList.map((v) => (
          <TouchableOpacity key={v.id} onPress={() => navigation.navigate("MyCarDetail", { vehicleId: v.id })} activeOpacity={0.8}>
            <Card style={styles.vehicleCard}>
              <View style={styles.vehicleRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.vehicleName}>
                    {v.vehicle_model?.make} {v.vehicle_model?.model} {v.vehicle_model?.year}
                  </Text>
                  <Text style={styles.vehicleSub}>{v.reg_number || v.vin}</Text>
                </View>
                {v.ownership_stage ? (
                  <View style={[styles.stageBadge, { backgroundColor: `${STAGE_COLORS[v.ownership_stage] ?? colors.textMuted}20` }]}>
                    <Text style={[styles.stageText, { color: STAGE_COLORS[v.ownership_stage] ?? colors.textMuted }]}>
                      {v.ownership_stage.replace(/_/g, " ")}
                    </Text>
                  </View>
                ) : null}
              </View>
              {v.warranty_expiry_date && (
                <Text style={styles.vehicleMeta}>
                  Warranty until {new Date(v.warranty_expiry_date).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}
                </Text>
              )}
            </Card>
          </TouchableOpacity>
        ))
      )}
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
  topRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  caseBadge: {
    flexDirection: "row", alignItems: "center", gap: 3,
    backgroundColor: `${colors.red}20`, borderRadius: radius.full,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  caseBadgeText: { color: colors.red, fontSize: 10, fontWeight: "600" },
  greetText: { color: colors.textMuted, fontSize: 12 },
  signOut: { color: colors.textFaint, fontSize: 11 },
  greetWrap: { padding: spacing.md, paddingBottom: 0 },
  greetH1: { fontSize: 20, fontWeight: "700", color: colors.text },
  greetSub: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  grid: {
    flexDirection: "row", flexWrap: "wrap",
    padding: spacing.md, gap: spacing.sm,
  },
  tile: {
    width: "22%",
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
    position: "absolute", top: -4, right: -4,
    backgroundColor: colors.red,
    borderRadius: radius.full,
    width: 16, height: 16,
    justifyContent: "center", alignItems: "center",
  },
  badgeText: { color: "#fff", fontSize: 8, fontWeight: "700" },
  sectionTitle: { color: colors.textMuted, fontSize: 14, fontWeight: "600", paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  vehicleCard: { marginHorizontal: spacing.md, marginBottom: spacing.sm },
  vehicleRow: { flexDirection: "row", alignItems: "flex-start" },
  vehicleName: { color: colors.text, fontWeight: "600", fontSize: 15 },
  vehicleSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  stageBadge: { borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 3, marginLeft: 8 },
  stageText: { fontSize: 10, fontWeight: "600", textTransform: "capitalize" },
  vehicleMeta: { color: colors.textFaint, fontSize: 11, marginTop: 6 },
});
