/**
 * The 12-month plan.
 *
 * The audit found three items here. The plan is built on the server from the
 * source tables — the service due range, part checks, insurance and PUC, the
 * warranty end, every booking, declined work and the upgrade window — so this
 * screen only groups what `journey.timeline(12)` returns by month and renders
 * it. Estimated dates read as ranges, and every item carries the reason it is
 * on the list.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { ServiceDue, TimelineItem } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import WhyChip from "@/components/WhyChip";
import { fmtDate, fmtKm, fmtLabel, fmtRange, fmtRelative } from "@/lib/format";
import { t, useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

const KIND_META: Record<string, { icon: string; color: string; label: string }> = {
  service: { icon: "construct-outline", color: colors.blue, label: "tl.service" },
  booking: { icon: "calendar", color: colors.teal, label: "tl.booking" },
  part_check: { icon: "git-commit-outline", color: colors.amber, label: "tl.partCheck" },
  document: { icon: "document-text-outline", color: colors.purple, label: "tl.document" },
  warranty: { icon: "shield-outline", color: colors.orange, label: "tl.warranty" },
  declined_work: { icon: "alert-circle-outline", color: colors.red, label: "tl.declined" },
  tradein: { icon: "trending-up", color: colors.green, label: "tl.tradeIn" },
};

const STATUS_TONE: Record<string, { color: string; label: string }> = {
  booked: { color: colors.teal, label: "tl.booked" },
  overdue: { color: colors.red, label: "tl.overdue" },
  estimated: { color: colors.blue, label: "tl.estimated" },
  due: { color: colors.amber, label: "tl.due" },
  watch_soon: { color: colors.amber, label: "tl.watchSoon" },
  expired: { color: colors.red, label: "tl.expired" },
  upcoming: { color: colors.textMuted, label: "tl.upcoming" },
  open: { color: colors.purple, label: "tl.open" },
  completed: { color: colors.green, label: "tl.completed" },
};

const MONTH_KEYS = [
  "mon.1", "mon.2", "mon.3", "mon.4", "mon.5", "mon.6",
  "mon.7", "mon.8", "mon.9", "mon.10", "mon.11", "mon.12",
];

function monthKey(iso: string) {
  return iso.slice(0, 7); // "2027-03"
}

function monthLabel(key: string) {
  const [y, m] = key.split("-").map(Number);
  return `${t(MONTH_KEYS[(m || 1) - 1])} ${y}`;
}

function statusTone(status: string) {
  const tone = STATUS_TONE[status];
  return tone ? { color: tone.color, label: t(tone.label) } : { color: colors.textMuted, label: fmtLabel(status) };
}

/**
 * A few items carry a rule id rather than a sentence. Show the sentence as the
 * reason line, and hand a bare rule id to the chip instead of printing it.
 */
const RULE_ID = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

function reasonParts(reason: string): { text: string; ruleIds: string[] } {
  const value = (reason ?? "").trim();
  if (!value) return { text: "", ruleIds: [] };
  if (RULE_ID.test(value)) return { text: "", ruleIds: [value] };
  return { text: value, ruleIds: [] };
}

