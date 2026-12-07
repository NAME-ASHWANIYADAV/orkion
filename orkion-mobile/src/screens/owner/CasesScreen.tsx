/**
 * The owner's cases: what they have raised, and where each one has got to.
 *
 * What the audit found, and what this screen now does about it:
 *
 * - Rows printed the raw status ("in_progress") and a priority enum, which mean
 *   nothing to an owner. Every case now reads in plain words, and the priority
 *   chips are gone: the dealer sets urgency, not the person waiting.
 * - Raising a complaint said nothing about what would happen next. The backend
 *   really does page a service manager and book a 48-hour chaser, so the
 *   confirmation says exactly that.
 * - There was no way into a case, so its history was invisible. Each row opens
 *   the case.
 */
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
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
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { ApiError, cases, vehicles } from "@/api";
import type { CaseItem, Vehicle } from "@/api";
import Button from "@/components/Button";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { fmtRelative } from "@/lib/format";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

/** The four states a case can be in, as a person would say them. */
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

/**
 * The create endpoint takes a vehicle; `cases.submit` in the typed API layer
 * does not describe that field yet, so the body is built here and passed whole.
 */
interface NewCaseBody {
  title: string;
  description?: string;
  priority?: string;
  case_type?: string;
  vehicle_id?: string;
}

function vehicleLabel(vehicle: Vehicle): string {
  const model = vehicle.vehicle_model;
  const name = model ? [model.make, model.model].filter(Boolean).join(" ") : null;
  return name ?? vehicle.reg_number ?? vehicle.vin;
}

function statusWord(status: string): string {
  return STATUS_WORDS[status] ?? "Open";
}

