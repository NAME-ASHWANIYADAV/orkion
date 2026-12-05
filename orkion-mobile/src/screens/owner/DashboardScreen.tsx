/**
 * Home — the stage-aware screen.
 *
 * Everything here comes from one call, `journey.home()`. The audit found Home
 * showing "Everything on track" at every stage of ownership, a distance-only
 * answer to "when is my next service?" that disagreed with Owner 360 and with
 * chat, a weekly card still showing km after driving-insights consent was
 * withdrawn, and no recall text anywhere.
 *
 * So, in order:
 *   - the layout changes with `home.stage`, and each stage leads with what
 *     matters at that point in ownership;
 *   - banners render in the order the server sorted them, a safety recall
 *     first;
 *   - the next service is read only from `home.service_due`, as a range, with
 *     the distance limit beside it and the words "whichever comes first";
 *   - the weekly card is absent, not blanked, when consent is off.
 */
import React, { useCallback, useState } from "react";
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
import { care, clearTokens, journey, owner } from "@/api";
import type { HomeBanner, JourneyHome, OwnerProfile, Renewal, WarrantyStatus } from "@/api";
import Card from "@/components/Card";
import RecallBanner from "@/components/RecallBanner";
import Spinner from "@/components/Spinner";
import WhyChip from "@/components/WhyChip";
import {
  fmtDate,
  fmtKm,
  fmtLabel,
  fmtPercent,
  fmtRange,
  fmtRelative,
  fmtRupees,
  fmtTime,
} from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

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

/** Tiles that live in the bottom tab bar rather than the stack. */
const TAB_SCREENS = new Set(["Service", "Chat", "Loyalty", "Preferences"]);

const STAGE_STYLE: Record<string, { color: string; icon: string }> = {
  new_owner: { color: colors.blue, icon: "sparkles-outline" },
  routine: { color: colors.green, icon: "checkmark-circle-outline" },
  warranty_ending: { color: colors.amber, icon: "alert-circle-outline" },
  out_of_warranty: { color: colors.orange, icon: "shield-outline" },
  replacement_window: { color: colors.purple, icon: "trending-up-outline" },
  in_workshop: { color: colors.teal, icon: "construct-outline" },
};

/**
 * What each stage leads with. The service card is always on the screen — it is
 * the shared answer — but only `routine` opens with it.
 */
type Block = "lead" | "service" | "health" | "season" | "renewals" | "loyalty";

const STAGE_ORDER: Record<string, Block[]> = {
  routine: ["service", "health", "season", "renewals", "loyalty"],
  new_owner: ["lead", "service", "health", "season", "renewals", "loyalty"],
  warranty_ending: ["lead", "service", "health", "season", "renewals", "loyalty"],
  out_of_warranty: ["lead", "service", "health", "season", "renewals", "loyalty"],
  replacement_window: ["lead", "service", "health", "season", "renewals", "loyalty"],
  in_workshop: ["lead", "service", "health", "season", "renewals", "loyalty"],
};

const RENEWAL_TONE: Record<string, string> = {
  expired: colors.red,
  due_soon: colors.amber,
};