export default function TimelineScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<any>();
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [due, setDue] = useState<ServiceDue | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await journey.timeline(12);
      setItems(data.items ?? []);
      setDue(data.service_due ?? null);
      setToday(data.today ?? null);
    } catch (e: any) {
      Alert.alert(t("tl.loadFail"), e?.message ?? t("common.tryAgain2"));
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

  const hasRoute = useCallback(
    (name: string) => {
      const names: string[] = [];
      let nav: any = navigation;
      for (let i = 0; i < 4 && nav; i += 1) {
        try {
          const state = nav.getState?.();
          if (state?.routeNames) names.push(...state.routeNames);
        } catch {
          // Nothing to add from a navigator that has not settled.
        }
        nav = nav.getParent?.();
      }
      return names.includes(name);
    },
    [navigation]
  );

  const openAppointment = useCallback(
    (appointmentId: string | null | undefined) => {
      if (appointmentId && hasRoute("Appointment")) {
        navigation.navigate("Appointment", { appointmentId });
        return;
      }
      navigation.navigate("OwnerTabs", { screen: "Service" });
    },
    [hasRoute, navigation]
  );

  /** The appointment behind a booked item, when the item names one. */
  const appointmentIdFor = useCallback(
    (item: TimelineItem): string | null => {
      if (item.id.startsWith("booking:")) return item.id.slice("booking:".length);
      if (item.kind === "service") return due?.booked?.appointment_id ?? null;
      return null;
    },
    [due]
  );

  const onPressItem = useCallback(
    (item: TimelineItem) => {
      if (item.status === "booked") {
        openAppointment(appointmentIdFor(item));
        return;
      }
      switch (item.kind) {
        case "warranty":
          return navigation.navigate("Warranty");
        case "tradein":
          return navigation.navigate("TradeIn");
        case "document":
          return navigation.navigate("Documents");
        case "part_check":
          return navigation.navigate("VehicleProfile");
        case "declined_work":
          return navigation.navigate("OwnerTabs", { screen: "Service" });
        default:
          return navigation.navigate("OwnerTabs", { screen: "Service" });
      }
    },
    [appointmentIdFor, navigation, openAppointment]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, TimelineItem[]>();
    for (const item of items) {
      const key = monthKey(item.date_from);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [items]);

  const span = useMemo(() => {
    if (!today) return "";
    const start = new Date(`${today}T00:00:00`);
    const end = new Date(start);
    end.setMonth(end.getMonth() + 12);
    const first = grouped[0]?.[0];
    const from = first && first < monthKey(today) ? `${first}-01` : today;
    return `${fmtDate(from)} – ${fmtDate(end.toISOString().slice(0, 10))}`;
  }, [grouped, today]);

  if (loading) return <Spinner />;

  const renderItem = (item: TimelineItem, isLast: boolean) => {
    const kind = KIND_META[item.kind];
    const meta = kind
      ? { ...kind, label: t(kind.label) }
      : { icon: "ellipse-outline", color: colors.teal, label: fmtLabel(item.kind) };
    const tone = statusTone(item.status);
    const when = fmtRange(item.date_from, item.date_to);
    const past = today ? item.date_from < today : false;
    const reason = reasonParts(item.reason);

    return (
      <View key={item.id} style={styles.itemRow}>
        <View style={styles.rail}>
          <View
            style={[
              styles.railDot,
              { borderColor: meta.color },
              past && styles.railDotPast,
            ]}
            accessibilityRole="image"
            accessibilityLabel={meta.label}
          >
            <Ionicons name={meta.icon as any} size={12} color={meta.color} />
          </View>
          {!isLast ? <View style={styles.railLine} /> : null}
        </View>

        <TouchableOpacity
          style={styles.itemPress}
          activeOpacity={0.8}
          onPress={() => onPressItem(item)}
          accessibilityRole="button"
          accessibilityLabel={`${meta.label}: ${item.title}. ${when}. ${tone.label}. ${item.subtitle}`}
        >
          <Card style={[styles.itemCard, past && styles.itemCardPast]}>
            <View style={styles.itemHead}>
              <Text style={styles.itemTitle}>{item.title}</Text>
              <View style={[styles.pill, { borderColor: `${tone.color}66` }]}>
                <Text style={[styles.pillText, { color: tone.color }]}>{tone.label}</Text>
              </View>
            </View>

            <Text style={[styles.itemDate, { color: meta.color }]}>
              {when}
              {today ? ` · ${fmtRelative(item.date_from, new Date(`${today}T00:00:00`))}` : ""}
            </Text>

            {item.subtitle ? <Text style={styles.itemSub}>{item.subtitle}</Text> : null}

            {reason.text || reason.ruleIds.length > 0 ? (
              <View style={styles.reasonRow}>
                {reason.text ? <Text style={styles.reasonText}>{reason.text}</Text> : null}
                <WhyChip
                  plain={reason.text ? [reason.text] : []}
                  ruleIds={reason.ruleIds}
                  compact={!!reason.text}
                />
              </View>
            ) : null}
          </Card>
        </TouchableOpacity>
      </View>
    );
  };

  /* Month headers stick to the top as the owner scrolls through the year. */
  const children: React.ReactNode[] = [];
  const stickyIndices: number[] = [];

  for (const [key, monthItems] of grouped) {
    const allPast = today ? monthItems.every((i) => i.date_from < today) : false;
    stickyIndices.push(children.length);
    children.push(
      <View key={`head-${key}`} style={styles.monthHeader}>
        <Text style={styles.monthTitle}>{monthLabel(key)}</Text>
        <Text style={styles.monthCount}>
          {allPast ? "already past · " : ""}
          {monthItems.length} {monthItems.length === 1 ? "item" : "items"}
        </Text>
      </View>
    );
    children.push(
      <View key={`body-${key}`} style={styles.monthBody}>
        {monthItems.map((item, idx) => renderItem(item, idx === monthItems.length - 1))}
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <Header title={t("timeline.title")} subtitle={t("timeline.subtitle")} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.container}
        stickyHeaderIndices={stickyIndices.map((i) => i + 1)}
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
        <View style={styles.spanCard}>
          <Text style={styles.spanLabel}>{t("timeline.covering")}</Text>
          <Text style={styles.spanValue}>{span}</Text>
          {due ? (
            <Text style={styles.spanSub}>
              Next service {due.booked ? "booked for " : ""}
              {due.booked
                ? fmtDate(due.booked.date)
                : `${fmtRange(due.due_from, due.due_to)}, or at ${fmtKm(
                    due.due_km
                  )}, whichever comes first`}
              .
            </Text>
          ) : null}
        </View>

        {children}

        {grouped.length === 0 ? (
          <Card style={styles.empty}>
            <Text style={styles.emptyText}>
              Nothing is on the plan for the next 12 months. Items appear here as dates
              come into view.
            </Text>
          </Card>
        ) : null}

        <Text style={styles.footnote}>
          Dates shown as a range are estimates from the way you drive. Booking anything
          here stops the reminders for it.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { paddingBottom: spacing.xl },

  spanCard: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.teal}33`,
    backgroundColor: `${colors.teal}0d`,
  },
  spanLabel: {
    ...typography.caption,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  spanValue: { ...typography.body, fontWeight: "700", marginTop: 2 },
  spanSub: { ...typography.small, marginTop: 6, lineHeight: 18 },

  monthHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    backgroundColor: colors.midnight,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  monthTitle: {
    ...typography.small,
    color: colors.text,
    textTransform: "uppercase",
    letterSpacing: 1,
    fontWeight: "700",
  },
  monthCount: { ...typography.caption },
  monthBody: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },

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
  railDotPast: { opacity: 0.6 },
  railLine: { flex: 1, width: 1.5, backgroundColor: colors.cardBorder, marginVertical: 2 },

  itemPress: { flex: 1, marginBottom: spacing.sm },
  itemCard: { padding: spacing.md },
  itemCardPast: { opacity: 0.75 },
  itemHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  itemTitle: { ...typography.body, fontWeight: "600", flex: 1 },
  itemDate: { ...typography.caption, fontWeight: "700", marginTop: 4 },
  itemSub: { ...typography.small, marginTop: 5, lineHeight: 18 },

  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  pillText: { fontSize: 10, fontWeight: "700" },

  reasonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  reasonText: { ...typography.caption, flex: 1, lineHeight: 16 },

  empty: { marginHorizontal: spacing.md, marginTop: spacing.md },
  emptyText: { ...typography.body, color: colors.textMuted, textAlign: "center", lineHeight: 20 },

  footnote: {
    ...typography.caption,
    textAlign: "center",
    lineHeight: 16,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
});
