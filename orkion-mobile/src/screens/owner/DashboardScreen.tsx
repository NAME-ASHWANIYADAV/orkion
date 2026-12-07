/**
 * Home.
 *
 * The car is the screen. Everything else is stacked under it in the order an
 * owner asks for it: what the car is worth knowing about now, when it is next
 * going in, what the weather is about to do to it, and what the next twelve
 * months hold.
 *
 * Two rules that earlier audits put here still hold:
 *
 *   - the next service is read only from `home.service_due`, as a range, so
 *     Home, chat and the advisor's console cannot give different answers;
 *   - the weekly card is absent rather than blanked when driving-insights
 *     consent is off, and says whether its figures were measured or estimated.
 *
 * The car itself is drawn from the part-health data — see components/CarMap —
 * so a red dot on the diagram and a red bar in the health card are the same
 * fact rendered twice, never two separate opinions.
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
import { care, journey, owner } from "@/api";
import type {
  JourneyHome,
  OwnerProfile,
  PartHealth,
  TimelineItem,
} from "@/api";
import CarMap from "@/components/CarMap";
import RecallBanner from "@/components/RecallBanner";
import ServerBanner from "@/components/ServerBanner";
import Spinner from "@/components/Spinner";
import { fmtDate, fmtKm, fmtLabel, fmtTime, partName } from "@/lib/format";
import { t, useI18n } from "@/i18n";
import Logo from "@/components/Logo";
import { colors, fs, radius, shadow, spacing, statusColor, typography } from "@/theme";

/* ----------------------------------------------------------------- helpers */

/** The key for the time of day; the caller translates it. */
function greetingKey(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "home.morning";
  if (hour < 17) return "home.afternoon";
  return "home.evening";
}

/** "bronze" comes back lowercase; it is a name on the screen. */
function titleCase(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}

function initials(name?: string | null): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "··";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

/** "Maruti Suzuki Swift" and, under it, "ZXi · 2023 · DL 02 CD 5678". */
function carLines(v?: JourneyHome["vehicle"]) {
  if (!v) return { name: t("home.yourCar"), detail: "" };
  const name = [v.make, v.model].filter(Boolean).join(" ");
  const detail = [v.variant, v.year, v.reg_number].filter(Boolean).join(" · ");
  return { name, detail };
}

const MONTH_KEYS = [
  "fmt.jan", "fmt.feb", "fmt.mar", "fmt.apr", "fmt.may", "fmt.jun",
  "fmt.jul", "fmt.aug", "fmt.sep", "fmt.oct", "fmt.nov", "fmt.dec",
];

/** The stamp shouts in English and reads plainly in Hindi, which has no case. */
const MONTH = (i: number) => t(MONTH_KEYS[i]).toUpperCase();

/** "DEC / 10", or "JUN–JUL" where the date is a range the app estimated. */
function stamp(item: TimelineItem): { top: string; bottom: string } {
  const from = item.date_from ? new Date(item.date_from) : null;
  const to = item.date_to ? new Date(item.date_to) : null;
  if (!from || Number.isNaN(from.valueOf())) return { top: "—", bottom: "" };
  if (to && !Number.isNaN(to.valueOf()) && to.getMonth() !== from.getMonth()) {
    return { top: `${MONTH(from.getMonth())}–`, bottom: MONTH(to.getMonth()) };
  }
  return { top: MONTH(from.getMonth()), bottom: String(from.getDate()).padStart(2, "0") };
}

/* ------------------------------------------------------------------ screen */

