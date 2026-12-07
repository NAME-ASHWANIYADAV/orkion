import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  RefreshControl,
} from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { trips } from "@/api";
import type { DriveProfile, TripCard, TripSummary } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { t as tr, useI18n } from "@/i18n";
import { fmtDate, fmtKm, fmtLabel, fmtPercent, fmtRelative, fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Driving insights, behind their own opt-in.
 *
 * The audit found no opt-in screen, no trip capture, no trip cards and no map
 * trace — and figures that kept showing after the consent was switched off.
 * `trips.summary()` answers with `consent: false` and nothing else when the
 * owner has not opted in, and this screen shows no figure at all in that state.
 */

type SimulateResult = Awaited<ReturnType<typeof trips.simulate>>;

const profiles = (): Array<{ key: DriveProfile; title: string; detail: string }> => [
  { key: "highway", title: tr("trips.highway"), detail: tr("trips.highwayNote") },
  { key: "city_stop_go", title: tr("trips.cityName"), detail: tr("trips.cityNote") },
  { key: "rough_road", title: tr("trips.roughName"), detail: tr("trips.roughNote") },
  { key: "mixed", title: tr("trips.mixed"), detail: tr("trips.mixedNote") },
];

const twinRows = (): Array<{ key: string; label: string; kind: "km" | "pct" | "date" | "text" }> => [
  { key: "avg_daily_km", label: tr("trips.avgDay"), kind: "km" },
  { key: "highway_ratio", label: tr("trips.hwShare"), kind: "pct" },
  { key: "rough_road_exposure", label: tr("trips.roughExposure"), kind: "pct" },
  { key: "traffic_intensity", label: tr("trips.traffic"), kind: "text" },
  { key: "next_service_due_date", label: tr("trips.nextDue"), kind: "date" },
];

const minutesLabel = (minutes?: number | null): string => {
  if (minutes == null || Number.isNaN(minutes)) return "—";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
};

const timeOf = (iso?: string | null): string =>
  iso && iso.length >= 19 ? fmtTime(iso.slice(11, 19)) : "—";

const twinValue = (
  bag: Record<string, unknown> | undefined,
  key: string,
  kind: "km" | "pct" | "date" | "text"
): string => {
  const raw = bag?.[key];
  if (raw === null || raw === undefined) return "—";
  if (kind === "km") return typeof raw === "number" ? fmtKm(raw) : String(raw);
  if (kind === "pct") return typeof raw === "number" ? fmtPercent(raw) : String(raw);
  if (kind === "date") return fmtDate(String(raw));
  return fmtLabel(String(raw));
};

/** "lat,lng;lat,lng;…" normalised into the viewBox, keeping its shape. */
const VIEW_W = 300;
const VIEW_H = 160;

function traceOf(polyline: string | null): Array<{ x: number; y: number }> {
  if (!polyline) return [];
  const points = polyline
    .split(";")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [lat, lng] = pair.split(",");
      return { lat: Number(lat), lng: Number(lng) };
    })
    .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
  if (points.length < 2) return [];

  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const spanLat = maxLat - minLat || 0.00001;
  const spanLng = maxLng - minLng || 0.00001;

  const pad = 18;
  const scale = Math.min((VIEW_W - pad * 2) / spanLng, (VIEW_H - pad * 2) / spanLat);
  const offsetX = (VIEW_W - spanLng * scale) / 2;
  const offsetY = (VIEW_H - spanLat * scale) / 2;

  // Latitude grows northwards, so y is flipped.
  return points.map((p) => ({
    x: offsetX + (p.lng - minLng) * scale,
    y: VIEW_H - (offsetY + (p.lat - minLat) * scale),
  }));
}