export default function CasesScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<any>();

  const [caseList, setCaseList] = useState<CaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [vehicleList, setVehicleList] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  /** The case just raised: the form turns into its confirmation. */
  const [raised, setRaised] = useState<CaseItem | null>(null);

  const load = useCallback(async (mode: "first" | "refresh") => {
    if (mode === "first") setLoading(true);
    try {
      const rows = await cases.myCases();
      const list = Array.isArray(rows) ? [...rows] : [];
      // Newest first, whatever order the server sent.
      list.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
      setCaseList(list);
      setError(null);
    } catch (e) {
      // Nothing raised yet is an empty screen, not a failure.
      if (e instanceof ApiError && e.status === 404) {
        setCaseList([]);
        setError(null);
      } else {
        setError(e instanceof Error ? e.message : "We could not load your cases.");
      }
      // Whatever failed, the rows already on screen stay on screen.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // The focus effect also runs on mount, so this is the first load as well as
  // the refresh after a case was closed on its own screen.
  useFocusEffect(
    useCallback(() => {
      load("refresh");
    }, [load])
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    load("refresh");
  }, [load]);

  const openForm = useCallback(async () => {
    setFormOpen(true);
    setFormError(null);
    setRaised(null);
    if (vehicleList.length > 0) return;
    try {
      const list = await vehicles.list();
      setVehicleList(list);
      if (list.length === 1) setVehicleId(list[0].id);
    } catch {
      // Naming the car is optional, so this never blocks the complaint.
    }
  }, [vehicleList.length]);

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setTitle("");
    setDescription("");
    setFormError(null);
    setRaised(null);
  }, []);

  const submit = useCallback(async () => {
    const heading = title.trim();
    if (!heading) {
      setFormError("Please say in a line what went wrong.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const body: NewCaseBody = {
        title: heading,
        case_type: "complaint",
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(vehicleId ? { vehicle_id: vehicleId } : {}),
      };
      const created = await cases.submit(body);
      setRaised(created);
      setTitle("");
      setDescription("");
      load("refresh");
    } catch (e) {
      setFormError(
        e instanceof Error ? e.message : "We could not log that just now. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }, [description, load, title, vehicleId]);

  /* --------------------------------------------------------------- render */

  const body = loading ? (
    <View style={styles.centre}>
      <ActivityIndicator color={colors.teal} />
      <Text style={styles.centreText}>{t("cases.looking")}</Text>
    </View>
  ) : error && caseList.length === 0 ? (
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
  ) : (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
      }
    >
      {/* A failed refresh must not wipe the rows the owner was reading. */}
      {error ? (
        <View style={styles.banner}>
          <Ionicons name="cloud-offline-outline" size={14} color={colors.red} />
          <Text style={styles.bannerText}>{error} Pull down to try again.</Text>
        </View>
      ) : null}

      {caseList.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Ionicons name="shield-checkmark-outline" size={34} color={colors.teal} />
          <Text style={styles.emptyTitle}>{t("cases.nothingOpen")}</Text>
          <Text style={styles.emptyBody}>
            You have not raised anything with your dealer. If something is not right
            with your car or with a visit, raise it here and a service manager sees it
            the same day.
          </Text>
        </Card>
      ) : (
        caseList.map((item) => {
          const colour = STATUS_COLOURS[item.status] ?? colors.textMuted;
          return (
            <TouchableOpacity
              key={item.id}
              onPress={() => navigation.navigate("CaseDetail", { caseId: item.id })}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${statusWord(item.status)}.`}
            >
              <Card style={styles.caseCard}>
                <View style={styles.caseHead}>
                  <Text style={styles.caseTitle}>{item.title}</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                </View>
                <View style={styles.caseMeta}>
                  <View style={[styles.dot, { backgroundColor: colour }]} />
                  <Text style={[styles.caseStatus, { color: colour }]}>
                    {statusWord(item.status)}
                  </Text>
                  {item.case_type ? (
                    <Text style={styles.caseType}>
                      {TYPE_WORDS[item.case_type] ?? TYPE_WORDS.question}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.caseWhen}>Raised {fmtRelative(item.created_at)}</Text>
                {item.description ? (
                  <Text style={styles.caseDescription} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
              </Card>
            </TouchableOpacity>
          );
        })
      )}

      <Button
        label={t("cases.raise")}
        onPress={openForm}
        variant="secondary"
        style={styles.raiseButton}
      />
      <Text style={styles.footNote}>
        A complaint reaches a service manager straight away. Anything smaller is
        quicker to ask in the chat.
      </Text>
    </ScrollView>
  );

  return (
    <View style={styles.screen}>
      <Header
        title={t("cases.title")}
        subtitle={t("cases.subtitle")}
        right={
          <TouchableOpacity
            onPress={openForm}
            accessibilityRole="button"
            accessibilityLabel={t("cases.raise")}
            hitSlop={8}
          >
            <Ionicons name="add-circle-outline" size={24} color={colors.teal} />
          </TouchableOpacity>
        }
      />
      <ServerBanner />
      {body}

      <Modal visible={formOpen} animationType="slide" onRequestClose={closeForm}>
        <KeyboardAvoidingView
          style={styles.screen}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Header
            title={raised ? "Logged" : "Raise a complaint"}
            showBack={false}
            right={
              <TouchableOpacity
                onPress={closeForm}
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={8}
              >
                <Ionicons name="close" size={24} color={colors.textMuted} />
              </TouchableOpacity>
            }
          />

          {raised ? (
            <ScrollView contentContainerStyle={styles.content}>
              <Card variant="highlight" style={styles.doneCard}>
                <Ionicons name="checkmark-circle" size={34} color={colors.teal} />
                <Text style={styles.doneTitle}>{raised.title}</Text>
                <Text style={styles.doneBody}>
                  A service manager at your dealer has been alerted, and someone will
                  follow up with you within 48 hours. Nothing is closed until you say
                  it is fixed.
                </Text>
              </Card>
              <Button
                label={t("cases.see")}
                onPress={() => {
                  closeForm();
                  navigation.navigate("CaseDetail", { caseId: raised.id });
                }}
                style={styles.raiseButton}
              />
              <Button label={t("cases.done")} onPress={closeForm} variant="ghost" />
            </ScrollView>
          ) : (
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <Text style={styles.fieldLabel}>{t("cases.whatWrong")}</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder={t("cases.ph1")}
                placeholderTextColor={colors.textFaint}
                accessibilityLabel="What went wrong"
              />

              <Text style={[styles.fieldLabel, styles.fieldSpaced]}>
                Anything else we should know? (optional)
              </Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={description}
                onChangeText={setDescription}
                placeholder={t("cases.ph2")}
                placeholderTextColor={colors.textFaint}
                multiline
                accessibilityLabel="Anything else we should know"
              />

              {vehicleList.length > 0 ? (
                <>
                  <Text style={[styles.fieldLabel, styles.fieldSpaced]}>
                    Which car? (optional)
                  </Text>
                  <View style={styles.chipRow}>
                    {vehicleList.map((vehicle) => {
                      const picked = vehicle.id === vehicleId;
                      return (
                        <TouchableOpacity
                          key={vehicle.id}
                          onPress={() => setVehicleId(picked ? null : vehicle.id)}
                          style={[styles.chip, picked && styles.chipPicked]}
                          accessibilityRole="button"
                          accessibilityLabel={vehicleLabel(vehicle)}
                        >
                          <Text style={[styles.chipText, picked && styles.chipTextPicked]}>
                            {vehicleLabel(vehicle)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              ) : null}

              {formError ? <Text style={styles.formError}>{formError}</Text> : null}

              <Button
                label={t("cases.raiseIt")}
                onPress={submit}
                loading={submitting}
                style={styles.raiseButton}
              />
              <Text style={styles.footNote}>
                This goes to a service manager, not to a queue. You will hear from
                someone within 48 hours, and only your word closes it.
              </Text>
            </ScrollView>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </View>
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
  centreText: { ...typography.small, textAlign: "center" },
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

  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.red}40`,
    backgroundColor: `${colors.red}12`,
  },
  bannerText: { ...typography.small, flex: 1 },

  emptyCard: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg },
  emptyTitle: { ...typography.h3 },
  emptyBody: { ...typography.small, textAlign: "center", lineHeight: 18 },

  caseCard: { gap: 4 },
  caseHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  caseTitle: { ...typography.h3, flex: 1, fontSize: 15 },
  caseMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  caseStatus: { ...typography.small, fontWeight: "600" },
  caseType: { ...typography.caption, color: colors.textMuted },
  caseWhen: { ...typography.caption },
  caseDescription: { ...typography.small, lineHeight: 18, marginTop: 2 },

  raiseButton: { marginTop: spacing.sm },
  footNote: { ...typography.caption, lineHeight: 15, textAlign: "center", marginTop: 4 },

  fieldLabel: { ...typography.small, color: colors.textMuted, marginBottom: 6 },
  fieldSpaced: { marginTop: spacing.sm },
  input: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.06)",
    padding: 12,
    color: colors.text,
    fontSize: 14,
  },
  textArea: { height: 110, textAlignVertical: "top" },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  chipPicked: { borderColor: `${colors.teal}60`, backgroundColor: `${colors.teal}20` },
  chipText: { ...typography.small, color: colors.textMuted },
  chipTextPicked: { color: colors.teal, fontWeight: "600" },

  formError: { ...typography.small, color: colors.red, marginTop: spacing.sm },

  doneCard: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg },
  doneTitle: { ...typography.h3, textAlign: "center" },
  doneBody: { ...typography.small, textAlign: "center", lineHeight: 19 },
});