export default function DashboardScreen() {
  const navigation = useNavigation<any>();
  const [profile, setProfile] = useState<OwnerProfile | null>(null);
  const [home, setHome] = useState<JourneyHome | null>(null);
  // Only the warranty endpoint carries the covered / not-covered lists and the
  // value packages, and only two stages lead with them.
  const [warrantyDetail, setWarrantyDetail] = useState<WarrantyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [booking, setBooking] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, h] = await Promise.all([
        owner.getProfile().catch(() => null),
        journey.home(),
      ]);
      setProfile(p);
      setHome(h);
      if (h.stage === "warranty_ending" || h.stage === "out_of_warranty") {
        setWarrantyDetail(await journey.warranty().catch(() => null));
      } else {
        setWarrantyDetail(null);
      }
    } catch (e: any) {
      Alert.alert("Could not load your home screen", e?.message ?? "Please try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // A booking made on the service screen has to show here the moment the owner
  // comes back, or Home and Owner 360 disagree again.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  /**
   * Some screens are still being registered by the lead. Check before jumping,
   * so a tap lands somewhere real rather than on a navigation error.
   */
  const hasRoute = useCallback(
    (name: string) => {
      const names: string[] = [];
      let nav: any = navigation;
      for (let i = 0; i < 4 && nav; i += 1) {
        try {
          const state = nav.getState?.();
          if (state?.routeNames) names.push(...state.routeNames);
        } catch {
          // A navigator that has not settled yet simply has nothing to add.
        }
        nav = nav.getParent?.();
      }
      return names.includes(name);
    },
    [navigation]
  );

  const go = useCallback(
    (screen: string) => {
      if (TAB_SCREENS.has(screen)) navigation.navigate("OwnerTabs", { screen });
      else navigation.navigate(screen);
    },
    [navigation]
  );

  const openAppointment = useCallback(
    (appointmentId: string | null | undefined) => {
      if (appointmentId && hasRoute("Appointment")) {
        navigation.navigate("Appointment", { appointmentId });
        return;
      }
      go("Service");
    },
    [go, hasRoute, navigation]
  );

  const openCase = useCallback(
    (caseId: string | null | undefined) => {
      if (caseId && hasRoute("CaseDetail")) {
        navigation.navigate("CaseDetail", { caseId });
        return;
      }
      navigation.navigate("Cases");
    },
    [hasRoute, navigation]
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
            { text: "Pick a slot", onPress: () => go("Service") },
          ]
        );
        load();
      } catch (e: any) {
        Alert.alert("Could not start the recall booking", e?.message ?? "Please try again.");
      } finally {
        setBooking(false);
      }
    },
    [booking, go, load]
  );

  const signOut = async () => {
    await clearTokens();
    navigation.replace("Login");
  };

  if (loading) return <Spinner />;

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";
  const stageStyle = home ? STAGE_STYLE[home.stage] ?? STAGE_STYLE.routine : STAGE_STYLE.routine;

  /* ── banners, in the order the server gave them ───────────────────────── */

  const renderBanners = () => {
    if (!home?.banners?.length) return null;
    let recallDone = false;
    return (
      <View style={styles.bannerStack}>
        {home.banners.map((banner: HomeBanner, idx: number) => {
          if (banner.kind === "recall") {
            // One banner covers every open campaign on the car.
            if (recallDone) return null;
            recallDone = true;
            const list = home.recalls?.length
              ? home.recalls
              : [
                  {
                    id: banner.recall_id ?? "recall",
                    recall_id: banner.recall_id ?? "",
                    code: "",
                    title: banner.title,
                    description: banner.subtitle,
                    severity: banner.severity ?? "normal",
                    remedy: banner.subtitle,
                    status: "open",
                    issued_date: null,
                    labour_hours: null,
                  },
                ];
            return <RecallBanner key="recall" recalls={list} onBook={bookRecall} />;
          }

          if (banner.kind === "in_workshop") {
            return (
              <TouchableOpacity
                key={`workshop-${idx}`}
                activeOpacity={0.8}
                onPress={() => openAppointment(home.service_due?.booked?.appointment_id)}
                accessibilityRole="button"
                accessibilityLabel={`${banner.title}. ${banner.action}`}
              >
                <Card variant="highlight" style={styles.banner}>
                  <View style={styles.bannerRow}>
                    <Ionicons name="construct" size={18} color={colors.teal} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.bannerTitle}>{banner.title}</Text>
                      <Text style={styles.bannerSub}>{banner.subtitle}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.teal} />
                  </View>
                </Card>
              </TouchableOpacity>
            );
          }

          return (
            <TouchableOpacity
              key={`complaint-${idx}`}
              activeOpacity={0.8}
              onPress={() => openCase(banner.case_id)}
              accessibilityRole="button"
              accessibilityLabel={`${banner.title}. ${banner.subtitle}. ${banner.action}`}
            >
              <Card variant="danger" style={styles.banner}>
                <View style={styles.bannerRow}>
                  <Ionicons name="alert-circle" size={18} color={colors.red} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.bannerTitle, { color: colors.red }]}>{banner.title}</Text>
                    <Text style={styles.bannerSub}>{banner.subtitle}</Text>
                    <Text style={styles.bannerSub}>
                      Offers stay paused until this is sorted.
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.red} />
                </View>
              </Card>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  /* ── the one answer to "when is my next service?" ─────────────────────── */

  const renderService = () => {
    if (!home) return null;
    const due = home.service_due;
    if (!due) return null;
    const booked = due.booked;

    if (booked) {
      return (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => openAppointment(booked.appointment_id)}
          accessibilityRole="button"
          accessibilityLabel={`Service booked for ${fmtDate(booked.date)}${
            booked.time ? ` at ${fmtTime(booked.time)}` : ""
          }. Opens your appointment.`}
        >
          <Card style={styles.block}>
            <View style={styles.blockHead}>
              <Text style={styles.blockTitle}>Next service</Text>
              <View style={[styles.pill, { borderColor: `${colors.teal}66` }]}>
                <Text style={[styles.pillText, { color: colors.teal }]}>Booked</Text>
              </View>
            </View>

            <Text style={styles.bigLine}>
              {fmtDate(booked.date)}
              {booked.time ? ` at ${fmtTime(booked.time)}` : ""}
            </Text>
            <Text style={styles.subLine}>
              {fmtLabel(booked.service_type)} ·{" "}
              {fmtRelative(booked.date, new Date(`${home.today}T00:00:00`))}
              {booked.status === "pending" ? " · waiting to be confirmed" : ""}
            </Text>

            {booked.leave_by_time ? (
              <Text style={styles.subLine}>
                Leave by {fmtTime(booked.leave_by_time)}
                {booked.drive_minutes ? ` — about ${booked.drive_minutes} minutes away` : ""}
              </Text>
            ) : null}
            {booked.pickup_drop ? (
              <Text style={styles.subLine}>Pick-up and drop is included.</Text>
            ) : null}

            <View style={styles.cardFoot}>
              <WhyChip ruleIds={due.rule_ids} plain={due.plain} />
              <View style={styles.footLink}>
                <Text style={styles.link}>See the visit</Text>
                <Ionicons name="chevron-forward" size={14} color={colors.teal} />
              </View>
            </View>
          </Card>
        </TouchableOpacity>
      );
    }

    const limitLine =
      due.limit === "distance"
        ? "Distance comes first at the rate you drive."
        : "Time comes first — a year since your last service.";

    return (
      <Card style={styles.block}>
        <View style={styles.blockHead}>
          <Text style={styles.blockTitle}>Next service</Text>
          {due.overdue ? (
            <View style={[styles.pill, { borderColor: `${colors.red}66` }]}>
              <Text style={[styles.pillText, { color: colors.red }]}>Overdue</Text>
            </View>
          ) : (
            <View style={[styles.pill, { borderColor: colors.cardBorder }]}>
              <Text style={[styles.pillText, { color: colors.textMuted }]}>Estimated</Text>
            </View>
          )}
        </View>

        <Text style={styles.bigLine}>{fmtRange(due.due_from, due.due_to)}</Text>
        <Text style={styles.subLine}>
          or at {fmtKm(due.due_km)}, whichever comes first
        </Text>
        <Text style={styles.subLine}>{limitLine}</Text>
        <Text style={styles.subLine}>
          You are on {fmtKm(due.odometer_km)} today
          {due.overdue
            ? ` — about ${fmtKm(Math.abs(due.km_remaining))} past the interval.`
            : ` — about ${fmtKm(due.km_remaining)} to go.`}
        </Text>

        <View style={styles.cardFoot}>
          <WhyChip ruleIds={due.rule_ids} plain={due.plain} />
          <TouchableOpacity
            onPress={() => go("Service")}
            style={styles.footLink}
            accessibilityRole="button"
            accessibilityLabel="Book your next service"
          >
            <Text style={styles.link}>Book a slot</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.teal} />
          </TouchableOpacity>
        </View>
      </Card>
    );
  };

  /* ── what each stage leads with ───────────────────────────────────────── */

  const renderLead = () => {
    if (!home) return null;

    if (home.stage === "in_workshop") {
      const booked = home.service_due?.booked;
      return (
        <Card variant="highlight" style={styles.block}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>Your car is with us</Text>
            <View style={[styles.pill, { borderColor: `${colors.teal}66` }]}>
              <Text style={[styles.pillText, { color: colors.teal }]}>In the workshop</Text>
            </View>
          </View>
          <Text style={styles.leadBody}>
            While your car is in, we hold every offer and tip back and send status
            updates only.
          </Text>
          {booked ? (
            <Text style={styles.subLine}>
              Booked in on {fmtDate(booked.date)}
              {booked.time ? ` at ${fmtTime(booked.time)}` : ""} for{" "}
              {fmtLabel(booked.service_type).toLowerCase()}.
            </Text>
          ) : null}
          <TouchableOpacity
            onPress={() => openAppointment(booked?.appointment_id)}
            style={styles.leadAction}
            accessibilityRole="button"
            accessibilityLabel="See the live job on your car"
          >
            <Ionicons name="pulse-outline" size={15} color={colors.teal} />
            <Text style={styles.link}>See the live job</Text>
          </TouchableOpacity>
        </Card>
      );
    }

    if (home.stage === "new_owner") {
      const rows = [
        {
          icon: "folder-open-outline",
          title: "Fill your glovebox",
          body: "Insurance, PUC and the invoice, kept in one place and read for their dates.",
          screen: "Documents",
        },
        {
          icon: "book-outline",
          title: "Get to know your car",
          body: "The features on your variant, and how to use them.",
          screen: "VehicleProfile",
        },
        {
          icon: "calendar-outline",
          title: "Set up your first service",
          body: `We have it down for ${fmtRange(
            home.service_due?.due_from,
            home.service_due?.due_to
          )}. Pick a slot when it suits you.`,
          screen: "Service",
        },
      ];
      return (
        <Card style={styles.block}>
          <Text style={styles.blockTitle}>Start here</Text>
          <Text style={styles.leadBody}>
            Three things, and your car looks after itself from then on.
          </Text>
          <View style={styles.leadRows}>
            {rows.map((row) => (
              <TouchableOpacity
                key={row.screen}
                style={styles.leadRow}
                activeOpacity={0.75}
                onPress={() => go(row.screen)}
                accessibilityRole="button"
                accessibilityLabel={`${row.title}. ${row.body}`}
              >
                <Ionicons name={row.icon as any} size={18} color={colors.blue} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.leadRowTitle}>{row.title}</Text>
                  <Text style={styles.leadRowBody}>{row.body}</Text>
                </View>
                <Ionicons name="chevron-forward" size={15} color={colors.textFaint} />
              </TouchableOpacity>
            ))}
          </View>
        </Card>
      );
    }

    if (home.stage === "warranty_ending") {
      const w = home.warranty;
      const stops = (warrantyDetail?.not_covered ?? w?.not_covered ?? []).slice(0, 4);
      return (
        <Card style={[styles.block, { borderColor: `${colors.amber}40` }]}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>What stops being covered</Text>
            <View style={[styles.pill, { borderColor: `${colors.amber}66` }]}>
              <Text style={[styles.pillText, { color: colors.amber }]}>Ending</Text>
            </View>
          </View>

          <Text style={styles.bigLine}>
            {w?.expiry_date ? fmtDate(w.expiry_date) : fmtKm(w?.distance_limit_km)}
          </Text>
          <Text style={styles.subLine}>
            {w?.distance_limit_km ? `or at ${fmtKm(w.distance_limit_km)}, ` : ""}
            whichever comes first
            {w?.limited_by
              ? ` — ${w.limited_by === "distance" ? "distance" : "time"} comes first for you.`
              : "."}
          </Text>
          {w?.km_remaining != null ? (
            <Text style={styles.subLine}>
              About {fmtKm(w.km_remaining)} of cover left.
            </Text>
          ) : null}

          {stops.length > 0 ? (
            <View style={styles.leadRows}>
              {stops.map((line) => (
                <View key={line} style={styles.stopRow} accessibilityRole="text">
                  <Ionicons name="close-circle-outline" size={14} color={colors.amber} />
                  <Text style={styles.leadRowBody}>{line}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.leadBody}>
              See exactly what is covered today, and what you would pay for after the
              end date.
            </Text>
          )}

          <TouchableOpacity
            onPress={() => go("Warranty")}
            style={styles.leadAction}
            accessibilityRole="button"
            accessibilityLabel="Open your warranty, with what is covered and what is not"
          >
            <Ionicons name="shield-checkmark-outline" size={15} color={colors.teal} />
            <Text style={styles.link}>See your warranty</Text>
          </TouchableOpacity>
        </Card>
      );
    }

    if (home.stage === "out_of_warranty") {
      const plans = (warrantyDetail?.plans ?? home.warranty?.plans ?? []).slice(0, 3);
      return (
        <Card style={[styles.block, { borderColor: `${colors.orange}40` }]}>
          <Text style={styles.blockTitle}>Value packages</Text>
          <Text style={styles.leadBody}>
            Cover has ended, so work is payable now. These packages hold the price of
            the usual jobs, and every quote you see is a range before anyone starts.
          </Text>

          {plans.length > 0 ? (
            <View style={styles.leadRows}>
              {plans.map((plan) => (
                <TouchableOpacity
                  key={plan.name}
                  style={styles.leadRow}
                  activeOpacity={0.75}
                  onPress={() => go("Warranty")}
                  accessibilityRole="button"
                  accessibilityLabel={`${plan.name}. ${plan.detail}. From ${fmtRupees(
                    plan.price_from
                  )}`}
                >
                  <Ionicons name="pricetag-outline" size={18} color={colors.orange} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.leadRowTitle}>{plan.name}</Text>
                    <Text style={styles.leadRowBody}>{plan.detail}</Text>
                  </View>
                  <Text style={styles.priceText}>from {fmtRupees(plan.price_from)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          <View style={styles.leadActions}>
            <TouchableOpacity
              onPress={() => go("Warranty")}
              style={styles.leadAction}
              accessibilityRole="button"
              accessibilityLabel="See the value packages on offer"
            >
              <Ionicons name="shield-outline" size={15} color={colors.teal} />
              <Text style={styles.link}>See the packages</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => go("Service")}
              style={styles.leadAction}
              accessibilityRole="button"
              accessibilityLabel="Get an estimate for your next service"
            >
              <Ionicons name="calculator-outline" size={15} color={colors.teal} />
              <Text style={styles.link}>Get an estimate</Text>
            </TouchableOpacity>
          </View>
        </Card>
      );
    }

    if (home.stage === "replacement_window") {
      return (
        <Card style={[styles.block, { borderColor: `${colors.purple}40` }]}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>Thinking about the next car</Text>
            <View style={[styles.pill, { borderColor: `${colors.purple}66` }]}>
              <Text style={[styles.pillText, { color: colors.purple }]}>Upgrade window</Text>
            </View>
          </View>
          <Text style={styles.leadBody}>
            Your car is at the age where trading it in usually works out well. We show
            the valuation as a range, with what is left on the loan taken off.
          </Text>
          <TouchableOpacity
            onPress={() => navigation.navigate("TradeIn")}
            style={styles.leadAction}
            accessibilityRole="button"
            accessibilityLabel="See what your car is worth and what you would have left over"
          >
            <Ionicons name="trending-up-outline" size={15} color={colors.teal} />
            <Text style={styles.link}>See your trade-in value</Text>
          </TouchableOpacity>
          <Text style={styles.footnote}>
            Nothing is committed here, and you can tell us later if the timing is wrong.
          </Text>
        </Card>
      );
    }

    return null;
  };

  /* ── weekly health card, or the reason it is absent ───────────────────── */

  const renderHealth = () => {
    if (!home) return null;
    const hc = home.health_card;

    if (!hc) {
      if (!home.health_card_hidden_reason) return null;
      return (
        <Card style={styles.block}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>This week</Text>
          </View>
          <Text style={styles.leadBody}>{home.health_card_hidden_reason}</Text>
          <TouchableOpacity
            onPress={() => go("Preferences")}
            style={styles.leadAction}
            accessibilityRole="button"
            accessibilityLabel="Open preferences to turn driving insights back on"
          >
            <Ionicons name="options-outline" size={15} color={colors.teal} />
            <Text style={styles.link}>Change this in Preferences</Text>
          </TouchableOpacity>
        </Card>
      );
    }

    return (
      <Card style={styles.block}>
        <View style={styles.blockHead}>
          <Text style={styles.blockTitle}>This week</Text>
          <TouchableOpacity
            onPress={() => navigation.navigate("VehicleProfile")}
            accessibilityRole="button"
            accessibilityLabel="Open car health"
          >
            <Text style={styles.link}>Car health</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statRow}>
          <View style={styles.stat} accessibilityRole="text" accessibilityLabel={`${fmtKm(hc.km_this_week)} driven this week`}>
            <Text style={styles.statValue}>{fmtKm(hc.km_this_week)}</Text>
            <Text style={styles.statLabel}>this week</Text>
          </View>
          <View
            style={styles.stat}
            accessibilityRole="text"
            accessibilityLabel={`${fmtPercent(hc.road_mix.highway_pct / 100)} of it on the highway`}
          >
            <Text style={styles.statValue}>{fmtPercent(hc.road_mix.highway_pct / 100)}</Text>
            <Text style={styles.statLabel}>highway</Text>
          </View>
          <View
            style={styles.stat}
            accessibilityRole="text"
            accessibilityLabel={`Traffic: ${hc.traffic}`}
          >
            <Text style={styles.statValue}>{fmtLabel(hc.traffic)}</Text>
            <Text style={styles.statLabel}>traffic</Text>
          </View>
        </View>

        <Text style={styles.headline}>{hc.headline}</Text>

        {hc.needs_attention.length > 0 ? (
          <View style={styles.chipRow}>
            {hc.needs_attention.map((p) => (
              <TouchableOpacity
                key={p.part}
                activeOpacity={0.75}
                onPress={() => navigation.navigate("VehicleProfile")}
                style={[
                  styles.chip,
                  { borderColor: p.status === "due" ? `${colors.red}55` : `${colors.amber}55` },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${p.label}: ${fmtLabel(p.status)}, ${Math.round(
                  p.life_used_pct
                )} percent of its life used. Opens car health.`}
              >
                <View
                  style={[
                    styles.chipDot,
                    { backgroundColor: p.status === "due" ? colors.red : colors.amber },
                  ]}
                />
                <Text style={styles.chipText}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        <Text style={styles.footnote}>
          {hc.source === "trips"
            ? `From ${hc.trips_counted} ${hc.trips_counted === 1 ? "trip" : "trips"} logged this week.`
            : "Estimated from the pace you usually drive, not from logged trips."}
        </Text>
      </Card>
    );
  };

  /* ── the season banner, which used to be buried in Insights ───────────── */

  const renderSeason = () => {
    const banner = home?.season_banner;
    if (!banner) return null;
    const tips = banner.tips.slice(0, 3);
    return (
      <Card style={[styles.block, { borderColor: `${colors.blue}33` }]}>
        <View style={styles.blockHead}>
          <View style={styles.seasonHead}>
            <Ionicons name="partly-sunny-outline" size={18} color={colors.blue} />
            <Text style={styles.blockTitle}>{banner.label}</Text>
          </View>
          <WhyChip
            plain={[
              banner.headline,
              `These tips follow the ${banner.label.toLowerCase()} where you are.`,
              `Source: ${banner.source}.`,
            ]}
            compact
          />
        </View>

        <Text style={styles.leadBody}>{banner.headline}</Text>

        <View style={styles.leadRows}>
          {tips.map((tip) => (
            <View
              key={tip.title}
              style={styles.stopRow}
              accessibilityRole="text"
              accessibilityLabel={`${tip.title}. ${tip.body}`}
            >
              <Ionicons name="ellipse" size={6} color={colors.blue} style={styles.tipDot} />
              <View style={{ flex: 1 }}>
                <Text style={styles.leadRowTitle}>{tip.title}</Text>
                <Text style={styles.leadRowBody}>{tip.body}</Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
    );
  };

  /* ── renewals and loyalty ─────────────────────────────────────────────── */

  const renderRenewals = () => {
    if (!home?.renewals?.length) return null;
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => navigation.navigate("Documents")}
        accessibilityRole="button"
        accessibilityLabel={`${home.renewals.length} renewals coming up. Opens your documents.`}
      >
        <Card style={styles.block}>
          <View style={styles.blockHead}>
            <Text style={styles.blockTitle}>Renewals coming up</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
          </View>
          {home.renewals.map((r: Renewal) => (
            <View key={r.id} style={styles.docRow}>
              <Ionicons name="document-text-outline" size={15} color={colors.purple} />
              <View style={{ flex: 1 }}>
                <Text style={styles.docName}>{r.label}</Text>
                <Text style={styles.docSub}>
                  {r.status === "expired" ? "Expired " : "Expires "}
                  {fmtDate(r.expires_at)}
                  {r.verified ? "" : " · not confirmed yet"}
                </Text>
              </View>
              <Text style={[styles.docDays, { color: RENEWAL_TONE[r.status] ?? colors.amber }]}>
                {r.days_to_expiry < 0
                  ? `${Math.abs(r.days_to_expiry)} days ago`
                  : `${r.days_to_expiry} days`}
              </Text>
            </View>
          ))}
        </Card>
      </TouchableOpacity>
    );
  };

  const renderLoyalty = () => {
    if (!home?.loyalty) return null;
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => go("Loyalty")}
        accessibilityRole="button"
        accessibilityLabel={`${fmtLabel(home.loyalty.tier)} tier with ${home.loyalty.points} points. Opens loyalty.`}
      >
        <Card style={styles.block}>
          <View style={styles.loyaltyRow}>
            <Ionicons name="gift" size={18} color={colors.yellow} />
            <Text style={styles.loyaltyText}>
              {fmtLabel(home.loyalty.tier)} tier ·{" "}
              {home.loyalty.points.toLocaleString("en-IN")} points
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
          </View>
        </Card>
      </TouchableOpacity>
    );
  };

  const BLOCKS: Record<Block, () => React.ReactNode> = {
    lead: renderLead,
    service: renderService,
    health: renderHealth,
    season: renderSeason,
    renewals: renderRenewals,
    loyalty: renderLoyalty,
  };

  const order = home ? STAGE_ORDER[home.stage] ?? STAGE_ORDER.routine : [];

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
        <Text style={styles.logo} accessibilityRole="header">
          <Text style={{ color: colors.teal }}>ORK</Text>ION
        </Text>
        <View style={styles.topRight}>
          <Text style={styles.greetText}>Hello, {firstName}</Text>
          <TouchableOpacity
            onPress={signOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </View>

      {renderBanners()}

      {home ? (
        <Card style={[styles.stageCard, { borderColor: `${stageStyle.color}40` }]}>
          <View style={styles.stageHead}>
            <Ionicons name={stageStyle.icon as any} size={22} color={stageStyle.color} />
            <View style={{ flex: 1 }}>
              <Text
                style={[styles.stageTitle, { color: stageStyle.color }]}
                accessibilityRole="header"
              >
                {home.stage_title}
              </Text>
              <Text style={styles.stageSub}>{home.stage_subtitle}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.vehicleStrip}
            onPress={() => navigation.navigate("VehicleProfile")}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`${home.vehicle.make} ${home.vehicle.model} ${home.vehicle.year}, ${fmtKm(
              home.vehicle.odometer_km
            )}. Opens your car.`}
          >
            <Ionicons name="car-sport" size={18} color={colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Text style={styles.vehicleName}>
                {home.vehicle.make} {home.vehicle.model} {home.vehicle.year}
              </Text>
              <Text style={styles.vehicleSub}>
                {home.vehicle.reg_number ? `${home.vehicle.reg_number} · ` : ""}
                {fmtKm(home.vehicle.odometer_km)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
          </TouchableOpacity>
        </Card>
      ) : null}

      {order.map((key) => (
        <React.Fragment key={key}>{BLOCKS[key]()}</React.Fragment>
      ))}

      <TouchableOpacity
        style={styles.timelineLink}
        activeOpacity={0.85}
        onPress={() => navigation.navigate("Timeline")}
        accessibilityRole="button"
        accessibilityLabel="Open your next twelve months as one plan"
      >
        <Ionicons name="calendar-outline" size={16} color={colors.teal} />
        <Text style={styles.timelineText}>Your next 12 months, in one plan</Text>
        <Ionicons name="chevron-forward" size={15} color={colors.teal} />
      </TouchableOpacity>

      <Text style={styles.sectionTitle}>Everything else</Text>
      <View style={styles.grid}>
        {TILES.map((tile) => (
          <TouchableOpacity
            key={tile.screen}
            style={styles.tile}
            onPress={() => go(tile.screen)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={tile.label}
          >
            <Ionicons name={tile.icon as any} size={24} color={tile.color} />
            <Text style={styles.tileLabel}>{tile.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.footnote}>
        Dates shown as a range are estimates from the way you drive, and they move as
        your driving does.
      </Text>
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

  bannerStack: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  banner: {},
  bannerRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  bannerTitle: { ...typography.body, fontWeight: "700" },
  bannerSub: { ...typography.small, marginTop: 2, lineHeight: 17 },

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
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  blockTitle: { ...typography.h3 },
  link: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  pill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  pillText: { fontSize: 11, fontWeight: "700" },

  bigLine: { fontSize: 20, fontWeight: "700", color: colors.text },
  subLine: { ...typography.small, marginTop: 4, lineHeight: 18 },

  cardFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  footLink: { flexDirection: "row", alignItems: "center", gap: 2 },

  leadBody: { ...typography.small, color: colors.text, lineHeight: 19 },
  leadRows: { marginTop: spacing.sm, gap: spacing.sm },
  leadRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  leadRowTitle: { ...typography.body, fontWeight: "600" },
  leadRowBody: { ...typography.small, marginTop: 2, lineHeight: 17, flex: 1 },
  stopRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  tipDot: { marginTop: 6 },
  priceText: { ...typography.caption, color: colors.orange, fontWeight: "700" },
  leadActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  leadAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: spacing.md,
  },

  seasonHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },

  statRow: { flexDirection: "row", gap: spacing.sm },
  stat: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
    alignItems: "center",
  },
  statValue: { ...typography.body, fontWeight: "700" },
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

  docRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 6 },
  docName: { ...typography.body },
  docSub: { ...typography.caption, marginTop: 1 },
  docDays: { ...typography.caption, fontWeight: "700" },

  loyaltyRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  loyaltyText: { ...typography.body, flex: 1 },

  timelineLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.teal}33`,
    backgroundColor: `${colors.teal}0d`,
  },
  timelineText: { ...typography.body, flex: 1, fontWeight: "600" },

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

  footnote: {
    ...typography.caption,
    lineHeight: 16,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
});
