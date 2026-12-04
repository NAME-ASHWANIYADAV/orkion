import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from "react-native";
import { useNavigation, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { vehicles } from "@/api";
import type { VehicleDetail } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

export default function MyCarScreen() {
  const route = useRoute();
  const vehicleId = (route.params as { vehicleId?: string } | undefined)?.vehicleId;
  const navigation = useNavigation<any>();
  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Reached without a vehicle id (from a tile rather than a list): show the
    // owner's most recent car.
    const fetch = vehicleId
      ? vehicles.get(vehicleId)
      : vehicles.list().then((list) => (list[0] ? vehicles.get(list[0].id) : null));
    fetch
      .then(setVehicle)
      .catch(() => setVehicle(null))
      .finally(() => setLoading(false));
  }, [vehicleId]);

  if (loading) return <Spinner />;
  if (!vehicle) return null;

  const fmtDate = (d: string | null) =>
    d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header
        title={`${vehicle.vehicle_model?.make ?? ""} ${vehicle.vehicle_model?.model ?? ""}`}
        subtitle={vehicle.reg_number || vehicle.vin}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Quick actions */}
        <View style={styles.actions}>
          {[
            { label: "Service", icon: "construct-outline", screen: "Service" },
            { label: "Documents", icon: "document-outline", screen: "Documents" },
            { label: "Chat", icon: "chatbubble-ellipses-outline", screen: "Chat" },
          ].map((a) => (
            <TouchableOpacity
              key={a.label}
              style={styles.actionBtn}
              onPress={() => navigation.navigate(a.screen)}
            >
              <Ionicons name={a.icon as any} size={20} color={colors.teal} />
              <Text style={styles.actionLabel}>{a.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Vehicle info */}
        <Card style={styles.card}>
          <Text style={styles.sectionTitle}>Vehicle Details</Text>
          {[
            ["VIN", vehicle.vin],
            ["Registration", vehicle.reg_number || "—"],
            ["Delivered", fmtDate(vehicle.delivery_date)],
            ["Warranty Until", fmtDate(vehicle.warranty_expiry_date)],
            ["Stage", vehicle.ownership_stage?.replace(/_/g, " ") || "—"],
          ].map(([k, v]) => (
            <View key={k} style={styles.infoRow}>
              <Text style={styles.infoKey}>{k}</Text>
              <Text style={styles.infoVal}>{v}</Text>
            </View>
          ))}
        </Card>

        {/* Service history */}
        <Text style={styles.heading}>Service History</Text>
        {vehicle.repair_orders.length === 0 ? (
          <Card><Text style={{ color: colors.textMuted, textAlign: "center" }}>No service records yet.</Text></Card>
        ) : (
          vehicle.repair_orders.map((ro) => (
            <Card key={ro.id} style={styles.card}>
              <View style={styles.roRow}>
                <Text style={styles.roType}>{ro.service_type?.replace(/_/g, " ") || "Service"}</Text>
                <View style={[styles.roStatus, { backgroundColor: ro.status === "closed" ? `${colors.green}20` : `${colors.yellow}20` }]}>
                  <Text style={[styles.roStatusText, { color: ro.status === "closed" ? colors.green : colors.yellow }]}>
                    {ro.status}
                  </Text>
                </View>
              </View>
              <Text style={styles.roDate}>{fmtDate(ro.close_date || ro.open_date)}</Text>
              {ro.notes ? <Text style={styles.roNotes}>{ro.notes}</Text> : null}
              {ro.total_amount ? (
                <Text style={styles.roAmount}>₹{ro.total_amount.toLocaleString("en-IN")}</Text>
              ) : null}
            </Card>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  actions: {
    flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md,
  },
  actionBtn: {
    flex: 1,
    backgroundColor: `${colors.teal}15`,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.teal}30`,
    alignItems: "center",
    paddingVertical: 12,
    gap: 4,
  },
  actionLabel: { color: colors.teal, fontSize: 11, fontWeight: "500" },
  card: { marginBottom: spacing.sm },
  sectionTitle: { color: colors.text, fontWeight: "600", fontSize: 15, marginBottom: spacing.sm },
  infoRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)" },
  infoKey: { color: colors.textMuted, fontSize: 13 },
  infoVal: { color: colors.text, fontSize: 13, fontWeight: "500", textTransform: "capitalize" },
  heading: { color: colors.textMuted, fontSize: 14, fontWeight: "600", marginBottom: spacing.sm, marginTop: spacing.sm },
  roRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  roType: { color: colors.text, fontSize: 14, fontWeight: "600", textTransform: "capitalize" },
  roStatus: { borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 2 },
  roStatusText: { fontSize: 10, fontWeight: "600", textTransform: "uppercase" },
  roDate: { color: colors.textMuted, fontSize: 12, marginTop: 4 },
  roNotes: { color: colors.textFaint, fontSize: 12, marginTop: 4, fontStyle: "italic" },
  roAmount: { color: colors.teal, fontSize: 13, fontWeight: "600", marginTop: 4 },
});
