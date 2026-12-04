import React from "react";
import { View, Text, StyleSheet, ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Card from "@/components/Card";
import Header from "@/components/Header";
import { colors, spacing } from "@/theme";

const TIPS = [
  { icon: "thermometer-outline", title: "Pre-monsoon check", desc: "Check tyre pressure and wipers before the rains arrive.", color: colors.blue },
  { icon: "leaf-outline", title: "Eco driving tip", desc: "Maintain 60–80 km/h on highways to maximize fuel efficiency.", color: colors.green },
  { icon: "battery-charging-outline", title: "Battery care", desc: "Short trips reduce battery health. Consider a trickle charge if parked for >7 days.", color: colors.yellow },
  { icon: "water-outline", title: "Coolant level", desc: "Check coolant at every service or if temperature gauge rises above normal.", color: colors.orange },
];

const WEAR = [
  { label: "Engine Oil", pct: 65, color: colors.green },
  { label: "Brake Pads", pct: 48, color: colors.yellow },
  { label: "Air Filter", pct: 30, color: colors.orange },
  { label: "Tyres", pct: 72, color: colors.green },
];

export default function InsightsScreen() {
  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header title="Insights" subtitle="Vehicle health & tips" />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Wear forecast */}
        <Text style={styles.sectionTitle}>Wear Forecast</Text>
        <Card>
          {WEAR.map((w, i) => (
            <View key={w.label} style={[styles.wearRow, i < WEAR.length - 1 && styles.wearBorder]}>
              <Text style={styles.wearLabel}>{w.label}</Text>
              <View style={styles.wearBarWrap}>
                <View style={styles.wearBarTrack}>
                  <View style={[styles.wearBarFill, { width: `${w.pct}%`, backgroundColor: w.color }]} />
                </View>
                <Text style={[styles.wearPct, { color: w.color }]}>{w.pct}%</Text>
              </View>
            </View>
          ))}
        </Card>

        {/* Tips */}
        <Text style={[styles.sectionTitle, { marginTop: spacing.md }]}>Vehicle Tips</Text>
        {TIPS.map((tip) => (
          <Card key={tip.title} style={styles.tipCard}>
            <View style={styles.tipRow}>
              <View style={[styles.tipIcon, { backgroundColor: `${tip.color}20` }]}>
                <Ionicons name={tip.icon as any} size={20} color={tip.color} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.tipTitle}>{tip.title}</Text>
                <Text style={styles.tipDesc}>{tip.desc}</Text>
              </View>
            </View>
          </Card>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  sectionTitle: { color: colors.textMuted, fontSize: 14, fontWeight: "600", marginBottom: spacing.sm },
  wearRow: { paddingVertical: 10 },
  wearBorder: { borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)" },
  wearLabel: { color: colors.text, fontSize: 13, marginBottom: 6 },
  wearBarWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  wearBarTrack: { flex: 1, height: 6, backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 3, overflow: "hidden" },
  wearBarFill: { height: "100%", borderRadius: 3 },
  wearPct: { fontSize: 12, fontWeight: "600", width: 32, textAlign: "right" },
  tipCard: { marginBottom: spacing.sm },
  tipRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  tipIcon: { width: 40, height: 40, borderRadius: 10, justifyContent: "center", alignItems: "center" },
  tipTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  tipDesc: { color: colors.textMuted, fontSize: 12, marginTop: 3, lineHeight: 17 },
});
