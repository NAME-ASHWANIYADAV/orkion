import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  RefreshControl, Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { staff, analytics, clearTokens } from "@/api";
import type { Customer, KPIs } from "@/api";
import Card from "@/components/Card";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

export default function StaffDashboardScreen() {
  const navigation = useNavigation<any>();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filtered, setFiltered] = useState<Customer[]>([]);
  const [kpis, setKpis] = useState<KPIs | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [cs, kpi] = await Promise.all([
        staff.listCustomers(0, 100),
        analytics.kpis().catch(() => null),
      ]);
      setCustomers(cs);
      setFiltered(cs);
      setKpis(kpi);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const q = search.toLowerCase();
    setFiltered(q ? customers.filter((c) =>
      c.full_name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)
    ) : customers);
  }, [search, customers]);

  if (loading) return <Spinner />;

  const CHANNEL_ICON: Record<string, string> = {
    whatsapp: "logo-whatsapp",
    email: "mail-outline",
    sms: "phone-portrait-outline",
    push: "notifications-outline",
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.logoText}><Text style={{ color: colors.teal }}>ORK</Text>ION</Text>
          <Text style={styles.logoSub}>Staff Console</Text>
        </View>
        <TouchableOpacity onPress={async () => { await clearTokens(); navigation.replace("Login"); }}>
          <Text style={{ color: colors.textFaint, fontSize: 12 }}>Sign out</Text>
        </TouchableOpacity>
      </View>

      {/* KPI tiles */}
      {kpis && (
        <View style={styles.kpiRow}>
          {[
            { label: "Customers", val: kpis.total_customers, color: colors.text },
            { label: "High Risk", val: kpis.high_churn_risk, color: colors.red },
            { label: "Open Cases", val: kpis.open_cases, color: colors.orange },
            { label: "Outbox", val: kpis.outbox_queued, color: colors.teal },
          ].map((k) => (
            <View key={k.label} style={styles.kpiTile}>
              <Text style={[styles.kpiVal, { color: k.color }]}>{k.val}</Text>
              <Text style={styles.kpiLabel}>{k.label}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Search */}
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={16} color={colors.textMuted} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search customers…"
          placeholderTextColor={colors.textFaint}
          autoCorrect={false}
        />
      </View>

      {/* Customer list */}
      <FlatList
        data={filtered}
        keyExtractor={(c) => c.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.teal} />}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => navigation.navigate("Owner360", { customerId: item.id })} activeOpacity={0.8}>
            <Card style={styles.customerCard}>
              <View style={styles.customerRow}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{item.full_name[0].toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.customerName}>{item.full_name}</Text>
                  <Text style={styles.customerEmail}>{item.email}</Text>
                </View>
                <View style={styles.channelBadge}>
                  <Ionicons name={(CHANNEL_ICON[item.preferred_channel] ?? "ellipsis-horizontal") as any} size={14} color={colors.textMuted} />
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
              </View>
            </Card>
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <Card><Text style={{ color: colors.textMuted, textAlign: "center" }}>No customers found.</Text></Card>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    padding: spacing.md, paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)",
  },
  logoText: { fontSize: 20, fontWeight: "800", color: colors.text },
  logoSub: { color: colors.textFaint, fontSize: 10 },
  kpiRow: {
    flexDirection: "row",
    padding: spacing.sm,
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  kpiTile: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.sm,
    alignItems: "center",
  },
  kpiVal: { fontSize: 20, fontWeight: "800" },
  kpiLabel: { color: colors.textFaint, fontSize: 10, marginTop: 2, textAlign: "center" },
  searchWrap: {
    flexDirection: "row", alignItems: "center",
    margin: spacing.md, marginBottom: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.cardBorder,
    paddingHorizontal: 12,
  },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, paddingVertical: 10, color: colors.text, fontSize: 14 },
  list: { paddingHorizontal: spacing.md, paddingBottom: 40 },
  customerCard: { marginBottom: spacing.sm - 4 },
  customerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: `${colors.teal}20`,
    justifyContent: "center", alignItems: "center",
  },
  avatarText: { color: colors.teal, fontWeight: "700", fontSize: 16 },
  customerName: { color: colors.text, fontSize: 14, fontWeight: "600" },
  customerEmail: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
  channelBadge: { width: 28, alignItems: "center" },
});
