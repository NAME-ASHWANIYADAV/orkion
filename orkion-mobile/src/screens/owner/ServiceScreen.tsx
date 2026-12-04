import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { vehicles, service } from "@/api";
import type { Vehicle, Appointment } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

const SERVICE_TYPES = [
  { key: "periodic_maintenance", label: "Periodic Service", icon: "construct-outline" },
  { key: "repair", label: "Repair", icon: "build-outline" },
  { key: "inspection", label: "Inspection", icon: "search-outline" },
  { key: "battery", label: "Battery Check", icon: "battery-charging-outline" },
  { key: "tyre", label: "Tyre Service", icon: "disc-outline" },
];

function getNextDates(count: number): string[] {
  const dates: string[] = [];
  const today = new Date();
  for (let i = 1; dates.length < count; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    if (d.getDay() !== 0) dates.push(d.toISOString().split("T")[0]);
  }
  return dates;
}

type Step = "vehicle" | "type" | "date" | "confirm" | "done";

export default function ServiceScreen() {
  const [step, setStep] = useState<Step>("vehicle");
  const [vehicleList, setVehicleList] = useState<Vehicle[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [selectedType, setSelectedType] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [booking, setBooking] = useState<Appointment | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const availableDates = getNextDates(7);

  useEffect(() => {
    vehicles.list().then(setVehicleList).finally(() => setLoading(false));
  }, []);

  const handleBook = async () => {
    if (!selectedVehicle) return;
    setSubmitting(true);
    try {
      const appt = await service.book({
        vehicle_id: selectedVehicle.id,
        service_type: selectedType,
        preferred_date: selectedDate,
      });
      setBooking(appt);
      setStep("done");
    } catch (e: any) {
      Alert.alert("Booking failed", e.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header title="Book a Service" subtitle={`Step: ${step}`} />
      <ScrollView contentContainerStyle={styles.content}>

        {/* Step: select vehicle */}
        {step === "vehicle" && (
          <>
            <Text style={styles.stepTitle}>Select your vehicle</Text>
            {vehicleList.map((v) => (
              <TouchableOpacity key={v.id} onPress={() => { setSelectedVehicle(v); setStep("type"); }}>
                <Card style={[styles.option, selectedVehicle?.id === v.id && styles.optionActive]}>
                  <Text style={styles.optionTitle}>{v.vehicle_model?.make} {v.vehicle_model?.model} {v.vehicle_model?.year}</Text>
                  <Text style={styles.optionSub}>{v.reg_number || v.vin}</Text>
                </Card>
              </TouchableOpacity>
            ))}
          </>
        )}

        {/* Step: service type */}
        {step === "type" && (
          <>
            <Text style={styles.stepTitle}>What type of service?</Text>
            {SERVICE_TYPES.map((t) => (
              <TouchableOpacity key={t.key} onPress={() => { setSelectedType(t.key); setStep("date"); }}>
                <Card style={[styles.option, selectedType === t.key && styles.optionActive]}>
                  <View style={styles.serviceRow}>
                    <Ionicons name={t.icon as any} size={20} color={colors.teal} />
                    <Text style={styles.serviceLabel}>{t.label}</Text>
                  </View>
                </Card>
              </TouchableOpacity>
            ))}
            <Button label="Back" variant="ghost" onPress={() => setStep("vehicle")} style={{ marginTop: spacing.sm }} />
          </>
        )}

        {/* Step: pick date */}
        {step === "date" && (
          <>
            <Text style={styles.stepTitle}>Choose a date</Text>
            <View style={styles.dateGrid}>
              {availableDates.map((d) => (
                <TouchableOpacity
                  key={d}
                  onPress={() => { setSelectedDate(d); setStep("confirm"); }}
                  style={[styles.datePill, selectedDate === d && styles.datePillActive]}
                >
                  <Text style={[styles.datePillText, selectedDate === d && styles.datePillTextActive]}>
                    {new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <Button label="Back" variant="ghost" onPress={() => setStep("type")} style={{ marginTop: spacing.sm }} />
          </>
        )}

        {/* Step: confirm */}
        {step === "confirm" && selectedVehicle && (
          <>
            <Text style={styles.stepTitle}>Confirm booking</Text>
            <Card variant="highlight">
              {[
                ["Vehicle", `${selectedVehicle.vehicle_model?.make} ${selectedVehicle.vehicle_model?.model}`],
                ["Service", SERVICE_TYPES.find((t) => t.key === selectedType)?.label || selectedType],
                ["Date", new Date(selectedDate).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })],
              ].map(([k, v]) => (
                <View key={k} style={styles.confirmRow}>
                  <Text style={styles.confirmKey}>{k}</Text>
                  <Text style={styles.confirmVal}>{v}</Text>
                </View>
              ))}
            </Card>
            <Button label="Confirm Booking" onPress={handleBook} loading={submitting} style={{ marginTop: spacing.md }} />
            <Button label="Back" variant="ghost" onPress={() => setStep("date")} style={{ marginTop: spacing.sm }} />
          </>
        )}

        {/* Step: done */}
        {step === "done" && booking && (
          <Card variant="highlight" style={{ alignItems: "center", gap: spacing.sm }}>
            <Ionicons name="checkmark-circle" size={48} color={colors.teal} />
            <Text style={styles.doneTitle}>Booking Confirmed!</Text>
            <Text style={styles.doneId}>ID: {booking.id.slice(0, 8).toUpperCase()}</Text>
            <Text style={styles.doneSub}>
              {new Date(booking.appointment_date).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
            </Text>
            <Button label="Done" onPress={() => setStep("vehicle")} style={{ marginTop: spacing.sm, width: "100%" }} />
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  stepTitle: { color: colors.text, fontSize: 17, fontWeight: "700", marginBottom: spacing.md },
  option: { marginBottom: spacing.sm },
  optionActive: { borderColor: `${colors.teal}60`, backgroundColor: `${colors.teal}08` },
  optionTitle: { color: colors.text, fontWeight: "600", fontSize: 15 },
  optionSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  serviceRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  serviceLabel: { color: colors.text, fontSize: 15 },
  dateGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  datePill: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  datePillActive: { backgroundColor: `${colors.teal}20`, borderColor: `${colors.teal}60` },
  datePillText: { color: colors.textMuted, fontSize: 13 },
  datePillTextActive: { color: colors.teal, fontWeight: "600" },
  confirmRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.06)" },
  confirmKey: { color: colors.textMuted, fontSize: 13 },
  confirmVal: { color: colors.text, fontSize: 13, fontWeight: "600", flex: 1, textAlign: "right" },
  doneTitle: { color: colors.teal, fontSize: 20, fontWeight: "700" },
  doneId: { color: colors.text, fontFamily: "monospace", fontSize: 15, fontWeight: "600" },
  doneSub: { color: colors.textMuted, fontSize: 14 },
});
