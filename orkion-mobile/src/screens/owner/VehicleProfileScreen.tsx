/**
 * The car's health, part by part.
 *
 * The audit's complaint about this screen was that it drew a car with coloured
 * dots and said nothing a person could act on: no reading, no words for the
 * status, no idea whether age or distance was the thing running out, and a
 * button that only opened an alert.
 *
 * So every part now carries its own card: the status in the server's own
 * words, what the workshop measured and what that probably reads today, how
 * much of the expected life is gone, which limit bites first, the window to
 * look at it — stated as an estimate — whether the warranty would pay, and a
 * button that actually goes somewhere.
 *
 * Open safety recalls sit above all of it, because a recall outranks wear.
 */
import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  LayoutChangeEvent,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, care, journey } from "@/api";
import type { JourneyVehicle, PartHealth, RecallItem, ServiceDue } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import RecallBanner from "@/components/RecallBanner";
import ServerBanner from "@/components/ServerBanner";
import WhyChip from "@/components/WhyChip";
import { fmtDate, fmtKm, fmtRange } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const STATUS_COLOR: Record<PartHealth["status"], string> = {
  good: colors.green,
  watch_soon: colors.amber,
  due: colors.red,
};

/** Worst first, which is also the order the server sorts the parts in. */
const STATUS_ORDER: Array<PartHealth["status"]> = ["due", "watch_soon", "good"];

/**
 * The diagram places a part by `x`/`y`. The server has sent these as 0–1
 * fractions and the brief describes them as 0–100, so accept either and clamp:
 * a dot that lands outside the box is worse than one a few pixels off.
 */
function pctOf(value: number): number {
  const n = Number.isFinite(value) ? value : 0.5;
  const pct = n <= 1 ? n * 100 : n;
  return Math.min(Math.max(pct, 3), 97);
}

/** "4 years", "a year", "18 months" — never a bare month count past a year. */
function ageSpan(months: number): string {
  if (months < 12) return `${months} months`;
  const years = months / 12;
  if (Number.isInteger(years)) return years === 1 ? "a year" : `${years} years`;
  return `${months} months`;
}

/** Which limit arrives first, with the figure behind it when there is one. */
function limitLine(part: PartHealth): string | null {
  if (part.limit === "distance") {
    return part.expected_life_km != null
      ? `This one goes on distance, not age — about ${fmtKm(
          part.expected_life_km
        )} of use at the way you drive.`
      : "This one goes on distance, not age.";
  }
  if (part.limit === "time") {
    return part.expected_life_months != null
      ? `This one goes on age, not distance — about ${ageSpan(
          part.expected_life_months
        )} from new, however little it is driven.`
      : "This one goes on age, not distance.";
  }
  return null;
}

/** A part with nothing to do carries `action: "none"`, which is not a button. */
function actionOf(part: PartHealth): { action: string; label: string } | null {
  const action = part.action?.trim();
  if (!action || action === "none") return null;
  return { action, label: part.action_label?.trim() || "Book a check" };
}

type ActionTarget = "service" | "warranty" | "chat";

/** Where an action key leads. Unknown keys open chat rather than dead-end. */
function targetFor(action: string): ActionTarget {
  const key = action.toLowerCase();
  if (key.includes("book") || key.includes("service")) return "service";
  if (key.includes("warranty")) return "warranty";
  return "chat";
}

/* ── the diagram ────────────────────────────────────────────────────────── */

