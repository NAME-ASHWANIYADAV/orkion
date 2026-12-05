/**
 * The cases board.
 *
 * One call fills the board and that same list gives the count in the header, so
 * the header can no longer say two while the board shows one. Each card carries
 * the owner's name, the title, what kind of case it is, how old it is and how
 * urgent it is.
 *
 * The rule that matters most is written on the screen rather than hidden in a
 * status code: staff move a case as far as "Fixed", and the owner's own
 * confirmation closes it — or the 48-hour follow-up does, if the owner says
 * nothing. The server answers an early close with a 409, and that answer is
 * shown as that sentence.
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
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, staff } from "@/api";
import type { CaseItem, Customer } from "@/api";
import Card from "@/components/Card";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** The staff case rows also carry the owner they belong to. */
type CaseRow = CaseItem & {
  customer_id?: string | null;
  conversation_id?: string | null;
  resolved_at?: string | null;
};

const PRIORITY_TONE: Record<string, string> = {
  urgent: colors.red,
  high: colors.orange,
  normal: colors.blue,
  low: colors.textMuted,
};

/** Plain words for every status the board can show. */
const STATUS_WORD: Record<string, string> = {
  open: "Open",
  in_progress: "Being looked at",
  resolved: "Fixed, waiting on the owner",
  closed: "Closed",
};

const FILTERS: Array<{ key: string; label: string; status?: string }> = [
  { key: "board", label: "Needs work" },
  { key: "open", label: "Open", status: "open" },
  { key: "in_progress", label: "Being looked at", status: "in_progress" },
  { key: "resolved", label: "Fixed", status: "resolved" },
  { key: "closed", label: "Closed", status: "closed" },
];

/** What staff may do next from each status, in the owner's language. */
const NEXT_STEPS: Record<string, Array<{ status: string; label: string }>> = {
  open: [{ status: "in_progress", label: "Start looking at it" }],
  in_progress: [{ status: "resolved", label: "Mark it fixed" }],
  resolved: [
    { status: "closed", label: "Close it" },
    { status: "in_progress", label: "Back to being looked at" },
  ],
  closed: [],
};

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role cannot change this case.";
    if (e.status === 404) return "This case is no longer there.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

function customerList(payload: unknown): Customer[] {
  if (Array.isArray(payload)) return payload as Customer[];
  const inner = (payload as Record<string, unknown>)?.customers;
  return Array.isArray(inner) ? (inner as Customer[]) : [];
}

