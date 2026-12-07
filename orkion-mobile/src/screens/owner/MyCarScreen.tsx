/**
 * My Car — the car itself, and the way on to everything about it.
 *
 * The facts here are the ones an owner is asked for at a counter or on the
 * phone: registration, make, model, year, variant, colour, the chassis number,
 * when it was handed over, who looks after it, and what the odometer says.
 *
 * Two rules the audit left behind:
 *   - the next service is read from the shared service-due answer and never
 *     worked out here, so this screen cannot disagree with Home, the timeline
 *     or the staff console;
 *   - the odometer says whether it is a reading or an estimate, because only
 *     a workshop visit actually reads it.
 */
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, journey, service, vehicles } from "@/api";
import type { ServiceDue, StoreInfo, Vehicle, VehicleDetail } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import WhyChip from "@/components/WhyChip";
import { fmtDate, fmtKm, fmtLabel, fmtRange, fmtRelative, fmtTime } from "@/lib/format";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

/** Rows that are only worth a line when the server actually has the value. */
function detailRows(vehicle: VehicleDetail): Array<{ label: string; value: string }> {
  const model = vehicle.vehicle_model;
  const rows: Array<{ label: string; value: string | null }> = [
    { label: "Registration", value: vehicle.reg_number },
    { label: "Make", value: model?.make ?? null },
    { label: "Model", value: model?.model ?? null },
    { label: "Year", value: model?.year ? String(model.year) : null },
    { label: "Variant", value: model?.variant ?? null },
    { label: "Fuel", value: model?.fuel_type ? fmtLabel(model.fuel_type) : null },
    { label: "Gearbox", value: model?.transmission ? fmtLabel(model.transmission) : null },
    { label: "Colour", value: vehicle.color ? fmtLabel(vehicle.color) : null },
    { label: "Chassis number", value: vehicle.vin },
    {
      label: "Handed over to you",
      value: vehicle.delivery_date ? fmtDate(vehicle.delivery_date) : null,
    },
  ];
  return rows
    .filter((row): row is { label: string; value: string } => Boolean(row.value))
    .map((row) => ({ label: row.label, value: row.value }));
}

