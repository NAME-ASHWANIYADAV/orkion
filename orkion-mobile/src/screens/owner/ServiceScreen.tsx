import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  RefreshControl,
  Linking,
  Alert,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, loyalty, service, vehicles } from "@/api";
import type { AppointmentSummary, Slot, StoreInfo, Vehicle } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import ServerBanner from "@/components/ServerBanner";
import SlotPicker from "@/components/SlotPicker";
import { t as tr, useI18n } from "@/i18n";
import { fmtDate, fmtDayMonth, fmtLabel, fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Booking a service.
 *
 * What the audit found here: no time slot, no store, no way to move or cancel,
 * a second booking for the same day going through, and a confirmation that
 * listed only vehicle, service and date. The store, the real workshop board,
 * the tier benefits and the duplicate guard all come from the server now, and
 * a booking ends on the appointment screen rather than in a toast.
 */

/** Built per render, so the words follow the chosen language. */
const serviceTypes = (): Array<{ key: string; label: string; icon: string; hint: string }> => [
  {
    key: "routine",
    label: tr("srv.routineName"),
    icon: "construct-outline",
    hint: tr("srv.routineNote"),
  },
  {
    key: "repair",
    label: tr("srv.repairName"),
    icon: "build-outline",
    hint: tr("srv.repairNote"),
  },
  {
    key: "inspection",
    label: tr("srv.inspectName"),
    icon: "search-outline",
    hint: tr("srv.inspectNote"),
  },
  {
    key: "recall",
    label: tr("srv.recallName"),
    icon: "shield-checkmark-outline",
    hint: tr("srv.recallNote"),
  },
];

const LIVE_STATUSES = ["pending", "confirmed"];

function vehicleLabel(v: Vehicle): string {
  const m = v.vehicle_model;
  if (!m) return v.reg_number ?? v.vin;
  return [m.make, m.model, m.variant].filter(Boolean).join(" ");
}

export default function ServiceScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();

  const [vehicleList, setVehicleList] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [store, setStore] = useState<StoreInfo | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [serviceType, setServiceType] = useState("routine");
  const [notes, setNotes] = useState("");
  const [tier, setTier] = useState<string | null>(null);
  const [tierBenefits, setTierBenefits] = useState<string[]>([]);
  const [appointments, setAppointments] = useState<AppointmentSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The 409 case: a visit is already booked within a week of the chosen day. */
  const [clash, setClash] = useState<{ detail: string; appointmentId: string | null } | null>(null);

  const selectedVehicle = vehicleList.find((v) => v.id === vehicleId) ?? null;
  const selectedSlot = slots.find((s) => s.slot_id === slotId) ?? null;

  /* ----------------------------------------------------------------- load */

  useEffect(() => {
    (async () => {
      try {
        const vs = await vehicles.list();
        setVehicleList(vs);
        setVehicleId(vs.length > 0 ? vs[0].id : null);
      } catch (e: any) {
        setNotice(e?.message ?? tr("srv.carsFail"));
      } finally {
        setLoading(false);
      }
      try {
        const ben = await loyalty.benefits();
        setTier(ben.tier);
        setTierBenefits(ben.benefits ?? []);
      } catch {
        // Booking must not depend on rewards loading.
      }
    })();
  }, []);

  const loadSlots = useCallback(async (id: string) => {
    setSlotsLoading(true);
    try {
      const data = await service.slots(id);
      setStore(data.store);
      setSlots(data.slots);
      setSlotId((current) =>
        current && data.slots.some((s) => s.slot_id === current) ? current : null
      );
      setNotice(null);
    } catch (e: any) {
      setNotice(e?.message ?? tr("srv.timesFail"));
    } finally {
      setSlotsLoading(false);
    }
  }, []);

  const loadAppointments = useCallback(async () => {
    try {
      setAppointments(await service.myAppointments());
    } catch {
      // The booking form still works without the list below it.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAppointments();
      if (vehicleId) loadSlots(vehicleId);
    }, [loadAppointments, loadSlots, vehicleId])
  );

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([loadAppointments(), vehicleId ? loadSlots(vehicleId) : Promise.resolve()]);
    setRefreshing(false);
  };

  const openMaps = (url?: string | null) => {
    if (!url) return;
    Linking.openURL(url).catch(() =>
      Alert.alert(t("common.mapsFail"), t("common.noMaps"))
    );
  };

  /* -------------------------------------------------------------- booking */

  /** 409 means a live visit already exists. Find it so we can open it. */
  const findLiveAppointment = async (preferredDate: string | null): Promise<string | null> => {
    try {
      const list = await service.myAppointments();
      const live = list.filter((a) => LIVE_STATUSES.includes(a.status));
      if (live.length === 0) return null;
      if (!preferredDate) return live[0].id;
      const target = new Date(`${preferredDate}T00:00:00`).getTime();
      const away = (a: AppointmentSummary) =>
        a.appointment_date
          ? Math.abs(new Date(`${a.appointment_date}T00:00:00`).getTime() - target)
          : Number.MAX_SAFE_INTEGER;
      return [...live].sort((a, b) => away(a) - away(b))[0].id;
    } catch {
      return null;
    }
  };

  const handleClash = async (message: string, preferredDate: string | null) => {
    // The server sends a detail object; the client flattens it, so the id can
    // be in the message or not there at all. Either way we go and find it.
    let detail = t("service.duplicate");
    let appointmentId: string | null = null;
    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.message === "string") detail = parsed.message;
        if (typeof parsed.appointment_id === "string") appointmentId = parsed.appointment_id;
      }
    } catch {
      if (message && !/^HTTP \d+$/.test(message)) detail = message;
    }
    if (!appointmentId) appointmentId = await findLiveAppointment(preferredDate);
    setClash({ detail, appointmentId });
  };

  const book = async () => {
    if (!selectedVehicle || !selectedSlot?.date) return;
    setSubmitting(true);
    setClash(null);
    try {
      const appointment = await service.book({
        vehicle_id: selectedVehicle.id,
        service_type: serviceType,
        preferred_date: selectedSlot.date,
        slot_id: selectedSlot.slot_id,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setNotes("");
      setSlotId(null);
      await loadAppointments();
      navigation.navigate("Appointment", {
        appointmentId: appointment.id,
        remindersCancelled: appointment.reminders_cancelled,
      });
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409) {
        await handleClash(e.message ?? "", selectedSlot.date);
      } else {
        Alert.alert(tr("srv.bookFail"), e?.message ?? t("common.tryAgainSoon"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* --------------------------------------------------------------- render */

  if (loading) return <Spinner />;

  const typeMeta = serviceTypes().find((s) => s.key === serviceType);

  return (
    <View style={styles.flex}>
      <Header title={t("service.book")} showBack={false} />
      <ServerBanner />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
        }
      >
        {notice ? (
          <Card variant="danger" style={styles.block}>
            <Text style={styles.body}>{notice}</Text>
          </Card>
        ) : null}

        {vehicleList.length === 0 ? (
          <Card style={styles.block}>
            <Text style={styles.body}>
              There is no car on your account yet, so there is nothing to book. Ask us in chat and
              we will add it.
            </Text>
          </Card>
        ) : null}

        {/* The store this booking is at, with directions. */}
        {store ? (
          <Card style={styles.block}>
            <Text style={styles.label}>{t("service.centre")}</Text>
            <Text style={styles.storeName}>{store.name}</Text>
            {store.address ? <Text style={styles.body}>{store.address}</Text> : null}
            {store.city ? <Text style={styles.muted}>{store.city}</Text> : null}
            <Text style={styles.muted}>
              {store.drive_minutes != null
                ? tr("srv.driveMins", { n: store.drive_minutes })
                : tr("srv.distUnknown")}
            </Text>
            <Button
              label={t("service.openMaps")}
              variant="secondary"
              onPress={() => openMaps(store.maps_url)}
              style={styles.mapsBtn}
            />
          </Card>
        ) : null}

        {/* Which car, when there is more than one. */}
        {vehicleList.length > 1 ? (
          <View style={styles.block}>
            <Text style={styles.sectionTitle}>{t("service.whichCar")}</Text>
            {vehicleList.map((v) => {
              const active = v.id === vehicleId;
              return (
                <TouchableOpacity
                  key={v.id}
                  onPress={() => {
                    setVehicleId(v.id);
                    setSlotId(null);
                    setClash(null);
                  }}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={tr("srv.bookFor", { car: vehicleLabel(v) })}
                >
                  <Card style={[styles.option, active && styles.optionActive]}>
                    <Text style={styles.optionTitle}>{vehicleLabel(v)}</Text>
                    <Text style={styles.muted}>{v.reg_number ?? v.vin}</Text>
                  </Card>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {/* What kind of visit. */}
        <View style={styles.block}>
          <Text style={styles.sectionTitle}>{t("service.whatNeed")}</Text>
          {serviceTypes().map((s) => {
            const active = s.key === serviceType;
            return (
              <TouchableOpacity
                key={s.key}
                onPress={() => {
                  setServiceType(s.key);
                  setClash(null);
                }}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${s.label}. ${s.hint}`}
              >
                <Card style={[styles.option, active && styles.optionActive]}>
                  <View style={styles.row}>
                    <Ionicons
                      name={s.icon as any}
                      size={20}
                      color={active ? colors.teal : colors.textMuted}
                    />
                    <View style={styles.flex1}>
                      <Text style={styles.optionTitle}>{s.label}</Text>
                      <Text style={styles.muted}>{s.hint}</Text>
                    </View>
                    {active ? (
                      <Ionicons name="checkmark-circle" size={18} color={colors.teal} />
                    ) : null}
                  </View>
                </Card>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* The real date and time. */}
        <View style={styles.block}>
          <Text style={styles.sectionTitle}>{t("service.slots")}</Text>
          <SlotPicker
            slots={slots}
            value={slotId}
            loading={slotsLoading}
            onChange={(id) => {
              setSlotId(id);
              setClash(null);
            }}
          />
        </View>

        <View style={styles.block}>
          <Text style={styles.sectionTitle}>{t("service.anything")}</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder={t("service.notePlaceholder")}
            placeholderTextColor={colors.textFaint}
            multiline
            style={styles.input}
            accessibilityLabel={tr("srv.notesHeading")}
          />
        </View>

        {/* The confirmation, with what the tier earns on this visit. */}
        {selectedVehicle && selectedSlot ? (
          <Card variant="highlight" style={styles.block}>
            <Text style={styles.sectionTitle}>{t("service.beforeConfirm")}</Text>
            {[
              [tr("srv.car"), vehicleLabel(selectedVehicle)],
              [tr("srv.service"), typeMeta?.label ?? fmtLabel(serviceType)],
              [tr("srv.date"), fmtDate(selectedSlot.date)],
              [tr("srv.time"), fmtTime(selectedSlot.time)],
              [tr("srv.where"), store?.name ?? tr("service.centre")],
            ].map(([k, v]) => (
              <View key={k} style={styles.summaryRow}>
                <Text style={styles.label}>{k}</Text>
                <Text style={styles.summaryValue}>{v}</Text>
              </View>
            ))}

            <Text style={[styles.sectionTitle, styles.benefitsTitle]}>
              {t("service.benefits")}
              {tier ? ` (${fmtLabel(tier)})` : ""}
            </Text>
            {tierBenefits.length > 0 ? (
              tierBenefits.map((b) => (
                <View key={b} style={styles.row}>
                  <Ionicons name="checkmark" size={15} color={colors.teal} />
                  <Text style={[styles.body, styles.flex1]}>{b}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.muted}>
                Your tier adds nothing to this visit. Rewards shows how the next tier works.
              </Text>
            )}
          </Card>
        ) : null}

        {/* The duplicate guard, in plain words, with a way to the real one. */}
        {clash ? (
          <Card variant="danger" style={styles.block}>
            <View style={styles.row}>
              <Ionicons name="alert-circle-outline" size={20} color={colors.red} />
              <Text style={[styles.body, styles.flex1]}>{clash.detail}</Text>
            </View>
            <Text style={styles.muted}>
              A second visit within a week of one you already have is the same visit, so we have
              not booked another.
            </Text>
            {clash.appointmentId ? (
              <Button
                label={t("service.openBooking")}
                onPress={() =>
                  navigation.navigate("Appointment", { appointmentId: clash.appointmentId })
                }
                style={styles.mapsBtn}
              />
            ) : (
              <Text style={styles.muted}>
                We could not find it to open. Pull down to refresh and it will be in the list
                below.
              </Text>
            )}
          </Card>
        ) : null}

        <Button
          label={t("service.confirm")}
          onPress={book}
          loading={submitting}
          disabled={!selectedVehicle || !selectedSlot}
          style={styles.block}
        />
        {!selectedSlot ? (
          <Text style={styles.muted}>{t("service.pickDay")}</Text>
        ) : null}

        {/* Your bookings. Tapping one opens it instead of starting over. */}
        <Text style={[styles.sectionTitle, styles.listTitle]}>{t("service.yourBookings")}</Text>
        {appointments.length === 0 ? (
          <Card>
            <Text style={styles.muted}>
              You have no bookings yet. The one you make will show here.
            </Text>
          </Card>
        ) : (
          appointments.map((a) => (
            <TouchableOpacity
              key={a.id}
              onPress={() => navigation.navigate("Appointment", { appointmentId: a.id })}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={tr("srv.a11yOpenBooking", { date: fmtDate(a.appointment_date) })}
            >
              <Card style={styles.option}>
                <View style={styles.row}>
                  <View style={styles.flex1}>
                    <Text style={styles.optionTitle}>
                      {t("srv.onDate", { service: fmtLabel(a.service_type ?? "routine_service"), date: fmtDayMonth(a.appointment_date) })}
                    </Text>
                    <Text style={styles.muted}>
                      {fmtDate(a.appointment_date)}
                      {a.slot_time ? ` at ${fmtTime(a.slot_time)}` : ""}
                    </Text>
                    {a.leave_by_time ? (
                      <Text style={styles.muted}>
                        {t("service.leaveBy", { time: fmtTime(a.leave_by_time) })}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.pill}>
                    <Text style={styles.pillText}>{fmtLabel(a.status)}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                </View>
              </Card>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  flex1: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: 48, gap: spacing.sm },
  block: { marginTop: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sectionTitle: { ...typography.h3, marginBottom: spacing.sm },
  listTitle: { marginTop: spacing.lg },
  benefitsTitle: { marginTop: spacing.md },
  label: { ...typography.small },
  body: { ...typography.body, lineHeight: 20 },
  muted: { ...typography.small, lineHeight: 18 },
  storeName: { ...typography.h3, marginBottom: 2 },
  mapsBtn: { marginTop: spacing.md },
  option: { marginBottom: spacing.sm },
  optionActive: { borderColor: colors.teal, backgroundColor: `${colors.teal}10` },
  optionTitle: { ...typography.body, fontWeight: "600" },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  summaryValue: { ...typography.body, fontWeight: "600", flex: 1, textAlign: "right" },
  input: {
    ...typography.body,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.sm,
    minHeight: 76,
    textAlignVertical: "top",
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}20`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillText: { ...typography.caption, color: colors.teal, fontWeight: "600" },
});
