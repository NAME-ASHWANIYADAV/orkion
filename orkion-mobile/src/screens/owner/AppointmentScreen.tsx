import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Linking,
  Alert,
} from "react-native";
import { useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { service } from "@/api";
import type { AppointmentDetail, ReminderPreview, Slot } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import ServerBanner from "@/components/ServerBanner";
import SlotPicker from "@/components/SlotPicker";
import { useI18n } from "@/i18n";
import { fmtDate, fmtLabel, fmtRupees, fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * One booked visit.
 *
 * The audit found there was no screen like this at all: "See booking" opened a
 * fresh wizard, the day-before note had no leave-by time and nowhere to tap
 * for directions, and an accessory accepted from an offer never showed up on
 * the visit. Everything on this screen comes from the server so the app and
 * the note the owner gets say the same thing.
 */

const STATUS_COLOR: Record<string, string> = {
  pending: colors.amber,
  confirmed: colors.teal,
  completed: colors.green,
  cancelled: colors.red,
  no_show: colors.textMuted,
};

export default function AppointmentScreen() {
  const route = useRoute<any>();
  const { t } = useI18n();
  const appointmentId: string | undefined = route.params?.appointmentId;
  const remindersCancelled: number | undefined = route.params?.remindersCancelled;

  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [reminder, setReminder] = useState<ReminderPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [moving, setMoving] = useState(false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [newSlotId, setNewSlotId] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!appointmentId) {
      setError("We were not told which booking to open.");
      setLoading(false);
      return;
    }
    try {
      const detail = await service.appointment(appointmentId);
      setAppointment(detail);
      setError(null);
      try {
        setReminder(await service.reminderPreview(detail.vehicle.id));
      } catch {
        // The visit still reads fine without the preview of the note.
        setReminder(null);
      }
    } catch (e: any) {
      setError(e?.message ?? "We could not open this booking.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [appointmentId]);

  useEffect(() => {
    load();
  }, [load]);

  const openMaps = (url?: string | null) => {
    if (!url) return;
    Linking.openURL(url).catch(() =>
      Alert.alert("Could not open Maps", "No maps app answered on this phone.")
    );
  };

  /* ----------------------------------------------------------------- move */

  const startMove = async () => {
    if (!appointment) return;
    setMoving(true);
    setNewSlotId(null);
    setSlotsLoading(true);
    try {
      const data = await service.slots(appointment.vehicle.id);
      setSlots(data.slots);
    } catch (e: any) {
      Alert.alert("We could not load free times", e?.message ?? "Please try again in a moment.");
      setMoving(false);
    } finally {
      setSlotsLoading(false);
    }
  };

  const confirmMove = async () => {
    if (!appointment || !newSlotId) return;
    setWorking(true);
    try {
      const updated = await service.move(appointment.id, newSlotId);
      setAppointment(updated);
      setMoving(false);
      setNewSlotId(null);
      setNote(
        `Moved to ${fmtDate(updated.appointment_date ?? updated.slot?.date)}` +
          `${updated.slot_time ? ` at ${fmtTime(updated.slot_time)}` : ""}.`
      );
      try {
        setReminder(await service.reminderPreview(updated.vehicle.id));
      } catch {
        setReminder(null);
      }
    } catch (e: any) {
      Alert.alert("We could not move it", e?.message ?? "Call the store and we will sort it out.");
    } finally {
      setWorking(false);
    }
  };

  /* --------------------------------------------------------------- cancel */

  const cancel = () => {
    if (!appointment) return;
    Alert.alert(
      t("service.cancel"),
      `This cancels your visit on ${fmtDate(
        appointment.appointment_date ?? appointment.slot?.date
      )}. The time goes back to the workshop board.`,
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Cancel the visit",
          style: "destructive",
          onPress: async () => {
            setWorking(true);
            try {
              const updated = await service.cancel(appointment.id);
              setAppointment(updated);
              setNote("This visit is cancelled. You can book another whenever you are ready.");
            } catch (e: any) {
              Alert.alert(
                "We could not cancel it",
                e?.message ?? "Call the store and we will sort it out."
              );
            } finally {
              setWorking(false);
            }
          },
        },
      ]
    );
  };

  /* --------------------------------------------------------------- render */

  if (loading) return <Spinner />;

  if (error || !appointment) {
    return (
      <View style={styles.flex}>
        <Header title={t("appt.title")} />
        <ServerBanner />
        <View style={styles.content}>
          <Card variant="danger">
            <Text style={styles.body}>{error ?? "We could not open this booking."}</Text>
          </Card>
          <Button label={t("appt.tryAgain")} variant="secondary" onPress={load} style={styles.block} />
        </View>
      </View>
    );
  }

  const date = appointment.appointment_date ?? appointment.slot?.date ?? null;
  const time = appointment.slot_time ?? appointment.slot?.time ?? null;
  const driveMinutes = appointment.drive_minutes ?? appointment.store.drive_minutes;
  const statusColor = STATUS_COLOR[appointment.status] ?? colors.textMuted;

  return (
    <View style={styles.flex}>
      <Header title={t("appt.title")} subtitle={appointment.store.name} />
      <ServerBanner />
      <ScrollView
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
        {/* What this visit is. */}
        <Card variant="highlight">
          <View style={styles.row}>
            <View style={[styles.pill, { borderColor: statusColor, backgroundColor: `${statusColor}20` }]}>
              <Text style={[styles.pillText, { color: statusColor }]}>
                {fmtLabel(appointment.status)}
              </Text>
            </View>
            <Text style={styles.muted}>{fmtLabel(appointment.service_type)}</Text>
          </View>
          <Text style={styles.heading}>{fmtDate(date)}</Text>
          <Text style={styles.body}>
            {time ? fmtTime(time) : "The workshop will confirm your time"}
          </Text>
          <Text style={styles.muted}>
            {appointment.vehicle.label}
            {appointment.vehicle.reg_number ? ` · ${appointment.vehicle.reg_number}` : ""}
          </Text>
        </Card>

        {remindersCancelled != null && remindersCancelled > 0 ? (
          <Card style={styles.block}>
            <Text style={styles.muted}>
              {`Booked. We cancelled ${remindersCancelled} pending service reminder${
                remindersCancelled === 1 ? "" : "s"
              }, so you will not be chased about a visit you have made.`}
            </Text>
          </Card>
        ) : null}

        {note ? (
          <Card style={styles.block}>
            <Text style={styles.body}>{note}</Text>
          </Card>
        ) : null}

        {/* When to set off. */}
        <Card style={styles.block}>
          <Text style={styles.sectionTitle}>{t("appt.gettingThere")}</Text>
          {appointment.leave_by_time ? (
            <>
              <Text style={styles.heading}>
                {t("service.leaveBy", { time: fmtTime(appointment.leave_by_time) })}
              </Text>
              <Text style={styles.muted}>
                {driveMinutes != null
                  ? `About ${driveMinutes} minutes from your address, plus ten minutes.`
                  : "That allows for the drive and ten minutes to spare."}
              </Text>
            </>
          ) : (
            <Text style={styles.body}>
              We do not know how long the drive takes from your address, so we cannot tell you
              when to leave. Add your address in Settings and we will work it out.
            </Text>
          )}
        </Card>

        {/* The store. */}
        <Card style={styles.block}>
          <Text style={styles.sectionTitle}>{t("appt.where")}</Text>
          <Text style={styles.storeName}>{appointment.store.name}</Text>
          {appointment.store.address ? (
            <Text style={styles.body}>{appointment.store.address}</Text>
          ) : null}
          {appointment.store.city ? (
            <Text style={styles.muted}>{appointment.store.city}</Text>
          ) : null}
          <Button
            label={t("service.openMaps")}
            variant="secondary"
            onPress={() => openMaps(appointment.store.maps_url)}
            style={styles.block}
          />
        </Card>

        {/* What the tier gets on this visit. */}
        {appointment.benefits.length > 0 ? (
          <Card style={styles.block}>
            <Text style={styles.sectionTitle}>{t("service.benefits")}</Text>
            {appointment.benefits.map((b) => (
              <View key={b.code} style={styles.benefitRow}>
                <Text style={styles.label}>{b.label}</Text>
                <Text style={styles.value}>{b.value}</Text>
              </View>
            ))}
            <Text style={styles.muted}>
              {`Applied from your ${fmtLabel(appointment.benefits[0].tier)} tier.`}
            </Text>
          </Card>
        ) : null}

        {/* Accessories accepted from an offer, now on the visit. */}
        {appointment.fitting_lines.length > 0 ? (
          <Card style={styles.block}>
            <Text style={styles.sectionTitle}>{t("service.fitting")}</Text>
            {appointment.fitting_lines.map((line) => (
              <View key={line.offer_id} style={styles.fittingRow}>
                <View style={styles.flex1}>
                  <Text style={styles.optionTitle}>{line.title}</Text>
                  {line.reason ? <Text style={styles.muted}>{line.reason}</Text> : null}
                </View>
                <Text style={styles.value}>
                  {line.price != null ? fmtRupees(line.price) : "Quoted at the store"}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}

        {appointment.pickup_drop ? (
          <Card style={styles.block}>
            <View style={styles.row}>
              <Ionicons name="car-outline" size={20} color={colors.teal} />
              <Text style={[styles.body, styles.flex1]}>
                We will collect the car and bring it back, so you do not have to drive in.
              </Text>
            </View>
          </Card>
        ) : null}

        {appointment.notes ? (
          <Card style={styles.block}>
            <Text style={styles.sectionTitle}>{t("appt.note")}</Text>
            <Text style={styles.body}>{appointment.notes}</Text>
          </Card>
        ) : null}

        {/* Move and cancel. */}
        {appointment.can_move || appointment.can_cancel ? (
          <Card style={styles.block}>
            <Text style={styles.sectionTitle}>{t("appt.change")}</Text>
            {moving ? (
              <>
                <SlotPicker
                  slots={slots}
                  value={newSlotId}
                  loading={slotsLoading}
                  onChange={setNewSlotId}
                />
                <Button
                  label={t("appt.moveTo")}
                  onPress={confirmMove}
                  loading={working}
                  disabled={!newSlotId}
                  style={styles.block}
                />
                <Button
                  label={t("appt.keep")}
                  variant="ghost"
                  onPress={() => {
                    setMoving(false);
                    setNewSlotId(null);
                  }}
                />
              </>
            ) : (
              <>
                {appointment.can_move ? (
                  <Button
                    label={t("service.move")}
                    variant="secondary"
                    onPress={startMove}
                    style={styles.actionBtn}
                  />
                ) : null}
                {appointment.can_cancel ? (
                  <Button
                    label={t("service.cancel")}
                    variant="danger"
                    onPress={cancel}
                    loading={working}
                    style={styles.actionBtn}
                  />
                ) : null}
              </>
            )}
          </Card>
        ) : (
          <Card style={styles.block}>
            <Text style={styles.muted}>
              This visit can no longer be moved or cancelled here. Call the store and we will
              sort it out.
            </Text>
          </Card>
        )}

        {/* The note the owner will actually receive. */}
        {reminder ? (
          <Card style={styles.block}>
            <Text style={styles.sectionTitle}>{t("appt.willSend")}</Text>
            <Text style={styles.body}>{reminder.body}</Text>
            {reminder.allowed ? (
              <Text style={styles.muted}>
                This goes out the day before, on your preferred channel.
              </Text>
            ) : (
              <View style={styles.held}>
                <View style={styles.row}>
                  <Ionicons name="pause-circle-outline" size={18} color={colors.amber} />
                  <Text style={[styles.label, styles.flex1]}>{t("appt.held")}</Text>
                </View>
                {reminder.plain.length > 0 ? (
                  reminder.plain.map((line, i) => (
                    <Text key={`${i}-${line}`} style={styles.muted}>
                      {line}
                    </Text>
                  ))
                ) : (
                  <Text style={styles.muted}>
                    Your messaging settings are holding this one back.
                  </Text>
                )}
                {reminder.deferred_until_hour != null ? (
                  <Text style={styles.muted}>
                    {`We will send it after ${fmtTime(
                      `${String(reminder.deferred_until_hour).padStart(2, "0")}:00`
                    )}.`}
                  </Text>
                ) : null}
              </View>
            )}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  flex1: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: 48 },
  block: { marginTop: spacing.md },
  actionBtn: { marginTop: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sectionTitle: { ...typography.h3, marginBottom: spacing.sm },
  heading: { ...typography.h2, marginTop: spacing.sm },
  storeName: { ...typography.h3, marginBottom: 2 },
  label: { ...typography.small },
  value: { ...typography.body, fontWeight: "600" },
  body: { ...typography.body, lineHeight: 20 },
  muted: { ...typography.small, lineHeight: 18, marginTop: 2 },
  optionTitle: { ...typography.body, fontWeight: "600" },
  benefitRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  fittingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  pillText: { ...typography.caption, fontWeight: "600" },
  held: { marginTop: spacing.sm, gap: 2 },
});