export default function DashboardScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();
  const [home, setHome] = useState<JourneyHome | null>(null);
  const [me, setMe] = useState<OwnerProfile | null>(null);
  const [parts, setParts] = useState<PartHealth[]>([]);
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [h, profile, ph, tl] = await Promise.all([
        journey.home(),
        owner.getProfile().catch(() => null),
        journey.partHealth().catch(() => null),
        journey.timeline(12).catch(() => null),
      ]);
      setHome(h);
      if (profile) setMe(profile);
      setParts(ph?.parts ?? []);
      setItems(tl?.items ?? []);
    } catch (e: any) {
      setError(e?.message || t("home.loadFail"));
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

  /** The banner books the fix; the workshop confirms a slot afterwards. */
  const bookRecall = useCallback(
    async (vehicleRecallId: string) => {
      if (booking) return;
      setBooking(true);
      try {
        const result = await care.bookRecall(vehicleRecallId);
        Alert.alert(
          t("home.recallReady"),
          [
            result.title,
            result.book?.remedy ?? "",
            result.book?.estimated_minutes
              ? t("home.recallMins", { n: result.book.estimated_minutes })
              : "",
            t("home.recallFree"),
          ]
            .filter(Boolean)
            .join("\n\n"),
          [
            { text: "Later", style: "cancel" },
            { text: "Pick a slot", onPress: () => navigation.navigate("Service") },
          ]
        );
      } catch (e: any) {
        Alert.alert("Could not start that", e?.message ?? "Please try again.");
      } finally {
        setBooking(false);
      }
    },
    [booking, navigation]
  );

  const health = useMemo(() => {
    const total = parts.length;
    const good = parts.filter((p) => p.status === "good").length;
    const worst = [...parts].sort(
      (a, b) => (b.life_used_pct ?? 0) - (a.life_used_pct ?? 0)
    );
    return { total, good, worst: worst.slice(0, 3), allGood: total > 0 && good === total };
  }, [parts]);

  if (loading) return <Spinner />;

  if (error || !home) {
    return (
      <View style={styles.page}>
        <ServerBanner />
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={32} color={colors.textFaint} />
          <Text style={styles.errorText}>{error ?? t("home.loadFail")}</Text>
          <TouchableOpacity style={styles.retry} onPress={load}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const car = carLines(home.vehicle);
  const due = home.service_due;
  const booked = due?.booked ?? null;
  const warranty = home.warranty;
  const week = home.health_card;

  return (
    <View style={styles.page}>
      <ServerBanner />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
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
        {/* ------------------------------------------------- who you are */}
        <View style={styles.header}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(me?.full_name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.hello} numberOfLines={1}>
              {t(greetingKey())}, {(me?.full_name || "there").split(" ")[0]}
            </Text>
            <Text style={styles.tier}>
              {t("menu.member", {
                tier: home.loyalty?.tier ? titleCase(home.loyalty.tier) : "",
              }).trim()}
              {" · "}
              {t("menu.points", { n: home.loyalty?.points ?? 0 })}
            </Text>
          </View>
          <Logo size={28} tile={colors.ink} />
          <TouchableOpacity
            style={styles.bell}
            accessibilityLabel={t("home.notifications")}
            onPress={() => navigation.navigate("Cases")}
          >
            <Ionicons name="notifications-outline" size={19} color={colors.text} />
            {home.recalls?.length || home.open_complaint ? (
              <View style={styles.bellDot} />
            ) : null}
          </TouchableOpacity>
        </View>

        {/* a safety recall still comes before the car itself */}
        {home.recalls?.length ? (
          <RecallBanner recalls={home.recalls} onBook={bookRecall} />
        ) : null}

        {/* ----------------------------------------------------- the car */}
        <View style={styles.carCard}>
          <View style={styles.carTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.carName} numberOfLines={1}>
                {car.name}
              </Text>
              <Text style={styles.carDetail} numberOfLines={1}>
                {car.detail}
              </Text>
            </View>
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE 3D</Text>
            </View>
          </View>

          <CarMap
            parts={parts}
            paint={home.vehicle?.color}
            selected={picked}
            onSelect={setPicked}
          />

          <View style={styles.carBottom}>
            <View
              style={[
                styles.statusPill,
                { backgroundColor: health.allGood ? colors.greenLight : colors.amberLight },
              ]}
            >
              <Ionicons
                name={health.allGood ? "checkmark-circle" : "alert-circle"}
                size={14}
                color={health.allGood ? colors.green : colors.amber}
              />
              <Text
                style={[
                  styles.statusPillText,
                  { color: health.allGood ? colors.green : colors.amber },
                ]}
              >
                {health.total === 0
                  ? t("home.noReadings")
                  : health.allGood
                  ? t("home.allGood", { n: health.total })
                  : t("home.needLook", {
                      n: health.total - health.good,
                      total: health.total,
                    })}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.reportBtn}
              onPress={() => navigation.navigate("VehicleProfile")}
            >
              <Text style={styles.reportBtnText}>{t("home.openReport")}</Text>
              <Ionicons name="arrow-forward" size={15} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        {/* --------------------------------------------- the three numbers */}
        <View style={styles.tileRow}>
          <Stat
            icon="speedometer-outline"
            label={t("home.odometer")}
            value={fmtKm(due?.odometer_km ?? home.vehicle?.odometer_km ?? 0)}
            foot={t("home.estimatedToday")}
          />
          <Stat
            icon="shield-checkmark-outline"
            label={t("home.warranty")}
            // "-82 days" is not a figure anybody can use. Once cover has
            // ended the tile says so, and the day it ended goes underneath.
            value={
              warranty?.ended_on
                ? t("home.coverEnded")
                : warranty?.effective_days_remaining != null
                  ? `${warranty.effective_days_remaining}`
                  : "—"
            }
            unit={
              !warranty?.ended_on && warranty?.effective_days_remaining != null
                ? t("home.days")
                : undefined
            }
            foot={
              warranty?.ended_on
                ? t(
                    warranty.ended_by === "distance"
                      ? "home.endedByDistance"
                      : "home.endedByTime",
                    { date: fmtDate(warranty.ended_on) }
                  )
                : warranty?.expiry_date
                  ? t("home.ends", { date: fmtDate(warranty.expiry_date) })
                  : t("home.noCover")
            }
          />
          <Stat
            icon="trending-up-outline"
            label={t("home.dailyRun")}
            value={due?.daily_km != null ? `${Math.round(due.daily_km)}` : "—"}
            unit={t("home.kmDay")}
            foot={t("home.ownDriving")}
          />
        </View>

        {/* ------------------------------------------------- the next visit */}
        {booked ? (
          <TouchableOpacity
            style={styles.card}
            activeOpacity={0.9}
            onPress={() =>
              navigation.navigate("Appointment", { appointmentId: booked.appointment_id })
            }
          >
            <View style={styles.rowBetween}>
              <View style={styles.inline}>
                <Ionicons name="checkmark-circle" size={17} color={colors.green} />
                <Text style={styles.cardTitle}>{t("home.visitBooked")}</Text>
              </View>
              <View style={styles.softPill}>
                <Text style={styles.softPillText}>
                  {fmtLabel(booked.service_type ?? "service")}
                </Text>
              </View>
            </View>
            <Text style={styles.bigWhen}>
              {fmtDate(booked.date)} · {fmtTime(booked.time)}
            </Text>
            {booked.leave_by_time ? (
              <View style={styles.leaveBox}>
                <Ionicons name="navigate" size={16} color={colors.blue} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.leaveLabel}>{t("home.leaveBy")}</Text>
                  <Text style={styles.leaveValue}>
                    {fmtTime(booked.leave_by_time)}
                    {booked.drive_minutes != null ? ` · ${t("home.minDrive", { n: booked.drive_minutes })}` : ""}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
              </View>
            ) : null}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.card}
            activeOpacity={0.9}
            onPress={() => navigation.navigate("Service")}
          >
            <View style={styles.inline}>
              <Ionicons name="construct-outline" size={17} color={colors.blue} />
              <Text style={styles.cardTitle}>Next service</Text>
            </View>
            <Text style={styles.bigWhen}>{due?.headline ?? t("home.notDue")}</Text>
            <Text style={styles.cardBody}>
              {due?.plain?.[0] ?? t("home.willTell")}
            </Text>
            <View style={styles.cta}>
              <Text style={styles.ctaText}>Book a visit</Text>
              <Ionicons name="arrow-forward" size={15} color="#fff" />
            </View>
          </TouchableOpacity>
        )}

        {/* ----------------------------------------------- what the sky says */}
        {home.season_banner ? (
          <TouchableOpacity
            style={[styles.card, styles.seasonCard]}
            activeOpacity={0.9}
            onPress={() => navigation.navigate("Insights")}
          >
            <View style={styles.inline}>
              <Ionicons name="snow-outline" size={18} color={colors.blue} />
              <Text style={styles.cardTitle}>{home.season_banner.label}</Text>
            </View>
            <Text style={styles.cardBody}>{home.season_banner.headline}</Text>
            {home.season_banner.tips?.[0] ? (
              <Text style={styles.seasonTip}>· {home.season_banner.tips[0].title}</Text>
            ) : null}
          </TouchableOpacity>
        ) : null}

        {/* ---------------------------------------------------- this week */}
        {week ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.inline}>
                <Ionicons name="pulse-outline" size={17} color={colors.teal} />
                <Text style={styles.cardTitle}>{t("home.thisWeek")}</Text>
              </View>
              <Text style={styles.tinyMuted}>
                {week.source === "trips"
                  ? t("home.drives", { n: week.trips_counted })
                  : t("home.estimatedFrom")}
              </Text>
            </View>

            <Text style={styles.bigNumber}>
              {Math.round(week.km_this_week)}
              <Text style={styles.bigUnit}> {t("fmt.km")}</Text>
            </Text>

            {/* The mix is measured as two shares, so it is drawn as two shares
                rather than as seven invented daily bars. */}
            <View style={styles.mixBar}>
              <View
                style={{
                  flex: Math.max(week.road_mix?.highway_pct ?? 0, 1),
                  backgroundColor: colors.blue,
                }}
              />
              <View
                style={{
                  flex: Math.max(week.road_mix?.city_pct ?? 0, 1),
                  backgroundColor: colors.teal,
                }}
              />
            </View>
            <View style={styles.mixKeys}>
              <Text style={styles.tinyMuted}>
                <Text style={{ color: colors.blue }}>●</Text> {t("trips.highway")}{" "}
                {week.road_mix?.highway_pct ?? 0}%
              </Text>
              <Text style={styles.tinyMuted}>
                <Text style={{ color: colors.teal }}>●</Text> {t("trips.city")}{" "}
                {week.road_mix?.city_pct ?? 0}%
              </Text>
            </View>

            <View style={styles.miniRow}>
              <Mini label={t("home.traffic")} value={week.traffic ? fmtLabel(week.traffic) : "—"} />
              <Mini label={t("home.roughRoads")} value={`${week.rough_road_pct ?? 0}%`} />
              <Mini
                label={t("home.needsLook")}
                value={String(week.needs_attention?.length ?? 0)}
                tone={week.needs_attention?.length ? colors.red : colors.green}
              />
            </View>

            <View style={styles.noteRow}>
              <Ionicons
                name={week.needs_attention?.length ? "alert-circle" : "checkmark-circle"}
                size={15}
                color={week.needs_attention?.length ? colors.amber : colors.green}
              />
              <Text style={styles.noteText}>
                {week.needs_attention?.length ? week.headline : t("home.nothingAttention")}
              </Text>
            </View>
          </View>
        ) : home.health_card_hidden_reason ? (
          <TouchableOpacity
            style={styles.card}
            activeOpacity={0.9}
            onPress={() => navigation.navigate("Preferences")}
          >
            <View style={styles.inline}>
              <Ionicons name="eye-off-outline" size={17} color={colors.textMuted} />
              <Text style={styles.cardTitle}>Your week is switched off</Text>
            </View>
            <Text style={styles.cardBody}>{home.health_card_hidden_reason}</Text>
          </TouchableOpacity>
        ) : null}

        {/* ---------------------------------------------------- car health */}
        {parts.length ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.inline}>
                <Ionicons name="heart-outline" size={17} color={colors.teal} />
                <View>
                  <Text style={styles.cardTitle}>{t("home.carHealth")}</Text>
                  <Text style={styles.tinyMuted}>
                    {t("home.partsGood", { good: health.good, total: health.total })}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.inline}
                onPress={() => navigation.navigate("VehicleProfile")}
              >
                <Text style={styles.linkText}>{t("home.report")}</Text>
                <Ionicons name="chevron-forward" size={15} color={colors.teal} />
              </TouchableOpacity>
            </View>

            {health.worst.map((p) => {
              const tone = statusColor[p.status] ?? statusColor.good;
              const used = Math.max(0, Math.min(100, Math.round(p.life_used_pct ?? 0)));
              return (
                <TouchableOpacity
                  key={p.key}
                  style={styles.barRow}
                  activeOpacity={0.8}
                  onPress={() => setPicked(p.key)}
                >
                  <View style={styles.rowBetween}>
                    <Text style={styles.barLabel}>{partName(p)}</Text>
                    <Text style={[styles.barPct, { color: tone.fg }]}>{t("home.pctUsed", { n: used })}</Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[styles.barFill, { width: `${used}%`, backgroundColor: tone.fg }]}
                    />
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {/* ------------------------------------------------ next 12 months */}
        {items.length ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.inline}>
                <Ionicons name="calendar-outline" size={17} color={colors.purple} />
                <View>
                  <Text style={styles.cardTitle}>{t("home.next12")}</Text>
                  <Text style={styles.tinyMuted}>{t("home.samePlan")}</Text>
                </View>
              </View>
              <TouchableOpacity onPress={() => navigation.navigate("Timeline")}>
                <Ionicons name="chevron-forward" size={17} color={colors.textFaint} />
              </TouchableOpacity>
            </View>

            {items.slice(0, 4).map((item, i) => {
              const when = stamp(item);
              return (
                <TouchableOpacity
                  key={item.id ?? `${item.kind}-${i}`}
                  style={[styles.planRow, i === 0 && { borderTopWidth: 0 }]}
                  activeOpacity={0.8}
                  onPress={() => navigation.navigate("Timeline")}
                >
                  <View style={styles.stamp}>
                    <Text style={styles.stampTop}>{when.top}</Text>
                    <Text style={styles.stampBottom}>{when.bottom}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.planTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.tinyMuted} numberOfLines={1}>
                      {item.subtitle || item.reason}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.softPill,
                      item.status === "booked" && { backgroundColor: colors.greenLight },
                    ]}
                  >
                    <Text
                      style={[
                        styles.softPillText,
                        item.status === "booked" && { color: colors.green },
                      ]}
                    >
                      {item.status === "booked" ? t("home.booked") : t("home.planned")}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        <View style={{ height: spacing.xl }} />
      </ScrollView>
    </View>
  );
}

/* ------------------------------------------------------------ small parts */

function Stat({
  icon,
  label,
  value,
  unit,
  foot,
}: {
  icon: any;
  label: string;
  value: string;
  unit?: string;
  foot: string;
}) {
  return (
    <View style={styles.tile}>
      <View style={styles.inline}>
        <Ionicons name={icon} size={13} color={colors.textMuted} />
        <Text style={styles.tileLabel}>{label}</Text>
      </View>
      <Text style={styles.tileValue} numberOfLines={1}>
        {value}
        {unit ? <Text style={styles.tileUnit}> {unit}</Text> : null}
      </Text>
      <Text style={styles.tileFoot} numberOfLines={2}>
        {foot}
      </Text>
    </View>
  );
}

function Mini({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={styles.mini}>
      <Text style={styles.tinyMuted}>{label}</Text>
      <Text style={[styles.miniValue, tone ? { color: tone } : null]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------------------ styles */

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  scroll: { padding: spacing.md, gap: spacing.md },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  errorText: { ...typography.body, color: colors.textMuted, textAlign: "center" },
  retry: {
    marginTop: spacing.sm,
    backgroundColor: colors.teal,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
  },
  retryText: { color: "#fff", fontWeight: "700" },

  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: radius.full,
    backgroundColor: colors.teal,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontWeight: "800", fontSize: 14 },
  hello: { ...typography.h2 },
  tier: { ...typography.small, color: colors.orange, fontWeight: "600" },
  bell: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    ...shadow.card,
  },
  bellDot: {
    position: "absolute",
    top: 9,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.red,
    borderWidth: 1.5,
    borderColor: colors.card,
  },

  carCard: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadow.card,
  },
  carTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  carName: { ...typography.h2 },
  carDetail: { ...typography.small, marginTop: 1 },
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.greenLight,
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.green },
  liveText: { fontSize: fs(10), fontWeight: "800", color: colors.green, letterSpacing: 0.6 },
  /* On a narrow phone the pill and the button together are wider than the
     card, and the button used to run off the edge. They wrap instead. */
  carBottom: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    rowGap: spacing.sm,
    gap: spacing.sm,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: radius.full,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  statusPillText: { fontSize: fs(12), fontWeight: "700" },
  reportBtn: {
    marginLeft: "auto",
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.ink,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  reportBtnText: { color: "#fff", fontWeight: "700", fontSize: fs(13) },

  tileRow: { flexDirection: "row", gap: spacing.sm },
  tile: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.sm + 2,
    gap: 2,
    ...shadow.card,
  },
  tileLabel: { ...typography.caption, color: colors.textMuted },
  tileValue: { fontSize: fs(19), fontWeight: "800", color: colors.text },
  tileUnit: { fontSize: fs(12), fontWeight: "600", color: colors.textMuted },
  tileFoot: { ...typography.caption },

  card: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadow.card,
  },
  seasonCard: { backgroundColor: colors.blueLight, borderColor: "rgba(47,107,240,0.16)" },
  cardTitle: { ...typography.h3 },
  cardBody: { ...typography.body, color: colors.textMuted, lineHeight: 19 },
  seasonTip: { ...typography.small, color: colors.blue, fontWeight: "600" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  tinyMuted: { ...typography.caption, color: colors.textMuted },
  linkText: { ...typography.small, color: colors.teal, fontWeight: "700" },

  bigWhen: { fontSize: 21, fontWeight: "800", color: colors.text },
  softPill: {
    backgroundColor: colors.pageAlt,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  softPillText: { fontSize: 11, fontWeight: "700", color: colors.textMuted },
  leaveBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.lg,
    padding: spacing.sm + 2,
  },
  leaveLabel: { ...typography.caption, color: colors.textMuted },
  leaveValue: { ...typography.body, fontWeight: "700" },
  cta: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.teal,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  ctaText: { color: "#fff", fontWeight: "700", fontSize: 13 },

  bigNumber: { fontSize: 34, fontWeight: "800", color: colors.text },
  bigUnit: { fontSize: 15, fontWeight: "700", color: colors.textMuted },
  mixBar: { flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden" },
  mixKeys: { flexDirection: "row", gap: spacing.md },
  miniRow: { flexDirection: "row", gap: spacing.sm },
  mini: {
    flex: 1,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
  miniValue: { ...typography.body, fontWeight: "700", textTransform: "capitalize" },
  noteRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  noteText: { ...typography.small, color: colors.text, flex: 1 },

  barRow: { gap: 5, paddingTop: spacing.xs },
  barLabel: { ...typography.body, fontWeight: "600" },
  barPct: { fontSize: 12, fontWeight: "700" },
  barTrack: { height: 7, borderRadius: 4, backgroundColor: colors.pageAlt, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 4 },

  planRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  stamp: {
    width: 46,
    paddingVertical: 5,
    borderRadius: radius.md,
    backgroundColor: colors.cardAlt,
    alignItems: "center",
  },
  stampTop: { fontSize: 10, fontWeight: "800", color: colors.textMuted, letterSpacing: 0.4 },
  stampBottom: { fontSize: 15, fontWeight: "800", color: colors.text },
  planTitle: { ...typography.body, fontWeight: "700" },
});
