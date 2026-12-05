/**
 * The task queue.
 *
 * One fetch of the queues this role is allowed to work, filtered on the device,
 * so the chips and the rows can never disagree about how many there are. Due
 * dates read as dates, with "overdue" said plainly, and they are measured
 * against the day the app believes it is — the demo clock moves them too.
 *
 * Completing a task needs an outcome: the server refuses a completion without
 * one, and an advisor writing what happened is the point of the queue.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, demo, staff } from "@/api";
import type { StaffIdentity, StaffTask } from "@/api";
import Card from "@/components/Card";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** What the server sends beyond the declared `StaffTask`. */
type TaskRow = StaffTask & {
  owner_name?: string | null;
  store_name?: string | null;
  assigned_to_id?: string | null;
  assigned_role?: string | null;
  conversation_id?: string | null;
  case_id?: string | null;
  outcome?: string | null;
};

const PRIORITY_TONE: Record<string, string> = {
  urgent: colors.red,
  high: colors.orange,
  normal: colors.blue,
  low: colors.textMuted,
};

const TASK_WORD: Record<string, string> = {
  handoff: "Someone asked for a person",
  trade_in_lead: "Asked about trading in",
  call: "Call to make",
  alert: "Something to look at",
  follow_up: "Follow-up",
};

const OUTSTANDING = ["open", "claimed"];
const PANEL_ROLES = ["service_manager", "dealer_admin"];

