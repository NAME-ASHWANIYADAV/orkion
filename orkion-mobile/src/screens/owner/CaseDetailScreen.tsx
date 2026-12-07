/**
 * One case: what it is, everything that has happened to it, and the owner's
 * word on whether it is actually fixed.
 *
 * The closing loop is the audit's check here. Staff may mark a case resolved,
 * but only "Yes, it's fixed" from the owner closes it — so this screen shows
 * the prompt the backend sends and posts the owner's answer, note and all.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import { ApiError, cases } from "@/api";
import request from "@/api/client";
import Button from "@/components/Button";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel, fmtRelative, fmtTime } from "@/lib/format";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */

/** The case endpoints answer with more than the typed API layer describes. */
interface CaseRecord {
  id: string;
  title: string;
  description: string | null;
  case_type: string | null;
  status: string;
  priority: string;
  vehicle_id: string | null;
  conversation_id: string | null;
  owner_confirmed_at: string | null;
  resolved_at: string | null;
  can_confirm: boolean;
  created_at: string | null;
  updated_at: string | null;
}

interface CaseEventRow {
  id: string;
  status: string;
  note: string | null;
  actor_type: string;
  actor_name: string | null;
  created_at: string | null;
}

interface LinkedAppointment {
  appointment_id: string;
  slot_id: string | null;
  store_id: string | null;
  status: string;
  date: string | null;
  time: string | null;
  service_type: string | null;
  priority_slot?: boolean;
  days_away: number | null;
}

interface CaseDetailResponse extends CaseRecord {
  events: CaseEventRow[];
  appointment: LinkedAppointment | null;
  confirm_prompt: string | null;
}

/* ----------------------------------------------------------------- helpers */

const STATUS_WORDS: Record<string, string> = {
  open: "Open",
  in_progress: "Being looked at",
  resolved: "Fixed, waiting on you",
  closed: "Closed",
};

const STATUS_COLOURS: Record<string, string> = {
  open: colors.orange,
  in_progress: colors.blue,
  resolved: colors.teal,
  closed: colors.textMuted,
};

const TYPE_WORDS: Record<string, string> = {
  complaint: "Complaint",
  handoff: "You asked for a person",
  question: "Question",
};

/** What each step in the history means, said the way an advisor would say it. */
const EVENT_WORDS: Record<string, string> = {
  open: "You raised this",
  in_progress: "Your dealer started on it",
  resolved: "Your dealer says it is fixed",
  closed: "Closed",
};

function who(event: CaseEventRow): string {
  if (event.actor_type === "owner") return "You";
  if (event.actor_type === "ai" || event.actor_type === "system") return "ORKION";
  return event.actor_name ?? "Your dealer";
}

function daysAwayWords(days: number | null): string {
  if (days === null || Number.isNaN(days)) return "";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 0) return `${Math.abs(days)} days ago`;
  return `in ${days} days`;
}

/**
 * "Yes, it's fixed", with the owner's note.
 *
 * `cases.confirmFixed()` in the API layer sends no request body, and this
 * endpoint's body is required, so it answers 422. Posting it here keeps the
 * closing loop working until that signature takes a note.
 */
function confirmFixed(caseId: string, note?: string): Promise<CaseRecord> {
  return request<CaseRecord>(`/api/v1/cases/${caseId}/confirm`, "owner", {
    method: "POST",
    body: JSON.stringify(note ? { note } : {}),
  });
}

/* ------------------------------------------------------------------ screen */