export default function StaffCasesScreen() {
  const navigation = useNavigation<any>();
  const [filter, setFilter] = useState("board");
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<CaseRow | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);

  const load = useCallback(
    async (which = filter) => {
      setError(null);
      const status = FILTERS.find((f) => f.key === which)?.status;
      try {
        const [rows, people] = await Promise.all([
          staff.listCases(status) as Promise<CaseRow[]>,
          staff.customers().catch(() => [] as Customer[]),
        ]);
        setCases(Array.isArray(rows) ? rows : []);
        setCustomers(customerList(people));
      } catch (e) {
        setError(explain(e, "Could not load the cases board."));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filter]
  );

  useFocusEffect(
    useCallback(() => {
      load(filter);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter])
  );

  const ownerOf = useCallback(
    (row: CaseRow) =>
      customers.find((c) => c.id === row.customer_id)?.full_name ?? "An owner",
    [customers]
  );

  const grouped = useMemo(() => {
    const order = ["open", "in_progress", "resolved", "closed"];
    return order
      .map((status) => ({ status, items: cases.filter((c) => c.status === status) }))
      .filter((g) => g.items.length > 0);
  }, [cases]);

  const move = async (row: CaseRow, status: string) => {
    setSaving(true);
    setBlocked(null);
    try {
      await staff.updateCase(row.id, status, note.trim() || undefined);
      setNote("");
      setSelected(null);
      await load(filter);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Not a code on screen: the rule, in words.
        setBlocked(
          "Only the owner's confirmation closes a case. Leave it as fixed — the owner is asked to confirm, and 48 hours after the case was raised the follow-up lets you close it yourself."
        );
      } else {
        Alert.alert("Could not update the case", explain(e, "Please try again."));
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmMove = (row: CaseRow, status: string, label: string) => {
    if (status === "closed") {
      Alert.alert(
        "Close this case?",
        "Closing tells the owner the matter is finished, and any promotions held for them resume.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Close it", onPress: () => move(row, status) },
        ]
      );
      return;
    }
    move(row, status);
  };

  const activeLabel = FILTERS.find((f) => f.key === filter)?.label ?? "";

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Cases board</Text>
          <Text style={styles.subtitle}>
            {loading ? "Counting…" : `${cases.length} ${activeLabel.toLowerCase()}`} · a complaint
            pauses every promotion for that owner
          </Text>
        </View>
        <Ionicons name="albums-outline" size={22} color={colors.orange} />
      </View>

      <ServerBanner />

      <View style={styles.filterRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {FILTERS.map((f) => (
            <TouchableOpacity
              key={f.key}
              onPress={() => {
                setFilter(f.key);
                setLoading(true);
              }}
              style={[styles.chip, filter === f.key && styles.chipOn]}
            >
              <Text style={[styles.chipText, filter === f.key && styles.chipTextOn]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(filter);
            }}
            tintColor={colors.teal}
          />
        }
      >
        {loading ? (
          <Card>
            <Text style={styles.muted}>Loading the board…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when idle and can take a minute to wake.
            </Text>
          </Card>
        ) : error ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>{error}</Text>
            <TouchableOpacity onPress={() => load(filter)} style={styles.retry}>
              <Ionicons name="refresh" size={14} color={colors.teal} />
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : cases.length === 0 ? (
          <Card>
            <Text style={styles.muted}>
              {filter === "board"
                ? "Nothing needs work. No owner is waiting on a fix."
                : "No case sits in this state."}
            </Text>
          </Card>
        ) : (
          grouped.map((group) => (
            <View key={group.status} style={{ gap: spacing.sm }}>
              <Text style={styles.sectionLabel}>
                {STATUS_WORD[group.status] ?? fmtLabel(group.status)} · {group.items.length}
              </Text>
              {group.items.map((row) => (
                <TouchableOpacity
                  key={row.id}
                  activeOpacity={0.85}
                  onPress={() => {
                    setSelected(row);
                    setNote("");
                    setBlocked(null);
                  }}
                >
                  <Card variant={row.priority === "urgent" ? "danger" : "default"} style={{ gap: 6 }}>
                    <View style={styles.row}>
                      <Text style={[styles.cardTitle, { flex: 1 }]}>{row.title}</Text>
                      <View
                        style={[
                          styles.tag,
                          { backgroundColor: `${PRIORITY_TONE[row.priority] ?? colors.blue}22` },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tagText,
                            { color: PRIORITY_TONE[row.priority] ?? colors.blue },
                          ]}
                        >
                          {fmtLabel(row.priority)}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.muted}>
                      {ownerOf(row)} · {fmtLabel(row.case_type, "Case")} · raised{" "}
                      {fmtRelative(row.created_at)}
                    </Text>
                    {row.status === "resolved" ? (
                      <Text style={styles.footnote}>
                        {row.owner_confirmed_at
                          ? `The owner confirmed the fix on ${fmtDate(row.owner_confirmed_at)}.`
                          : "Waiting on the owner to confirm the fix."}
                      </Text>
                    ) : null}
                  </Card>
                </TouchableOpacity>
              ))}
            </View>
          ))
        )}

        <Text style={styles.footnote}>
          Staff move a case as far as fixed. The owner's confirmation closes it, and promotions
          for that owner resume at the same moment.
        </Text>
      </ScrollView>

      {/* ------------------------------------------------------ one case */}
      <Modal
        visible={!!selected}
        animationType="slide"
        transparent
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <ScrollView contentContainerStyle={{ gap: spacing.sm }}>
              {selected ? (
                <>
                  <View style={styles.row}>
                    <Text style={[styles.sheetTitle, { flex: 1 }]}>{selected.title}</Text>
                    <TouchableOpacity onPress={() => setSelected(null)} hitSlop={8}>
                      <Ionicons name="close" size={22} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.muted}>
                    {ownerOf(selected)} · {fmtLabel(selected.case_type, "Case")} ·{" "}
                    {STATUS_WORD[selected.status] ?? fmtLabel(selected.status)}
                  </Text>
                  <Text style={styles.footnote}>
                    Raised {fmtDate(selected.created_at)} ({fmtRelative(selected.created_at)})
                  </Text>

                  {selected.description ? (
                    <Card>
                      <Text style={styles.muted}>{selected.description}</Text>
                    </Card>
                  ) : null}

                  {selected.status === "resolved" ? (
                    <Card variant="highlight">
                      <Text style={styles.cardTitle}>It stays open until the owner agrees</Text>
                      <Text style={styles.muted}>
                        {selected.owner_confirmed_at
                          ? `The owner confirmed the fix on ${fmtDate(selected.owner_confirmed_at)}, so you can close it now.`
                          : "The owner has been asked to confirm the fix. Until they do — or until the 48-hour follow-up comes due — closing it is blocked."}
                      </Text>
                    </Card>
                  ) : null}

                  {blocked ? (
                    <Card variant="danger">
                      <Text style={styles.muted}>{blocked}</Text>
                    </Card>
                  ) : null}

                  <Text style={styles.sectionLabel}>Add a note</Text>
                  <TextInput
                    style={styles.noteInput}
                    value={note}
                    onChangeText={setNote}
                    placeholder="What you did, or what you are waiting on"
                    placeholderTextColor={colors.textFaint}
                    multiline
                  />

                  {(NEXT_STEPS[selected.status] ?? []).map((step) => (
                    <TouchableOpacity
                      key={step.status}
                      disabled={saving}
                      style={styles.moveBtn}
                      onPress={() => confirmMove(selected, step.status, step.label)}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color="#000" />
                      ) : (
                        <Text style={styles.moveBtnText}>{step.label}</Text>
                      )}
                    </TouchableOpacity>
                  ))}

                  {note.trim() && (NEXT_STEPS[selected.status] ?? []).length === 0 ? (
                    <TouchableOpacity
                      disabled={saving}
                      style={styles.moveBtn}
                      onPress={() => move(selected, selected.status)}
                    >
                      <Text style={styles.moveBtnText}>Save the note</Text>
                    </TouchableOpacity>
                  ) : null}

                  {selected.customer_id ? (
                    <TouchableOpacity
                      style={styles.ghostBtn}
                      onPress={() => {
                        const id = selected.customer_id;
                        setSelected(null);
                        navigation.navigate("Owner360", { customerId: id });
                      }}
                    >
                      <Ionicons name="person-circle-outline" size={16} color={colors.teal} />
                      <Text style={styles.ghostBtnText}>Open this owner's record</Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              ) : null}
            </ScrollView>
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
  subtitle: { ...typography.caption, marginTop: 2, lineHeight: 15 },
  filterRow: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  chipOn: { backgroundColor: `${colors.teal}1f`, borderColor: `${colors.teal}66` },
  chipText: { ...typography.small, fontWeight: "600" },
  chipTextOn: { color: colors.teal },

  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  sectionLabel: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.full },
  tagText: { fontSize: 10, fontWeight: "700" },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "86%",
    backgroundColor: colors.midnight,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    paddingBottom: spacing.lg,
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
  ghostBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10 },
  ghostBtnText: { color: colors.teal, fontSize: 13, fontWeight: "600" },
});