function MixBars({ mix }: { mix: { highway_pct: number; city_pct: number; rough_pct: number } }) {
  const rows = [
    { label: tr("trips.highway"), value: mix.highway_pct, color: colors.teal },
    { label: tr("trips.city"), value: mix.city_pct, color: colors.blue },
    { label: tr("trips.rough"), value: mix.rough_pct, color: colors.amber },
  ];
  return (
    <View style={{ marginTop: spacing.sm }}>
      {rows.map((row) => (
        <View key={row.label} style={styles.mixRow}>
          <Text style={styles.mixLabel}>{row.label}</Text>
          <View style={styles.bar}>
            <View
              style={[
                styles.barFill,
                { width: `${Math.max(0, Math.min(100, row.value))}%`, backgroundColor: row.color },
              ]}
            />
          </View>
          <Text style={styles.mixValue}>{row.value}%</Text>
        </View>
      ))}
    </View>
  );
}

export default function TripsScreen() {
  const { t } = useI18n();

  const [summary, setSummary] = useState<TripSummary | null>(null);
  const [list, setList] = useState<TripCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const [open, setOpen] = useState<TripCard | null>(null);
  const [profile, setProfile] = useState<DriveProfile>("highway");
  const [simulating, setSimulating] = useState(false);
  const [simulated, setSimulated] = useState<SimulateResult | null>(null);

  const load = useCallback(async () => {
    try {
      const weekly = await trips.summary(7);
      setSummary(weekly);
      if (weekly.consent) {
        const rows = await trips.list(50).catch(() => null);
        setList(rows?.trips ?? []);
      } else {
        setList([]);
        setSimulated(null);
      }
    } catch (e: any) {
      Alert.alert(t("trips.loadFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const turnOn = async () => {
    setBusy(true);
    try {
      const res = await trips.setConsent(true);
      setNote(res.message);
      await load();
    } catch (e: any) {
      Alert.alert(t("trips.onFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = () => {
    Alert.alert(
      t("trips.offQ"),
      "The drives we hold are deleted and the weekly figures stop. Service timing falls back to the standard interval.",
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("trips.offBtn"),
          style: "destructive",
          onPress: async () => {
            setBusy(true);
            try {
              const res = await trips.setConsent(false);
              const purged = res.purged?.trips_deleted ?? 0;
              setNote(
                `Driving insights are off. ${purged} stored ${
                  purged === 1 ? "drive was" : "drives were"
                } deleted.`
              );
              await load();
            } catch (e: any) {
              Alert.alert(t("trips.offFail"), e?.message ?? t("common.tryAgain2"));
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  const simulate = async () => {
    setSimulating(true);
    try {
      const res = await trips.simulate(profile, 7);
      setSimulated(res);
      await load();
    } catch (e: any) {
      Alert.alert(t("trips.simFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setSimulating(false);
    }
  };

  if (loading) return <Spinner />;

  /* ------------------------------------------------------- the opt-in gate */
  if (!summary?.consent) {
    return (
      <View style={styles.flex}>
        <Header title={t("privacy.insights")} subtitle={t("trips.offUntilYes")} />
        <ScrollView contentContainerStyle={styles.container}>
          <Card variant="highlight">
            <Text style={styles.h2}>{t("privacy.insights")}</Text>
            <Text style={styles.lead}>{t("privacy.insightsBody")}</Text>

            {[
              {
                icon: "phone-portrait-outline",
                text: "Each drive is summarised on this phone: how far, how long, how much of it was crawling, and how rough the surface was.",
              },
              {
                icon: "lock-closed-outline",
                text: "The route itself never leaves the phone. Only the summary is sent, and it is never used to price or score you.",
              },
              {
                icon: "toggle-outline",
                text: "It is off by default, and switching it off again deletes every drive we hold in the same moment.",
              },
              {
                icon: "time-outline",
                text: "What it buys you: service timing that follows how you actually drive, instead of a flat interval.",
              },
            ].map((item) => (
              <View key={item.icon} style={styles.bullet}>
                <Ionicons name={item.icon as any} size={16} color={colors.teal} />
                <Text style={styles.bulletText}>{item.text}</Text>
              </View>
            ))}

            {summary?.message ? <Text style={styles.detail}>{summary.message}</Text> : null}

            <Button
              label={t("trips.turnOn")}
              onPress={turnOn}
              loading={busy}
              style={styles.action}
            />
          </Card>
          {note ? <Text style={styles.detail}>{note}</Text> : null}
        </ScrollView>
      </View>
    );
  }

  const mix = summary.road_mix ?? { highway_pct: 0, city_pct: 0, rough_pct: 0 };

  return (
    <View style={styles.flex}>
      <Header title={t("trips.title")} subtitle={t("trips.subtitle")} />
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
        {note ? (
          <View style={styles.noteBox}>
            <Ionicons name="information-circle-outline" size={15} color={colors.teal} />
            <Text style={styles.noteText}>{note}</Text>
          </View>
        ) : null}

        {/* ------------------------------------------------ weekly summary */}
        <Card>
          <Text style={styles.sectionTitle}>{t("trips.thisWeek")}</Text>
          <Text style={styles.sectionSub}>
            {fmtDate(summary.from)} to {fmtDate(summary.to)} · {summary.trip_count ?? 0}{" "}
            {summary.trip_count === 1 ? "drive" : "drives"}
          </Text>

          <View style={styles.statRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{fmtKm(summary.total_km)}</Text>
              <Text style={styles.statLabel}>in all</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{fmtKm(summary.avg_daily_km)}</Text>
              <Text style={styles.statLabel}>a day</Text>
            </View>
          </View>
          <View style={styles.statRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{minutesLabel(summary.driving_minutes)}</Text>
              <Text style={styles.statLabel}>driving</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{minutesLabel(summary.slow_traffic_min)}</Text>
              <Text style={styles.statLabel}>in slow traffic</Text>
            </View>
          </View>

          <MixBars mix={mix} />

          <View style={styles.footRow}>
            <Text style={styles.detail}>
              {summary.hard_braking_events ?? 0} hard braking{" "}
              {summary.hard_braking_events === 1 ? "event" : "events"}
            </Text>
            {summary.traffic_intensity ? (
              <Text style={styles.detail}>{fmtLabel(summary.traffic_intensity)} traffic</Text>
            ) : null}
          </View>
          {summary.message ? <Text style={styles.detail}>{summary.message}</Text> : null}
        </Card>

        {/* ----------------------------------------------------- the trips */}
        <Text style={styles.listHeading}>{t("trips.eachDrive")}</Text>
        {list.length === 0 ? (
          <Card>
            <Text style={styles.detail}>
              No drives recorded yet. Simulate a week below to see how driving moves your service
              date.
            </Text>
          </Card>
        ) : (
          list.map((trip) => (
            <TouchableOpacity
              key={trip.id}
              onPress={() => setOpen(trip)}
              accessibilityRole="button"
              accessibilityLabel={t("trips.a11yDrive", { dist: fmtKm(trip.distance_km), when: fmtRelative(trip.started_at) })}
            >
              <Card>
                <View style={styles.tripHead}>
                  <Text style={styles.tripRoute} numberOfLines={1}>
                    {trip.start_label ?? t("trips.start")} → {trip.end_label ?? t("trips.end")}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </View>
                <Text style={styles.when}>
                  {fmtRelative(trip.started_at)} · {fmtDate(trip.started_at)} ·{" "}
                  {timeOf(trip.started_at)}
                </Text>
                <View style={styles.tripStats}>
                  <Text style={styles.tripStat}>{fmtKm(trip.distance_km)}</Text>
                  <Text style={styles.tripStat}>{minutesLabel(trip.duration_min)}</Text>
                  <Text style={styles.tripStat}>
                    {minutesLabel(trip.slow_traffic_min)} crawling
                  </Text>
                </View>
                <Text style={styles.detail}>
                  {trip.road_mix.highway_pct}% highway · {trip.road_mix.city_pct}% city ·{" "}
                  {trip.road_mix.rough_pct}% rough
                </Text>
                {trip.road_mix.rough_pct > 0 || trip.hard_braking_events > 0 ? (
                  <Text style={styles.detail}>
                    Rough stretches {fmtPercent(trip.rough_score)} of the drive ·{" "}
                    {trip.hard_braking_events} hard{" "}
                    {trip.hard_braking_events === 1 ? "brake" : "brakes"}
                  </Text>
                ) : null}
              </Card>
            </TouchableOpacity>
          ))
        )}

        {/* -------------------------------------------------- simulate week */}
        <Card>
          <Text style={styles.sectionTitle}>{t("trips.simulate")}</Text>
          <Text style={styles.sectionSub}>
            Demo data, clearly marked as such. It writes a week of drives for the chosen profile so
            you can watch the service date move with them.
          </Text>
          <View style={styles.chipRow}>
            {profiles().map((item) => {
              const active = profile === item.key;
              return (
                <TouchableOpacity
                  key={item.key}
                  onPress={() => setProfile(item.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title} profile: ${item.detail}`}
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {item.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.detail}>
            {profiles().find((item) => item.key === profile)?.detail}
          </Text>
          <Button
            label={t("trips.writeDemo")}
            variant="secondary"
            onPress={simulate}
            loading={simulating}
            style={styles.action}
          />

          {simulated ? (
            <View style={styles.compare}>
              <Text style={styles.demoTag}>
                Demo data · {simulated.trips_created} drives over {simulated.days} days ·{" "}
                {fmtKm(simulated.total_km)}
              </Text>
              <View style={styles.compareHead}>
                <Text style={[styles.compareCell, styles.compareLabel]}>{t("trips.howYouDrive")}</Text>
                <Text style={[styles.compareCell, styles.compareHeadText]}>{t("trips.before")}</Text>
                <Text style={[styles.compareCell, styles.compareHeadText]}>{t("trips.after")}</Text>
              </View>
              {twinRows().map((row) => (
                <View key={row.key} style={styles.compareRow}>
                  <Text style={[styles.compareCell, styles.compareLabel]}>{row.label}</Text>
                  <Text style={styles.compareCell}>
                    {twinValue(simulated.twin_before, row.key, row.kind)}
                  </Text>
                  <Text style={[styles.compareCell, styles.compareAfter]}>
                    {twinValue(simulated.twin_after, row.key, row.kind)}
                  </Text>
                </View>
              ))}
              <Text style={styles.detail}>{simulated.note}</Text>
            </View>
          ) : null}
        </Card>

        {/* ------------------------------------------------------- turn off */}
        <Card variant="danger">
          <Text style={styles.sectionTitle}>{t("trips.turnOffTitle")}</Text>
          <Text style={styles.sectionSub}>
            The drives we hold are deleted in the same request, and the figures above stop. You can
            turn it back on whenever you like; we start again from that day.
          </Text>
          <Button
            label={t("trips.turnOffTitle")}
            variant="danger"
            onPress={turnOff}
            loading={busy}
          />
        </Card>
      </ScrollView>

      {/* ----------------------------------------------------- trip detail */}
      <Modal
        visible={Boolean(open)}
        animationType="slide"
        transparent
        onRequestClose={() => setOpen(null)}
      >
        <View style={styles.modalBack}>
          <View style={styles.sheet}>
            {open ? (
              <ScrollView contentContainerStyle={styles.sheetBody}>
                <Text style={styles.sheetTitle}>
                  {open.start_label ?? t("trips.start")} → {open.end_label ?? t("trips.end")}
                </Text>
                <Text style={styles.when}>
                  {fmtDate(open.started_at)} · {timeOf(open.started_at)} to{" "}
                  {timeOf(open.ended_at)} · {fmtRelative(open.started_at)}
                </Text>

                {traceOf(open.polyline).length > 1 ? (
                  <View style={styles.traceCard}>
                    <Svg
                      width="100%"
                      height={160}
                      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                      accessibilityLabel={t("trips.shape")}
                    >
                      <Polyline
                        points={traceOf(open.polyline)
                          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                          .join(" ")}
                        fill="none"
                        stroke={colors.teal}
                        strokeWidth={3}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      {(() => {
                        const pts = traceOf(open.polyline);
                        const first = pts[0];
                        const last = pts[pts.length - 1];
                        return (
                          <>
                            <Circle cx={first.x} cy={first.y} r={5} fill={colors.green} />
                            <Circle cx={last.x} cy={last.y} r={5} fill={colors.amber} />
                          </>
                        );
                      })()}
                    </Svg>
                    <Text style={styles.detail}>
                      The trace is drawn on the phone from this drive's own points. There is no map
                      underneath it, and the points are never shown to the dealer.
                    </Text>
                  </View>
                ) : null}

                <View style={styles.statRow}>
                  <View style={styles.stat}>
                    <Text style={styles.statValue}>{fmtKm(open.distance_km)}</Text>
                    <Text style={styles.statLabel}>distance</Text>
                  </View>
                  <View style={styles.stat}>
                    <Text style={styles.statValue}>{minutesLabel(open.duration_min)}</Text>
                    <Text style={styles.statLabel}>driving</Text>
                  </View>
                </View>
                <View style={styles.statRow}>
                  <View style={styles.stat}>
                    <Text style={styles.statValue}>{minutesLabel(open.slow_traffic_min)}</Text>
                    <Text style={styles.statLabel}>slow traffic</Text>
                  </View>
                  <View style={styles.stat}>
                    <Text style={styles.statValue}>{open.hard_braking_events}</Text>
                    <Text style={styles.statLabel}>hard braking</Text>
                  </View>
                </View>

                <MixBars mix={open.road_mix} />
                <Text style={styles.detail}>
                  Rough stretches {fmtPercent(open.rough_score)} of the drive · recorded from{" "}
                  {fmtLabel(open.source).toLowerCase()}
                </Text>

                <Button
                  label={t("common.close")}
                  variant="secondary"
                  onPress={() => setOpen(null)}
                  style={styles.action}
                />
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  h2: { ...typography.h2, marginBottom: 6 },
  lead: { ...typography.body, lineHeight: 20, marginBottom: spacing.md },
  sectionTitle: { ...typography.h3, marginBottom: 4 },
  sectionSub: { ...typography.small, lineHeight: 17, marginBottom: spacing.sm },
  detail: { ...typography.caption, lineHeight: 16, marginTop: 4 },
  listHeading: { ...typography.h3, marginTop: spacing.sm },
  when: { ...typography.caption, marginTop: 3 },

  bullet: { flexDirection: "row", gap: 8, alignItems: "flex-start", marginBottom: spacing.sm },
  bulletText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  statRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  stat: {
    flex: 1,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
    alignItems: "center",
  },
  statValue: { ...typography.body, fontWeight: "700" },
  statLabel: { ...typography.caption, marginTop: 2 },

  mixRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: 7 },
  mixLabel: { ...typography.small, color: colors.text, width: 60 },
  mixValue: { ...typography.small, color: colors.text, width: 40, textAlign: "right" },
  bar: {
    flex: 1,
    height: 7,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.full },

  footRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.sm,
  },

  tripHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  tripRoute: { ...typography.body, fontWeight: "600", flex: 1 },
  tripStats: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  tripStat: { ...typography.small, color: colors.text, fontWeight: "600" },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: spacing.sm },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  chipActive: { backgroundColor: `${colors.teal}20`, borderColor: `${colors.teal}50` },
  chipText: { ...typography.small, color: colors.text },
  chipTextActive: { color: colors.teal, fontWeight: "600" },

  compare: { marginTop: spacing.md },
  demoTag: {
    ...typography.caption,
    color: colors.amber,
    marginBottom: spacing.sm,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  compareHead: {
    flexDirection: "row",
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  compareRow: {
    flexDirection: "row",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  compareCell: { ...typography.small, color: colors.text, flex: 1, textAlign: "right" },
  compareLabel: { flex: 1.5, textAlign: "left", color: colors.textMuted },
  compareHeadText: { fontWeight: "700" },
  compareAfter: { color: colors.teal, fontWeight: "700" },

  noteBox: {
    flexDirection: "row",
    gap: 6,
    alignItems: "flex-start",
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}30`,
  },
  noteText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 17 },

  traceCard: {
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: "rgba(0,0,0,0.35)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },

  action: { marginTop: spacing.md },

  modalBack: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "88%",
    backgroundColor: colors.midnight,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
  },
  sheetBody: { padding: spacing.md, paddingBottom: spacing.xl },
  sheetTitle: { ...typography.h2 },
});