function CarDiagram({
  parts,
  selected,
  onSelect,
}: {
  parts: PartHealth[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const { width } = useWindowDimensions();
  const boxW = Math.max(width - spacing.md * 2 - 32, 180);
  const boxH = boxW * 1.25;

  return (
    <View
      style={[styles.diagram, { width: boxW, height: boxH }]}
      accessibilityLabel="A top-down drawing of your car. Each dot is a part you can tap."
    >
      <View style={styles.carBody} />
      <View style={[styles.glass, { top: "20%" }]} />
      <View style={[styles.glass, { top: "68%" }]} />
      <View style={styles.roof} />

      {parts.map((part) => {
        const isSel = selected === part.key;
        return (
          <TouchableOpacity
            key={part.key}
            onPress={() => onSelect(part.key)}
            activeOpacity={0.7}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`${part.label}: ${part.status_label}`}
            accessibilityHint="Opens this part's card below the drawing"
            style={[
              styles.dot,
              {
                left: `${pctOf(part.x)}%`,
                top: `${pctOf(part.y)}%`,
                backgroundColor: STATUS_COLOR[part.status],
                transform: [{ translateX: -9 }, { translateY: -9 }, { scale: isSel ? 1.45 : 1 }],
              },
              isSel && styles.dotSelected,
            ]}
          />
        );
      })}
    </View>
  );
}

/* ── one part's card ────────────────────────────────────────────────────── */

function PartCard({
  part,
  selected,
  onPressAction,
  onLayout,
}: {
  part: PartHealth;
  selected: boolean;
  onPressAction: (part: PartHealth) => void;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const tone = STATUS_COLOR[part.status];
  const action = actionOf(part);
  const limit = limitLine(part);
  const used = Math.min(Math.max(part.life_used_pct, 0), 100);
  const measured = part.reading != null && part.unit ? `${part.reading} ${part.unit}` : null;
  const estimate =
    part.estimated_now != null && part.unit && part.estimated_now !== part.reading
      ? `${part.estimated_now} ${part.unit}`
      : null;

  return (
    <View onLayout={onLayout}>
      <Card
        style={[styles.partCard, selected && { borderColor: `${tone}aa` }]}
        variant={part.status === "due" ? "danger" : "default"}
      >
        <View style={styles.partHead}>
          <View style={[styles.listDot, { backgroundColor: tone }]} />
          <Text style={styles.partName}>{part.label}</Text>
          <View style={[styles.statusTag, { backgroundColor: `${tone}22` }]}>
            <Text style={[styles.statusTagText, { color: tone }]}>{part.status_label}</Text>
          </View>
        </View>

        {measured ? (
          <Text style={styles.partLine}>
            {measured} measured at your last visit
            {part.last_measured_on ? ` on ${fmtDate(part.last_measured_on)}` : ""}
            {part.last_measured_km != null ? `, at ${fmtKm(part.last_measured_km)}` : ""}
          </Text>
        ) : part.last_measured_km != null || part.last_measured_on ? (
          <Text style={styles.partLine}>
            Last looked at
            {part.last_measured_km != null ? ` ${fmtKm(part.last_measured_km)}` : ""}
            {part.last_measured_on ? ` on ${fmtDate(part.last_measured_on)}` : ""}
          </Text>
        ) : (
          <Text style={styles.partLine}>
            Nobody has measured this one yet, so this is worked out from your driving.
          </Text>
        )}

        {estimate ? (
          <Text style={styles.partLine}>
            About {estimate} now — our estimate from the distance since, not a measurement.
          </Text>
        ) : null}

        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${used}%`, backgroundColor: tone }]} />
        </View>
        <Text style={styles.barLabel}>{used}% of its expected life used</Text>

        {limit ? <Text style={styles.partLine}>{limit}</Text> : null}

        {part.check_from || part.check_to ? (
          <View style={styles.dueBox}>
            <Ionicons
              name="calendar-outline"
              size={15}
              color={colors.teal}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            <Text style={styles.dueText}>
              Worth a look {fmtRange(part.check_from, part.check_to)}. That window is our
              estimate from the way you drive, not a date the dealer has promised.
            </Text>
          </View>
        ) : null}

        {part.warranty_covered ? (
          <View style={styles.coveredRow}>
            <Ionicons
              name="shield-checkmark-outline"
              size={15}
              color={colors.green}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            <Text style={[styles.partLine, { color: colors.green, marginTop: 0 }]}>
              Covered by your warranty right now.
            </Text>
          </View>
        ) : null}

        {action ? (
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => onPressAction(part)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`${action.label} for your ${part.label.toLowerCase()}`}
          >
            <Text style={styles.actionText}>{action.label}</Text>
            <Ionicons
              name="arrow-forward"
              size={15}
              color={colors.teal}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          </TouchableOpacity>
        ) : null}
      </Card>
    </View>
  );
}

/* ── the screen ─────────────────────────────────────────────────────────── */

export default function VehicleProfileScreen() {
  const navigation = useNavigation<any>();
  const [vehicle, setVehicle] = useState<JourneyVehicle | null>(null);
  const [parts, setParts] = useState<PartHealth[]>([]);
  const [due, setDue] = useState<ServiceDue | null>(null);
  const [recalls, setRecalls] = useState<RecallItem[]>([]);
  const [recallsFailed, setRecallsFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [nothingYet, setNothingYet] = useState(false);
  const [booking, setBooking] = useState(false);

  // Tapping a dot should move the list to that part, so the two halves of the
  // screen stay connected on a phone where they cannot both be in view.
  const scrollRef = useRef<ScrollView>(null);
  const listTop = useRef(0);
  const rowTops = useRef<Record<string, number>>({});

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const health = await journey.partHealth();
      setVehicle(health.vehicle);
      setParts(health.parts ?? []);
      setDue(health.service_due ?? null);
      setNothingYet(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // No car on the account yet. That is a state, not a failure.
        setNothingYet(true);
        setParts([]);
      } else {
        setFailure(
          e instanceof Error && e.message
            ? e.message
            : "We could not read your car's health just now."
        );
      }
    }

    try {
      const open = await care.recalls();
      setRecalls(open.recalls ?? []);
      setRecallsFailed(false);
    } catch (e) {
      // A recall matters too much to hide behind a shrug: say we could not look.
      setRecalls([]);
      setRecallsFailed(!(e instanceof ApiError && e.status === 404));
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const selectPart = useCallback((key: string) => {
    setSelected(key);
    const y = rowTops.current[key];
    if (y != null) {
      scrollRef.current?.scrollTo({ y: Math.max(listTop.current + y - 12, 0), animated: true });
    }
  }, []);

  const go = useCallback(
    (part: PartHealth) => {
      const action = actionOf(part);
      if (!action) return;
      const target = targetFor(action.action);
      if (target === "warranty") {
        navigation.navigate("Warranty");
        return;
      }
      if (target === "service") {
        navigation.navigate("OwnerTabs", { screen: "Service" });
        return;
      }
      // Nothing routes nowhere: an unknown action opens chat carrying the part,
      // so the owner can ask a person about that exact thing.
      navigation.navigate("OwnerTabs", {
        screen: "Chat",
        params: { about: part.label, question: `About my ${part.label.toLowerCase()}` },
      });
    },
    [navigation]
  );

  const bookRecall = useCallback(
    async (vehicleRecallId: string) => {
      if (booking) return;
      setBooking(true);
      try {
        const result = await care.bookRecall(vehicleRecallId);
        const minutes = result.book?.estimated_minutes;
        Alert.alert(
          "Recall fix ready to book",
          [
            result.title,
            result.book?.remedy ?? "",
            minutes ? `About ${minutes} minutes in the workshop.` : "",
            "There is nothing to pay for this work.",
          ]
            .filter(Boolean)
            .join("\n\n"),
          [
            { text: "Later", style: "cancel" },
            {
              text: "Pick a slot",
              onPress: () => navigation.navigate("OwnerTabs", { screen: "Service" }),
            },
          ]
        );
        load();
      } catch (e: any) {
        Alert.alert("Could not start the recall booking", e?.message ?? "Please try again.");
      } finally {
        setBooking(false);
      }
    },
    [booking, load, navigation]
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  const header = (
    <Header
      title={vehicle ? `${vehicle.make} ${vehicle.model}` : "My car"}
      subtitle={vehicle?.reg_number ?? undefined}
    />
  );

  if (loading) {
    return (
      <View style={styles.flex}>
        {header}
        <ServerBanner />
        <View style={styles.centre}>
          <ActivityIndicator size="large" color={colors.teal} />
          <Text style={styles.centreText}>
            Reading your car's health, part by part. The demo server sleeps when nobody
            is using it, so the first load can take about a minute.
          </Text>
        </View>
      </View>
    );
  }

  const counts = STATUS_ORDER.map((status) => {
    const matching = parts.filter((p) => p.status === status);
    return { status, count: matching.length, label: matching[0]?.status_label ?? "" };
  }).filter((row) => row.count > 0);

  return (
    <View style={styles.flex}>
      {header}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
        }
      >
        <ServerBanner />

        {/* A recall is the most important thing on this screen. */}
        <RecallBanner recalls={recalls} onBook={bookRecall} />

        {recallsFailed ? (
          <Card>
            <Text style={styles.bodyText}>
              We could not check for open safety recalls just now. Pull down to try again.
            </Text>
          </Card>
        ) : null}

        {failure ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>We could not load your car's health</Text>
            <Text style={styles.bodyText}>{failure}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={refresh}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Try loading your car's health again"
            >
              <Ionicons name="refresh" size={15} color={colors.teal} />
              <Text style={styles.actionText}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {nothingYet ? (
          <Card>
            <Text style={styles.cardTitle}>Nothing here yet</Text>
            <Text style={styles.bodyText}>
              Once a car is on your account, this page shows every part of it: what the
              workshop measured, what it probably reads today, and what is worth looking
              at next.
            </Text>
          </Card>
        ) : null}

        {parts.length > 0 ? (
          <Card>
            <View style={styles.summaryRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.summaryValue}>
                  {vehicle ? fmtKm(vehicle.odometer_km) : "—"}
                </Text>
                <Text style={styles.summaryLabel}>
                  Estimated today from the way you drive
                </Text>
              </View>
              <View style={styles.statusPills}>
                {counts.map((row) => (
                  <View
                    key={row.status}
                    style={[styles.pill, { borderColor: `${STATUS_COLOR[row.status]}55` }]}
                    accessibilityRole="text"
                    accessibilityLabel={`${row.count} parts: ${row.label}`}
                  >
                    <View
                      style={[styles.pillDot, { backgroundColor: STATUS_COLOR[row.status] }]}
                    />
                    <Text style={styles.pillText}>
                      {row.count} {row.label.toLowerCase()}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <Text style={styles.diagramHint}>Tap a part to jump to its card</Text>
            <View style={styles.diagramWrap}>
              <CarDiagram parts={parts} selected={selected} onSelect={selectPart} />
            </View>

            {/* The part health answer travels with the service-due reasons, so the
                owner can ask why any of this is on the screen. */}
            {due?.rule_ids?.length || due?.plain?.length ? (
              <View style={styles.whyRow}>
                <WhyChip ruleIds={due?.rule_ids ?? []} plain={due?.plain ?? []} />
              </View>
            ) : null}
          </Card>
        ) : null}

        {parts.length > 0 ? (
          <View
            style={styles.list}
            onLayout={(e) => {
              listTop.current = e.nativeEvent.layout.y;
            }}
          >
            <Text style={styles.sectionTitle}>Every part, worst first</Text>
            {parts.map((part) => (
              <PartCard
                key={part.key}
                part={part}
                selected={selected === part.key}
                onPressAction={go}
                onLayout={(e) => {
                  rowTops.current[part.key] = e.nativeEvent.layout.y;
                }}
              />
            ))}
          </View>
        ) : null}

        {parts.length > 0 ? (
          <Text style={styles.footnote}>
            Every part is judged on distance and on age, whichever runs out first. The
            figures without a measurement behind them are estimates, and each one is
            corrected the next time a workshop looks at your car.
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  centre: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: spacing.md },
  centreText: { ...typography.small, textAlign: "center", lineHeight: 18 },

  cardTitle: { ...typography.h3, marginBottom: spacing.xs },
  bodyText: { ...typography.small, color: colors.text, lineHeight: 18 },

  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}18`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },

  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.sm },
  summaryValue: { fontSize: 20, fontWeight: "700", color: colors.text },
  summaryLabel: { ...typography.caption, marginTop: 2, lineHeight: 15 },
  statusPills: { alignItems: "flex-end", gap: 5 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { ...typography.caption, color: colors.text },

  whyRow: { marginTop: spacing.md },

  diagramHint: { ...typography.caption, textAlign: "center", marginTop: spacing.md },
  diagramWrap: { alignItems: "center", marginTop: spacing.sm },
  diagram: { position: "relative", alignSelf: "center" },
  carBody: {
    position: "absolute",
    left: "14%",
    right: "14%",
    top: "6%",
    bottom: "6%",
    borderRadius: 46,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.14)",
  },
  roof: {
    position: "absolute",
    left: "24%",
    right: "24%",
    top: "32%",
    bottom: "28%",
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  glass: {
    position: "absolute",
    left: "26%",
    right: "26%",
    height: "11%",
    borderRadius: 10,
    backgroundColor: "rgba(0,191,165,0.07)",
    borderWidth: 1,
    borderColor: "rgba(0,191,165,0.18)",
  },
  dot: {
    position: "absolute",
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.midnight,
  },
  dotSelected: { borderColor: colors.text },

  list: { gap: spacing.sm },
  sectionTitle: { ...typography.h3, marginBottom: spacing.xs },
  partCard: {},
  partHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  listDot: { width: 8, height: 8, borderRadius: 4 },
  partName: { ...typography.h3, flex: 1 },
  statusTag: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.full },
  statusTagText: { fontSize: 11, fontWeight: "700" },
  partLine: { ...typography.small, color: colors.text, marginTop: 6, lineHeight: 18 },

  bar: {
    height: 7,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    marginTop: spacing.md,
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },
  barLabel: { ...typography.caption, marginTop: 6 },

  dueBox: {
    flexDirection: "row",
    gap: 6,
    alignItems: "flex-start",
    marginTop: spacing.md,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
  },
  dueText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  coveredRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },

  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}18`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  actionText: { color: colors.teal, fontWeight: "600", fontSize: 14 },

  footnote: { ...typography.caption, textAlign: "center", lineHeight: 16 },
});
