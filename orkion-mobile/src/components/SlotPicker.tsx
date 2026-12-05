import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";
import type { Slot } from "@/api";
import { fmtDayMonth, fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * A real date and time, not just a date.
 *
 * The audit found the booking wizard offered a date and hoped for the best.
 * The workshop board now comes from the server, so this shows the days that
 * have something free and then the times left on the chosen day.
 */

interface SlotPickerProps {
  slots: Slot[];
  value: string | null;
  onChange: (slotId: string) => void;
  loading?: boolean;
}

export default function SlotPicker({ slots, value, onChange, loading = false }: SlotPickerProps) {
  /** The distinct days the store has something free, in the order they come. */
  const days = useMemo(() => {
    const seen: string[] = [];
    for (const slot of slots) {
      if (slot.date && !seen.includes(slot.date)) seen.push(slot.date);
    }
    return seen;
  }, [slots]);

  /** The day the already-chosen time belongs to, so we open on it. */
  const chosenDay = useMemo(
    () => slots.find((slot) => slot.slot_id === value)?.date ?? null,
    [slots, value]
  );

  const [day, setDay] = useState<string | null>(null);

  useEffect(() => {
    setDay((current) => {
      if (current && days.includes(current)) return current;
      if (chosenDay) return chosenDay;
      return days.length > 0 ? days[0] : null;
    });
  }, [days, chosenDay]);

  /** Times left on the chosen day. A slot with no time cannot be offered. */
  const times = useMemo(
    () => slots.filter((slot) => slot.date === day && slot.time),
    [slots, day]
  );

  if (loading) {
    return (
      <View style={styles.quiet}>
        <ActivityIndicator size="small" color={colors.teal} />
        <Text style={styles.quietText}>Looking for free times</Text>
      </View>
    );
  }

  if (days.length === 0) {
    return (
      <View style={styles.quiet}>
        <Text style={styles.quietText}>
          The workshop has nothing free over the next two weeks. Ask us in chat and we will
          find you a time.
        </Text>
      </View>
    );
  }

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.dayRow}
      >
        {days.map((d) => {
          const active = d === day;
          return (
            <TouchableOpacity
              key={d}
              onPress={() => setDay(d)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Show times on ${fmtDayMonth(d)}`}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {fmtDayMonth(d)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {times.length === 0 ? (
        <Text style={styles.plain}>
          No free time is left on {fmtDayMonth(day)}. Pick another day.
        </Text>
      ) : (
        <View style={styles.timeGrid}>
          {times.map((slot) => {
            const active = slot.slot_id === value;
            return (
              <TouchableOpacity
                key={slot.slot_id}
                onPress={() => onChange(slot.slot_id)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${fmtTime(slot.time)} on ${fmtDayMonth(slot.date)}`}
                style={[styles.chip, styles.timeChip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {fmtTime(slot.time)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dayRow: { flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.xs },
  timeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  chip: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  timeChip: { minWidth: 86, alignItems: "center" },
  chipActive: { backgroundColor: `${colors.teal}20`, borderColor: colors.teal },
  chipText: { ...typography.body, fontSize: 13, color: colors.textMuted },
  chipTextActive: { color: colors.teal, fontWeight: "600" },
  plain: { ...typography.small, marginTop: spacing.md, lineHeight: 18 },
  quiet: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  quietText: { ...typography.small, flex: 1, lineHeight: 18 },
});