function taskList(payload: unknown): TaskRow[] {
  if (Array.isArray(payload)) return payload as TaskRow[];
  const inner = (payload as Record<string, unknown>)?.tasks;
  return Array.isArray(inner) ? (inner as TaskRow[]) : [];
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role does not work this queue.";
    if (e.status === 404) return "Nothing here yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

function startOfDay(value: string): number {
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export default function StaffTasksScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const params = (route.params ?? {}) as { initialDue?: "today" | "all"; initialWho?: "mine" | "all" };

  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [today, setToday] = useState<string | null>(null);
  const [who, setWho] = useState<"mine" | "all">(params.initialWho ?? "all");
  const [state, setState] = useState<"open" | "done">("open");
  const [dueOnly, setDueOnly] = useState(params.initialDue === "today");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [completing, setCompleting] = useState<TaskRow | null>(null);
  const [outcome, setOutcome] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [identity, payload] = await Promise.all([
        staff.me().catch(() => null),
        staff.tasks(),
      ]);
      if (identity) setMe(identity);
      setTasks(taskList(payload));
      if (identity && PANEL_ROLES.includes(identity.role)) {
        const clock = await demo.state().catch(() => null);
        setToday(clock?.clock?.effective_date ?? null);
      }
    } catch (e) {
      setError(explain(e, "Could not load the task queue."));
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

  const now = today ? startOfDay(today) : startOfDay(new Date().toISOString());

  const visible = useMemo(() => {
    let rows = tasks;
    rows =
      state === "open"
        ? rows.filter((t) => OUTSTANDING.includes(t.status))
        : rows.filter((t) => t.status === "done");
    if (who === "mine" && me) rows = rows.filter((t) => t.assigned_to_id === me.id);
    if (dueOnly) rows = rows.filter((t) => t.due_at && startOfDay(t.due_at) <= now);
    return rows;
  }, [tasks, state, who, me, dueOnly, now]);

  const complete = async () => {
    if (!completing) return;
    const text = outcome.trim();
    if (!text) {
      Alert.alert("Say what happened", "A task is completed with an outcome, not just a tick.");
      return;
    }
    setSaving(true);
    try {
      // The server takes an action plus an outcome. `src/api/index.ts` declares
      // this body as `{status, outcome, snooze_until}`, which the server
      // refuses, so the call goes through with the body it actually wants.
      await staff.updateTask(completing.id, { action: "complete", outcome: text } as any);
      setCompleting(null);
      setOutcome("");
      await load();
    } catch (e) {
      Alert.alert("Could not complete the task", explain(e, "Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const dueLine = (task: TaskRow): { text: string; tone: string } => {
    if (!task.due_at) return { text: "No date on it", tone: colors.textMuted };
    const overdue = startOfDay(task.due_at) < now;
    return {
      text: `${overdue ? "Overdue — was due" : "Due"} ${fmtDate(task.due_at)}`,
      tone: overdue ? colors.red : colors.textMuted,
    };
  };

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Tasks</Text>
          <Text style={styles.subtitle}>
            {loading ? "Counting…" : `${visible.length} showing`}
            {today ? ` · against ${fmtDate(today)}` : ""}
          </Text>
        </View>
        <Ionicons name="list-outline" size={22} color={colors.teal} />
      </View>

      <ServerBanner />

      <View style={styles.filterRow}>
        {([
          { key: "all" as const, label: "Everyone" },
          { key: "mine" as const, label: "Mine" },
        ]).map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setWho(chip.key)}
            style={[styles.chip, who === chip.key && styles.chipOn]}
          >
            <Text style={[styles.chipText, who === chip.key && styles.chipTextOn]}>
              {chip.label}
            </Text>
          </TouchableOpacity>
        ))}
        <View style={styles.spacer} />
        {([
          { key: "open" as const, label: "To do" },
          { key: "done" as const, label: "Done" },
        ]).map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setState(chip.key)}
            style={[styles.chip, state === chip.key && styles.chipOn]}
          >
            <Text style={[styles.chipText, state === chip.key && styles.chipTextOn]}>
              {chip.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={styles.filterRow}>
        <TouchableOpacity
          onPress={() => setDueOnly((v) => !v)}
          style={[styles.chip, dueOnly && styles.chipOn]}
        >
          <Text style={[styles.chipText, dueOnly && styles.chipTextOn]}>Due today or overdue</Text>
        </TouchableOpacity>
      </View>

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
        {loading ? (
          <Card>
            <Text style={styles.muted}>Loading the queue…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when idle and can take a minute to wake.
            </Text>
          </Card>
        ) : error ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>{error}</Text>
            <TouchableOpacity onPress={load} style={styles.retry}>
              <Ionicons name="refresh" size={14} color={colors.teal} />
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : visible.length === 0 ? (
          <Card>
            <Text style={styles.muted}>
              {state === "done"
                ? "Nothing has been completed in this view yet."
                : "Nothing to do here. The queue is clear."}
            </Text>
          </Card>
        ) : (
          visible.map((task) => {
            const due = dueLine(task);
            const mine = !!me && task.assigned_to_id === me.id;
            return (
              <Card key={task.id} style={{ gap: 6 }}>
                <View style={styles.row}>
                  <Text style={[styles.cardTitle, { flex: 1 }]}>{task.title}</Text>
                  <View
                    style={[
                      styles.tag,
                      { backgroundColor: `${PRIORITY_TONE[task.priority] ?? colors.blue}22` },
                    ]}
                  >
                    <Text
                      style={[styles.tagText, { color: PRIORITY_TONE[task.priority] ?? colors.blue }]}
                    >
                      {fmtLabel(task.priority)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.muted}>
                  {TASK_WORD[task.task_type] ?? fmtLabel(task.task_type)}
                  {task.owner_name ? ` · about ${task.owner_name}` : ""}
                </Text>
                <Text style={styles.muted}>
                  For{" "}
                  {mine
                    ? "you"
                    : task.assigned_to_id
                    ? "another advisor"
                    : task.assigned_role
                    ? `any ${fmtLabel(task.assigned_role).toLowerCase()}`
                    : "whoever picks it up"}
                  {task.store_name ? ` at ${task.store_name}` : ""}
                </Text>
                <Text style={[styles.footnote, { color: due.tone }]}>{due.text}</Text>
                {task.reason ? <Text style={styles.footnote}>Why: {task.reason}</Text> : null}
                {task.status === "done" && task.outcome ? (
                  <Text style={styles.footnote}>Outcome: {task.outcome}</Text>
                ) : null}

                <View style={styles.actionRow}>
                  {task.customer_id ? (
                    <TouchableOpacity
                      style={styles.pill}
                      onPress={() =>
                        navigation.navigate("Owner360", { customerId: task.customer_id })
                      }
                    >
                      <Ionicons name="person-circle-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>Open the owner</Text>
                    </TouchableOpacity>
                  ) : null}
                  {task.conversation_id ? (
                    <TouchableOpacity
                      style={styles.pill}
                      onPress={() =>
                        navigation.navigate("Conversations", {
                          openConversationId: task.conversation_id,
                        })
                      }
                    >
                      <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>Open the thread</Text>
                    </TouchableOpacity>
                  ) : null}
                  {OUTSTANDING.includes(task.status) ? (
                    <TouchableOpacity
                      style={styles.pill}
                      onPress={() => {
                        setCompleting(task);
                        setOutcome("");
                      }}
                    >
                      <Ionicons name="checkmark-circle-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>Complete</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      <Modal
        visible={!!completing}
        transparent
        animationType="slide"
        onRequestClose={() => setCompleting(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.row}>
              <Text style={[styles.sheetTitle, { flex: 1 }]}>Complete this task</Text>
              <TouchableOpacity onPress={() => setCompleting(null)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.muted}>{completing?.title}</Text>
            <Text style={styles.footnote}>
              Say what happened. It stays on the task, so the next person reading it knows.
            </Text>
            <TextInput
              style={styles.noteInput}
              value={outcome}
              onChangeText={setOutcome}
              placeholder="Spoke to the owner, booked for Tuesday"
              placeholderTextColor={colors.textFaint}
              multiline
            />
            <TouchableOpacity style={styles.moveBtn} disabled={saving} onPress={complete}>
              {saving ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={styles.moveBtnText}>Mark it done</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  title: { ...typography.h2 },
  subtitle: { ...typography.caption, marginTop: 2 },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  spacer: { flex: 1 },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  chipOn: { backgroundColor: `${colors.teal}1f`, borderColor: `${colors.teal}66` },
  chipText: { ...typography.small, fontWeight: "600" },
  chipTextOn: { color: colors.teal },

  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.full },
  tagText: { fontSize: 10, fontWeight: "700" },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: 4 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillText: { color: colors.teal, fontSize: 12, fontWeight: "600" },

  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.midnight,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  sheetTitle: { ...typography.h3 },
  noteInput: {
    minHeight: 72,
    color: colors.text,
    fontSize: 14,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  moveBtn: {
    backgroundColor: colors.teal,
    borderRadius: radius.md,
    paddingVertical: 13,
    alignItems: "center",
  },
  moveBtnText: { color: "#000", fontSize: 15, fontWeight: "600" },
});
