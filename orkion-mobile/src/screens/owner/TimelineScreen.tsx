import React, { useCallback, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { TimelineItem } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const KIND_META: Record<string, { icon: string; color: string }> = {
  booking: { icon: "calendar", color: colors.teal },
  service: { icon: "construct-outline", color: colors.blue },
  part_check: { icon: "git-commit-outline", color: colors.amber },
  document: { icon: "document-text-outline", color: colors.purple },
  warranty: { icon: "shield-outline", color: colors.orange },
  declined_work: { icon: "alert-circle-outline", color: colors.red },
  tradein: { icon: "trending-up", color: colors.green },
};

function monthKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function dayLabel(item: TimelineItem) {
  const from = new Date(item.date);
  const short = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  if (item.date_to && item.date_to !== item.date) {
    return `${short(from)} – ${short(new Date(item.date_to))}`;
  }
  return short(from);
}

export default function TimelineScreen() {
  const navigation = useNavigation<any>();
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await journey.timeline(12);
      setItems(data.items);
    } catch (e: any) {
      Alert.alert("Could not load your timeline", e.message);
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

  const grouped = useMemo(() => {
    const map = new Map<string, TimelineItem[]>();
    for (const item of items) {
      const key = monthKey(item.date);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    return Array.from(map.entries());
  }, [items]);

  const onAction = (item: TimelineItem) => {
    if (item.kind === "warranty") return navigation.navigate("Warranty");
    if (item.kind === "tradein") return navigation.navigate("TradeIn");
    if (item.kind === "document") return navigation.navigate("Documents");
    if (item.kind === "service" || item.kind === "booking" || item.kind === "part_check") {
      return navigation.navigate("OwnerTabs", { screen: "Service" });
    }
    Alert.alert(item.title, item.detail);
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.flex}>
      <Header title="Your next 12 months" subtitle="One plan, not separate messages" />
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
        {items.length === 0 ? (
          <Card>
            <Text style={styles.empty}>
              Nothing is due in the next 12 months. We will add items here as dates
              come into view.
            </Text>
          </Card>
        ) : (
          grouped.map(([key, monthItems]) => (
            <View key={key} style={styles.monthBlock}>
              <Text style={styles.monthTitle}>{monthLabel(key)}</Text>

              {monthItems.map((item, idx) => {
                const meta = KIND_META[item.kind] ?? { icon: "ellipse-outline", color: colors.teal };
                const isLast = idx === monthItems.length - 1;
                return (
                  <View key={`${item.kind}-${item.date}-${idx}`} style={styles.itemRow}>
                    <View style={styles.rail}>
                      <View style={[styles.railDot, { borderColor: meta.color }]}>
                        <Ionicons name={meta.icon as any} size={12} color={meta.color} />
                      </View>
                      {!isLast && <View style={styles.railLine} />}
                    </View>

                    <Card style={styles.itemCard}>
                      <View style={styles.itemHead}>
                        <Text style={styles.itemTitle}>{item.title}</Text>
                        <Text style={[styles.itemDate, { color: meta.color }]}>
                          {dayLabel(item)}
                        </Text>
                      </View>
                      {item.detail ? <Text style={styles.itemDetail}>{item.detail}</Text> : null}

                      <View style={styles.itemFoot}>
                        {item.date_to && item.date_to !== item.date ? (
                          <Text style={styles.estimateTag}>estimated range</Text>
                        ) : (
                          <View />
                        )}
                        {item.action ? (
                          <TouchableOpacity style={styles.actionBtn} onPress={() => onAction(item)}>
                            <Text style={styles.actionText}>{item.action}</Text>
                            <Ionicons name="chevron-forward" size={13} color={colors.teal} />
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </Card>
                  </View>
                );
              })}
            </View>
          ))
        )}

        <Text style={styles.footnote}>
          Dates shown as a range are estimates from your driving. Booking anything
          here cancels the reminders for it.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl },
  empty: { ...typography.body, color: colors.textMuted, textAlign: "center", lineHeight: 20 },

  monthBlock: { marginBottom: spacing.lg },
  monthTitle: {
    ...typography.small,
    color: colors.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: spacing.sm,
    fontWeight: "600",
  },

  itemRow: { flexDirection: "row", gap: spacing.sm },
  rail: { width: 26, alignItems: "center" },
  railDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.midnight,
  },
  railLine: { flex: 1, width: 1.5, backgroundColor: colors.cardBorder, marginVertical: 2 },

  itemCard: { flex: 1, marginBottom: spacing.sm, padding: spacing.md },
  itemHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.sm },
  itemTitle: { ...typography.body, fontWeight: "600", flex: 1 },
  itemDate: { ...typography.caption, fontWeight: "600" },
  itemDetail: { ...typography.small, marginTop: 5, lineHeight: 18 },
  itemFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.sm,
  },
  estimateTag: { ...typography.caption, fontStyle: "italic" },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 2 },
  actionText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  footnote: { ...typography.caption, textAlign: "center", lineHeight: 16, marginTop: spacing.sm },
});