export default function CaseDetailScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const caseId: string | undefined = route.params?.caseId;

  const [detail, setDetail] = useState<CaseDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  /** "Not yet" only hides the prompt on this screen; nothing is sent. */
  const [promptHidden, setPromptHidden] = useState(false);
  const [thanked, setThanked] = useState(false);

  const load = useCallback(
    async (mode: "first" | "quiet") => {
      if (!caseId) {
        setMissing(true);
        setLoading(false);
        return;
      }
      if (mode === "first") setLoading(true);
      try {
        const data = (await cases.detail(caseId)) as unknown as CaseDetailResponse;
        setDetail(data);
        setError(null);
        setMissing(false);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          setMissing(true);
          setError(null);
        } else if (mode === "first") {
          setError(e instanceof Error ? e.message : "We could not open this case.");
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [caseId]
  );

  useEffect(() => {
    load("first");
  }, [load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    // "Not yet" only hid the question, so a refresh is how it comes back.
    setPromptHidden(false);
    load("quiet");
  }, [load]);

  const onConfirm = useCallback(async () => {
    if (!caseId || confirming) return;
    setConfirming(true);
    setConfirmError(null);
    try {
      const closed = await confirmFixed(caseId, note.trim() || undefined);
      setDetail((previous) =>
        previous ? { ...previous, ...closed, confirm_prompt: null } : previous
      );
      setNote("");
      setThanked(true);
      // The closing itself is a step in the history, so read it back.
      load("quiet");
    } catch (e) {
      setConfirmError(
        e instanceof Error ? e.message : "We could not record that just now. Please try again."
      );
    } finally {
      setConfirming(false);
    }
  }, [caseId, confirming, load, note]);

  /* --------------------------------------------------------------- render */

  if (loading) {
    return (
      <View style={styles.screen}>
        <Header title={t("case.title")} />
        <ServerBanner />
        <View style={styles.centre}>
          <ActivityIndicator color={colors.teal} />
          <Text style={styles.centreText}>{t("case.opening")}</Text>
        </View>
      </View>
    );
  }

  if (missing || (!detail && !error)) {
    return (
      <View style={styles.screen}>
        <Header title={t("case.title")} />
        <View style={styles.centre}>
          <Ionicons name="file-tray-outline" size={34} color={colors.textFaint} />
          <Text style={styles.centreText}>
            There is nothing here yet. This case may have been closed and cleared.
          </Text>
          <Button label={t("case.back")} onPress={() => navigation.goBack()} variant="secondary" />
        </View>
      </View>
    );
  }

  if (error || !detail) {
    return (
      <View style={styles.screen}>
        <Header title={t("case.title")} />
        <ServerBanner />
        <View style={styles.centre}>
          <Ionicons name="cloud-offline-outline" size={34} color={colors.textFaint} />
          <Text style={styles.centreText}>{error}</Text>
          <TouchableOpacity
            onPress={() => load("first")}
            style={styles.retryButton}
            accessibilityRole="button"
            accessibilityLabel={t("cases.tryAgain")}
          >
            <Text style={styles.retryButtonText}>{t("cases.tryAgain")}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const colour = STATUS_COLOURS[detail.status] ?? colors.textMuted;
  const appointment = detail.appointment;
  const showPrompt = Boolean(detail.confirm_prompt) && detail.can_confirm && !promptHidden;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Header title={t("case.title")} subtitle={TYPE_WORDS[detail.case_type ?? ""] ?? undefined} />
      <ServerBanner />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
        }
      >
        <Card style={styles.block}>
          <Text style={styles.title}>{detail.title}</Text>
          <View style={styles.metaRow}>
            <View style={[styles.dot, { backgroundColor: colour }]} />
            <Text style={[styles.status, { color: colour }]}>
              {STATUS_WORDS[detail.status] ?? "Open"}
            </Text>
            <Text style={styles.meta}>Raised {fmtRelative(detail.created_at)}</Text>
          </View>
          {detail.description ? <Text style={styles.description}>{detail.description}</Text> : null}
          {detail.owner_confirmed_at ? (
            <Text style={styles.meta}>
              You confirmed the fix on {fmtDate(detail.owner_confirmed_at)}.
            </Text>
          ) : null}
        </Card>

        {thanked ? (
          <Card variant="highlight" style={styles.block}>
            <View style={styles.inlineRow}>
              <Ionicons name="checkmark-circle" size={18} color={colors.teal} />
              <Text style={styles.inlineText}>
                Thank you — this is closed. If it comes back, raise it again and we will
                pick it up from here.
              </Text>
            </View>
          </Card>
        ) : null}

        {showPrompt ? (
          <Card variant="highlight" style={styles.block}>
            <Text style={styles.promptTitle}>{detail.confirm_prompt}</Text>
            <Text style={styles.promptBody}>
              Your dealer says the work is done. Nothing closes until you agree, so tell
              us either way.
            </Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder={t("case.notePh")}
              placeholderTextColor={colors.textFaint}
              multiline
              accessibilityLabel="Anything to add"
            />
            {confirmError ? <Text style={styles.errorText}>{confirmError}</Text> : null}
            <Button
              label={t("case.fixed")}
              onPress={onConfirm}
              loading={confirming}
              style={styles.promptButton}
            />
            <Button
              label={t("case.notYet")}
              onPress={() => setPromptHidden(true)}
              variant="ghost"
            />
          </Card>
        ) : null}

        {promptHidden && !thanked ? (
          <Card style={styles.block}>
            <View style={styles.inlineRow}>
              <Ionicons name="time-outline" size={18} color={colors.amber} />
              <Text style={styles.inlineText}>
                We have left this open. Pull down to bring the question back when you
                have had a chance to check.
              </Text>
            </View>
          </Card>
        ) : null}

        {appointment ? (
          <Card style={styles.block}>
            <Text style={styles.sectionLabel}>{t("case.booking")}</Text>
            <Text style={styles.bookingDate}>
              {fmtDate(appointment.date)}
              {appointment.time ? ` at ${fmtTime(appointment.time)}` : ""}
            </Text>
            <Text style={styles.meta}>
              {[
                daysAwayWords(appointment.days_away),
                appointment.service_type ? fmtLabel(appointment.service_type) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {appointment.priority_slot ? (
              <View style={styles.inlineRow}>
                <Ionicons name="flash-outline" size={14} color={colors.amber} />
                <Text style={styles.priorityText}>A priority slot was held for this.</Text>
              </View>
            ) : null}
            <Button
              label={t("case.seeBooking")}
              onPress={() =>
                appointment.appointment_id
                  ? navigation.navigate("Appointment", {
                      appointmentId: appointment.appointment_id,
                    })
                  : navigation.navigate("Service")
              }
              variant="secondary"
              style={styles.promptButton}
            />
          </Card>
        ) : null}

        <Card style={styles.block}>
          <Text style={styles.sectionLabel}>{t("case.whatHappened")}</Text>
          {detail.events.length === 0 ? (
            <Text style={styles.meta}>
              Nothing has moved yet. The first update will show here.
            </Text>
          ) : (
            detail.events.map((event, index) => (
              <View key={event.id} style={styles.eventRow}>
                <View style={styles.eventRail}>
                  <View
                    style={[
                      styles.eventDot,
                      { backgroundColor: STATUS_COLOURS[event.status] ?? colors.textMuted },
                    ]}
                  />
                  {index < detail.events.length - 1 ? <View style={styles.eventLine} /> : null}
                </View>
                <View style={styles.eventBody}>
                  <Text style={styles.eventTitle}>
                    {EVENT_WORDS[event.status] ?? fmtLabel(event.status)}
                  </Text>
                  <Text style={styles.eventMeta}>
                    {who(event)} · {fmtDate(event.created_at)} · {fmtRelative(event.created_at)}
                  </Text>
                  {event.note ? <Text style={styles.eventNote}>{event.note}</Text> : null}
                </View>
              </View>
            ))
          )}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.midnight },
  content: { padding: spacing.md, paddingBottom: 48, gap: spacing.sm },
  centre: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    padding: spacing.lg,
  },
  centreText: { ...typography.small, textAlign: "center", lineHeight: 18 },
  retryButton: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
    backgroundColor: `${colors.teal}15`,
  },
  retryButtonText: { ...typography.body, color: colors.teal, fontWeight: "600" },

  block: { gap: 6 },
  title: { ...typography.h2, fontSize: 18 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: { ...typography.small, fontWeight: "600" },
  meta: { ...typography.caption, lineHeight: 15 },
  description: { ...typography.small, lineHeight: 19, marginTop: 2 },

  inlineRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  inlineText: { ...typography.small, flex: 1, lineHeight: 18 },

  promptTitle: { ...typography.h2, fontSize: 18 },
  promptBody: { ...typography.small, lineHeight: 18 },
  promptButton: { marginTop: spacing.sm },
  errorText: { ...typography.small, color: colors.red },

  input: {
    marginTop: spacing.sm,
    minHeight: 70,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
    color: colors.text,
    fontSize: 14,
    textAlignVertical: "top",
  },

  sectionLabel: {
    ...typography.caption,
    color: colors.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  bookingDate: { ...typography.h3 },
  priorityText: { ...typography.small, color: colors.amber, flex: 1 },

  eventRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  eventRail: { width: 10, alignItems: "center" },
  eventDot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  eventLine: { flex: 1, width: 1, backgroundColor: colors.cardBorder, marginTop: 2 },
  eventBody: { flex: 1, paddingBottom: 2 },
  eventTitle: { ...typography.body, fontWeight: "600" },
  eventMeta: { ...typography.caption, marginTop: 1 },
  eventNote: { ...typography.small, lineHeight: 18, marginTop: 3 },
});