export default function MyCarScreen() {
  const { t } = useI18n();
  const route = useRoute();
  const navigation = useNavigation<any>();
  const routeVehicleId = (route.params as { vehicleId?: string } | undefined)?.vehicleId;

  const [list, setList] = useState<Vehicle[]>([]);
  const [chosen, setChosen] = useState<string | null>(routeVehicleId ?? null);
  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [due, setDue] = useState<ServiceDue | null>(null);
  const [store, setStore] = useState<StoreInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [nothingYet, setNothingYet] = useState(false);

  const load = useCallback(
    async (vehicleId?: string | null) => {
      setFailure(null);
      try {
        const all = await vehicles.list();
        setList(all);

        // The journey endpoints always answer for the newest car on the
        // account, which is the first row here: `vehicles.list()` is ordered
        // by handover date, newest first.
        const wanted = vehicleId ?? routeVehicleId ?? all[0]?.id ?? null;
        if (!wanted) {
          setNothingYet(true);
          setVehicle(null);
          setDue(null);
          setStore(null);
          return;
        }
        setNothingYet(false);
        setChosen(wanted);

        const detail = await vehicles.detail(wanted);
        setVehicle(detail);

        // The shared answer to "when is my next service?". Only the newest car
        // has one, so do not pretend otherwise for the others.
        if (all[0]?.id === wanted) {
          setDue(await journey.serviceDue().catch(() => null));
        } else {
          setDue(null);
        }

        // The store that looks after this car, named by the booking endpoint.
        setStore(
          await service
            .slots(wanted, undefined, 1)
            .then((r) => r.store)
            .catch(() => null)
        );
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          setNothingYet(true);
          setVehicle(null);
        } else {
          setFailure(
            e instanceof Error && e.message ? e.message : "We could not load your car just now."
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [routeVehicleId]
  );

  // A booking or a workshop visit changes what this screen says, so read it
  // again every time the owner comes back to it.
  useFocusEffect(
    useCallback(() => {
      load(chosen);
      // `chosen` is deliberately left out: switching cars calls `load` itself,
      // and including it would reload the screen twice on every pick.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load])
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    load(chosen);
  }, [chosen, load]);

  const goTab = (screen: string) => navigation.navigate("OwnerTabs", { screen });

  const header = (
    <Header
      title={
        vehicle?.vehicle_model
          ? `${vehicle.vehicle_model.make} ${vehicle.vehicle_model.model}`
          : "My car"
      }
      subtitle={vehicle?.reg_number ?? vehicle?.vin ?? undefined}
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
            Fetching your car's papers. The demo server sleeps when nobody is using it,
            so the first load can take about a minute.
          </Text>
        </View>
      </View>
    );
  }

  /* ── the onward cards ─────────────────────────────────────────────────── */

  const nextServiceCard = () => {
    if (!due) {
      if (vehicle && list[0] && list[0].id !== vehicle.id) {
        return (
          <Card>
            <Text style={styles.cardTitle}>{t("car.nextService")}</Text>
            <Text style={styles.bodyText}>
              We work out the service plan for your newest car. Pick it above to see when
              its next visit is due.
            </Text>
          </Card>
        );
      }
      return null;
    }

    const booked = due.booked;
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() =>
          booked?.appointment_id
            ? navigation.navigate("Appointment", { appointmentId: booked.appointment_id })
            : goTab("Service")
        }
        accessibilityRole="button"
        accessibilityLabel={
          booked
            ? `Service booked for ${fmtDate(booked.date)}. Opens your appointment.`
            : `Next service due ${fmtRange(due.due_from, due.due_to)}. Opens service booking.`
        }
      >
        <Card variant={due.overdue ? "danger" : "highlight"}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>{t("car.nextService")}</Text>
            <View
              style={[
                styles.pill,
                { borderColor: booked ? `${colors.teal}66` : colors.cardBorder },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: booked ? colors.teal : colors.textMuted },
                ]}
              >
                {booked ? "Booked" : due.overdue ? "Overdue" : "Estimated"}
              </Text>
            </View>
          </View>

          {booked ? (
            <>
              <Text style={styles.bigLine}>
                {fmtDate(booked.date)}
                {booked.time ? ` at ${fmtTime(booked.time)}` : ""}
              </Text>
              <Text style={styles.bodyText}>
                {fmtLabel(booked.service_type)}
                {booked.status === "pending" ? " · waiting to be confirmed" : ""}
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.bigLine}>{fmtRange(due.due_from, due.due_to)}</Text>
              <Text style={styles.bodyText}>
                or at {fmtKm(due.due_km)}, whichever comes first
              </Text>
              <Text style={styles.bodyText}>
                {due.limit === "distance"
                  ? "Distance comes first at the rate you drive."
                  : "Time comes first — a year since your last service."}
              </Text>
            </>
          )}

          <View style={styles.cardFoot}>
            <WhyChip ruleIds={due.rule_ids} plain={due.plain} />
            <View style={styles.footLink}>
              <Text style={styles.link}>{booked ? "See the visit" : "Book a slot"}</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.teal} />
            </View>
          </View>
        </Card>
      </TouchableOpacity>
    );
  };

  const onwardCards: Array<{
    key: string;
    icon: string;
    title: string;
    body: string;
    onPress: () => void;
  }> = [];

  if (vehicle) {
    onwardCards.push({
      key: "health",
      icon: "pulse-outline",
      title: "How every part is holding up",
      body: "Tyres, brakes, battery and the rest — what was measured, and what to look at next.",
      onPress: () => navigation.navigate("VehicleProfile"),
    });
    onwardCards.push({
      key: "warranty",
      icon: "shield-checkmark-outline",
      title: "Warranty",
      body: vehicle.warranty_expiry_date
        ? `Cover runs to ${fmtDate(vehicle.warranty_expiry_date)}${
            vehicle.warranty_distance_km ? ` or ${fmtKm(vehicle.warranty_distance_km)}` : ""
          }, whichever comes first.`
        : "What is covered, what is not, and what you can add.",
      onPress: () => navigation.navigate("Warranty"),
    });
    onwardCards.push({
      key: "documents",
      icon: "document-text-outline",
      title: "Papers",
      body: "Insurance, registration, pollution certificate and the rest, with their expiry dates.",
      onPress: () => navigation.navigate("Documents", { vehicleId: vehicle.id }),
    });
    onwardCards.push({
      key: "timeline",
      icon: "calendar-outline",
      title: "Everything that has happened",
      body:
        vehicle.repair_orders.length > 0
          ? `${vehicle.repair_orders.length} workshop ${
              vehicle.repair_orders.length === 1 ? "visit" : "visits"
            } on record, and what is coming up.`
          : "Nothing on record yet. What is coming up is here too.",
      onPress: () => navigation.navigate("Timeline"),
    });
  }

  return (
    <View style={styles.flex}>
      {header}
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
        }
      >
        <ServerBanner />

        {failure ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>{t("car.loadFail")}</Text>
            <Text style={styles.bodyText}>{failure}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={refresh}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Try loading your car again"
            >
              <Ionicons name="refresh" size={15} color={colors.teal} />
              <Text style={styles.retryText}>{t("cases.tryAgain")}</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {nothingYet ? (
          <Card>
            <Text style={styles.cardTitle}>{t("car.none")}</Text>
            <Text style={styles.bodyText}>
              When your dealer hands a car over, it appears here with its papers, its
              warranty and its service plan. Nothing is missing on your side.
            </Text>
          </Card>
        ) : null}

        {/* More than one car: pick one. */}
        {list.length > 1 ? (
          <View style={styles.pickerRow}>
            {list.map((v) => {
              const active = v.id === chosen;
              return (
                <TouchableOpacity
                  key={v.id}
                  onPress={() => {
                    if (v.id === chosen) return;
                    setChosen(v.id);
                    // Keep the picker on screen while the other car loads: a
                    // full-screen spinner here loses the owner their place.
                    setRefreshing(true);
                    load(v.id);
                  }}
                  activeOpacity={0.8}
                  style={[styles.pickerTab, active && styles.pickerTabActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${v.vehicle_model?.make ?? ""} ${
                    v.vehicle_model?.model ?? ""
                  }${v.reg_number ? `, ${v.reg_number}` : ""}`}
                >
                  <Text style={[styles.pickerText, active && styles.pickerTextActive]}>
                    {v.vehicle_model?.make} {v.vehicle_model?.model}
                  </Text>
                  {v.reg_number ? (
                    <Text style={styles.pickerSub}>{v.reg_number}</Text>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {vehicle ? (
          <>
            {/* The odometer, and whether it is a reading or an estimate. */}
            <Card>
              <Text style={styles.cardTitle}>{t("car.odometer")}</Text>
              {due ? (
                <>
                  <Text style={styles.bigLine}>{fmtKm(due.odometer_km)}</Text>
                  <Text style={styles.bodyText}>
                    An estimate for today, worked out from how far you usually drive. Only
                    a workshop visit reads the real number.
                  </Text>
                  {due.last_service_date ? (
                    <Text style={styles.bodyText}>
                      Last read at {fmtKm(due.last_service_km)} on{" "}
                      {fmtDate(due.last_service_date)} ·{" "}
                      {fmtRelative(due.last_service_date)}
                    </Text>
                  ) : (
                    <Text style={styles.bodyText}>
                      It has not been read at a workshop since the handover.
                    </Text>
                  )}
                </>
              ) : (
                <>
                  <Text style={styles.bigLine}>{fmtKm(vehicle.odometer_at_delivery)}</Text>
                  <Text style={styles.bodyText}>
                    Read at the handover
                    {vehicle.delivery_date ? ` on ${fmtDate(vehicle.delivery_date)}` : ""}.
                    We have no later reading for this car.
                  </Text>
                </>
              )}
            </Card>

            {nextServiceCard()}

            {/* Who looks after it. */}
            {store ? (
              <Card>
                <Text style={styles.cardTitle}>{t("car.lookedAfter")}</Text>
                <Text style={styles.bigLineSmall}>{store.name}</Text>
                {store.address || store.city ? (
                  <Text style={styles.bodyText}>
                    {[store.address, store.city].filter(Boolean).join(", ")}
                  </Text>
                ) : null}
                {store.drive_minutes != null ? (
                  <Text style={styles.bodyText}>
                    About {store.drive_minutes} minutes' drive from you.
                  </Text>
                ) : null}
              </Card>
            ) : null}

            {/* The car's own facts. */}
            <Card>
              <Text style={styles.cardTitle}>{t("car.theCar")}</Text>
              {detailRows(vehicle).map((row) => (
                <View key={row.label} style={styles.infoRow}>
                  <Text style={styles.infoKey}>{row.label}</Text>
                  <Text style={styles.infoVal}>{row.value}</Text>
                </View>
              ))}
            </Card>

            {onwardCards.map((card) => (
              <TouchableOpacity
                key={card.key}
                activeOpacity={0.85}
                onPress={card.onPress}
                accessibilityRole="button"
                accessibilityLabel={`${card.title}. ${card.body}`}
              >
                <Card>
                  <View style={styles.onwardRow}>
                    <Ionicons
                      name={card.icon as any}
                      size={20}
                      color={colors.teal}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.onwardTitle}>{card.title}</Text>
                      <Text style={styles.bodyText}>{card.body}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                  </View>
                </Card>
              </TouchableOpacity>
            ))}
          </>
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

  cardHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardTitle: { ...typography.h3, marginBottom: spacing.xs },
  bodyText: { ...typography.small, color: colors.text, marginTop: 4, lineHeight: 18 },
  bigLine: { fontSize: 20, fontWeight: "700", color: colors.text },
  bigLineSmall: { fontSize: 16, fontWeight: "700", color: colors.text },

  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.full, borderWidth: 1 },
  pillText: { fontSize: 11, fontWeight: "700" },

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
  link: { color: colors.teal, fontSize: 13, fontWeight: "600" },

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
  retryText: { color: colors.teal, fontWeight: "600", fontSize: 14 },

  pickerRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pickerTab: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  pickerTabActive: { borderColor: `${colors.teal}66`, backgroundColor: `${colors.teal}14` },
  pickerText: { ...typography.small, color: colors.textMuted, fontWeight: "600" },
  pickerTextActive: { color: colors.teal },
  pickerSub: { ...typography.caption, marginTop: 1 },

  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  infoKey: { ...typography.small },
  infoVal: { ...typography.small, color: colors.text, fontWeight: "600", flexShrink: 1, textAlign: "right" },

  onwardRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  onwardTitle: { ...typography.body, fontWeight: "600" },
});
