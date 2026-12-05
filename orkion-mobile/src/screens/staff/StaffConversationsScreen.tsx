/**
 * Conversations — the threads, and the hand-off to a person.
 *
 * The list is the owner's name, the last thing said trimmed to a line, a quiet
 * unread badge and the case chip when a case sits behind the thread. Opening a
 * row shows the whole thread oldest first, who said what — ORKION, the owner,
 * or a named advisor — and lets an advisor take it over, reply in their own
 * name, and hand it back.
 *
 * Two rules the backend enforces and this screen makes visible:
 *   - replying takes the thread over if nobody holds it, so the AI and a person
 *     never answer the same owner at once;
 *   - taking over a thread somebody else holds fails with a 409, and that
 *     reads as "Priya is already on this thread", never as a status code.
 */
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, staff } from "@/api";
import type { StaffIdentity } from "@/api";
// `src/api/index.ts` exposes no call for a thread's messages, so this screen
// reads that one endpoint through the shared client directly. Reported back so
// it can move into the API layer, which owns every other call here.
import request from "@/api/client";
import Card from "@/components/Card";
import ServerBanner from "@/components/ServerBanner";
import { fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */

interface ThreadMessage {
  id: string;
  role: "owner" | "ai" | "staff" | string;
  content: string;
  channel?: string | null;
  sender_name?: string | null;
  decision_id?: string | null;
  created_at: string | null;
}

interface ThreadRow {
  id: string;
  customer_id: string;
  owner_name?: string | null;
  status?: string | null;
  last_message?: ThreadMessage | null;
  message_count?: number;
  unread?: number;
  held?: boolean;
  held_by?: { id: string; name: string | null } | null;
  held_at?: string | null;
  case?: {
    id: string;
    case_type?: string | null;
    status?: string | null;
    priority?: string | null;
    title?: string | null;
  } | null;
  updated_at?: string | null;
}

const TAKE_OVER_ROLES = ["service_advisor", "bdc_agent", "service_manager", "dealer_admin"];

function rows(payload: unknown): ThreadRow[] {
  if (Array.isArray(payload)) return payload as ThreadRow[];
  const inner = (payload as Record<string, unknown>)?.conversations;
  return Array.isArray(inner) ? (inner as ThreadRow[]) : [];
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role cannot do this.";
    if (e.status === 404) return "Nothing here yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

function who(message: ThreadMessage): string {
  if (message.role === "owner") return "The owner";
  if (message.role === "staff") return message.sender_name || "An advisor";
  return "ORKION";
}

export default function StaffConversationsScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const params = (route.params ?? {}) as {
    initialFilter?: "held" | "all";
    openConversationId?: string;
  };

  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [filter, setFilter] = useState<"held" | "all">(params.initialFilter ?? "all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [openId, setOpenId] = useState<string | null>(params.openConversationId ?? null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<ScrollView | null>(null);
  const consumed = useRef<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [identity, payload] = await Promise.all([
        staff.me().catch(() => null),
        staff.conversations(),
      ]);
      if (identity) setMe(identity);
      setThreads(rows(payload));
    } catch (e) {
      setError(explain(e, "Could not load the conversations."));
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

  const loadThread = useCallback(async (conversationId: string) => {
    setThreadLoading(true);
    setThreadError(null);
    try {
      const payload = await request<ThreadMessage[]>(
        `/api/v1/ai/conversations/${conversationId}/messages`,
        "staff"
      );
      setMessages(Array.isArray(payload) ? payload : []);
    } catch (e) {
      setThreadError(explain(e, "Could not load this thread."));
    } finally {
      setThreadLoading(false);
    }
  }, []);

  const open = useCallback(
    (conversationId: string) => {
      setOpenId(conversationId);
      setDraft("");
      setMessages([]);
      loadThread(conversationId);
    },
    [loadThread]
  );

  // A row tapped on the dashboard, or on a task, arrives as a route param. It
  // is opened once: closing the thread has to leave the list, not spring back.
  useFocusEffect(
    useCallback(() => {
      const wanted = params.openConversationId;
      if (wanted && consumed.current !== wanted) {
        consumed.current = wanted;
        open(wanted);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [params.openConversationId])
  );

  const visible = useMemo(
    () => (filter === "held" ? threads.filter((t) => t.held) : threads),
    [threads, filter]
  );
  const heldCount = useMemo(() => threads.filter((t) => t.held).length, [threads]);

  const current = useMemo(
    () => threads.find((t) => t.id === openId) ?? null,
    [threads, openId]
  );

  const canTakeOver = !!me && TAKE_OVER_ROLES.includes(me.role);
  const heldByMe = !!current?.held && !!me && current?.held_by?.id === me.id;

  const refreshAfterAction = useCallback(
    async (conversationId: string) => {
      await Promise.all([load(), loadThread(conversationId)]);
    },
    [load, loadThread]
  );

  const send = async () => {
    const content = draft.trim();
    if (!content || !openId) return;
    setSending(true);
    try {
      await staff.replyInThread(openId, content);
      setDraft("");
      await refreshAfterAction(openId);
      setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 120);
    } catch (e) {
      Alert.alert("The reply did not go", explain(e, "Please try again."));
    } finally {
      setSending(false);
    }
  };

  const takeOver = (thread: ThreadRow) => {
    const act = async () => {
      setBusy(true);
      try {
        await staff.takeOver(thread.id);
        await refreshAfterAction(thread.id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const holder = thread.held_by?.name;
          Alert.alert(
            "Someone else has this thread",
            holder ? `${holder} is already on this thread.` : e.message
          );
        } else {
          Alert.alert("Could not take the thread over", explain(e, "Please try again."));
        }
      } finally {
        setBusy(false);
      }
    };

    if (thread.held && !heldByMe) {
      Alert.alert(
        "Take this thread over?",
        `${thread.held_by?.name ?? "Another advisor"} is on this thread. Taking it over moves the owner's chat to you.`,
        [
          { text: "Leave it", style: "cancel" },
          { text: "Take it over", onPress: act },
        ]
      );
      return;
    }
    Alert.alert(
      "Take this thread over?",
      "ORKION stops replying to this owner until you hand the thread back.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Take it over", onPress: act },
      ]
    );
  };

  const handBack = (thread: ThreadRow) => {
    Alert.alert(
      "Hand this thread back?",
      "ORKION answers this owner again from the next message.",
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Hand back",
          onPress: async () => {
            setBusy(true);
            try {
              await staff.handBack(thread.id);
              await refreshAfterAction(thread.id);
            } catch (e) {
              Alert.alert("Could not hand it back", explain(e, "Please try again."));
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  /* ----------------------------------------------------------- one thread */

  if (openId && current) {
    return (
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.topBar}>
          <TouchableOpacity onPress={() => setOpenId(null)} hitSlop={8} style={{ width: 32 }}>
            <Ionicons name="arrow-back" size={22} color={colors.textMuted} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              {current.owner_name ?? "This owner"}
            </Text>
            <Text style={styles.subtitle}>
              {current.held
                ? heldByMe
                  ? "You are on this thread"
                  : `${current.held_by?.name ?? "An advisor"} is on this thread`
                : "ORKION is answering"}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => navigation.navigate("Owner360", { customerId: current.customer_id })}
            hitSlop={8}
          >
            <Ionicons name="person-circle-outline" size={24} color={colors.teal} />
          </TouchableOpacity>
        </View>

        <ServerBanner />

        <ScrollView
          ref={(r) => {
            scroller.current = r;
          }}
          contentContainerStyle={styles.threadContent}
          onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}
        >
          {current.case ? (
            <Card variant="highlight" style={styles.caseChipCard}>
              <Text style={styles.cardTitle}>{current.case.title ?? "A case is open"}</Text>
              <Text style={styles.muted}>
                {fmtLabel(current.case.case_type)} · {fmtLabel(current.case.status)}
                {current.case.priority ? ` · ${fmtLabel(current.case.priority)} priority` : ""}
              </Text>
            </Card>
          ) : null}

          {threadLoading ? (
            <Card>
              <Text style={styles.muted}>Loading the thread…</Text>
              <Text style={styles.footnote}>
                The demo server can take a minute to wake after a quiet spell.
              </Text>
            </Card>
          ) : threadError ? (
            <Card variant="danger">
              <Text style={styles.cardTitle}>{threadError}</Text>
              <TouchableOpacity onPress={() => loadThread(current.id)} style={styles.retry}>
                <Ionicons name="refresh" size={14} color={colors.teal} />
                <Text style={styles.retryText}>Try again</Text>
              </TouchableOpacity>
            </Card>
          ) : messages.length === 0 ? (
            <Card>
              <Text style={styles.muted}>Nothing has been said in this thread yet.</Text>
            </Card>
          ) : (
            messages.map((message) => (
              <View
                key={message.id}
                style={[
                  styles.bubble,
                  message.role === "owner" ? styles.bubbleOwner : styles.bubbleUs,
                ]}
              >
                <Text style={styles.bubbleWho}>
                  {who(message)}
                  {message.created_at ? ` · ${fmtRelative(message.created_at)}` : ""}
                </Text>
                <Text style={styles.bubbleBody}>{message.content}</Text>
              </View>
            ))
          )}
        </ScrollView>

        <View style={styles.composerWrap}>
          <View style={styles.actionRow}>
            {canTakeOver ? (
              current.held && heldByMe ? (
                <TouchableOpacity
                  style={styles.pillAction}
                  disabled={busy}
                  onPress={() => handBack(current)}
                >
                  <Ionicons name="return-up-back-outline" size={14} color={colors.teal} />
                  <Text style={styles.pillActionText}>Hand back to ORKION</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.pillAction}
                  disabled={busy}
                  onPress={() => takeOver(current)}
                >
                  <Ionicons name="hand-left-outline" size={14} color={colors.teal} />
                  <Text style={styles.pillActionText}>Take over</Text>
                </TouchableOpacity>
              )
            ) : (
              <Text style={styles.footnote}>Your role cannot take a thread over.</Text>
            )}
            {busy ? <ActivityIndicator size="small" color={colors.teal} /> : null}
          </View>

          {canTakeOver ? (
            <>
              <View style={styles.composer}>
                <TextInput
                  style={styles.composerInput}
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Write to the owner…"
                  placeholderTextColor={colors.textFaint}
                  multiline
                />
                <TouchableOpacity
                  onPress={send}
                  disabled={sending || draft.trim().length === 0}
                  style={[
                    styles.sendBtn,
                    (sending || draft.trim().length === 0) && styles.sendBtnOff,
                  ]}
                >
                  {sending ? (
                    <ActivityIndicator size="small" color="#000" />
                  ) : (
                    <Ionicons name="send" size={16} color="#000" />
                  )}
                </TouchableOpacity>
              </View>
              {!current.held ? (
                <Text style={styles.footnote}>
                  Replying puts you on this thread, so ORKION stops answering this owner.
                </Text>
              ) : null}
            </>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    );
  }

  /* ------------------------------------------------------------- the list */

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Conversations</Text>
          <Text style={styles.subtitle}>
            {heldCount} waiting on a person · {threads.length} in all
          </Text>
        </View>
        <Ionicons name="chatbubbles-outline" size={22} color={colors.teal} />
      </View>

      <ServerBanner />

      <View style={styles.filterRow}>
        {([
          { key: "held" as const, label: `Held · ${heldCount}` },
          { key: "all" as const, label: `All · ${threads.length}` },
        ]).map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setFilter(chip.key)}
            style={[styles.chip, filter === chip.key && styles.chipOn]}
          >
            <Text style={[styles.chipText, filter === chip.key && styles.chipTextOn]}>
              {chip.label}
            </Text>
          </TouchableOpacity>
        ))}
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
            <Text style={styles.muted}>Loading the threads…</Text>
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
              {filter === "held"
                ? "No thread is waiting on a person."
                : "No owner has written yet."}
            </Text>
          </Card>
        ) : (
          visible.map((thread) => (
            <TouchableOpacity key={thread.id} activeOpacity={0.85} onPress={() => open(thread.id)}>
              <Card style={styles.threadCard}>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{thread.owner_name ?? "This owner"}</Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {thread.last_message
                        ? `${who(thread.last_message)}: ${thread.last_message.content}`
                        : "Nothing said yet"}
                    </Text>
                  </View>
                  {thread.unread ? (
                    <View style={styles.unread}>
                      <Text style={styles.unreadText}>{thread.unread}</Text>
                    </View>
                  ) : null}
                  <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                </View>
                <View style={styles.tagRow}>
                  {thread.held ? (
                    <View style={[styles.tag, { backgroundColor: `${colors.teal}22` }]}>
                      <Text style={[styles.tagText, { color: colors.teal }]}>
                        {thread.held_by?.name
                          ? `${thread.held_by.name} is on it`
                          : "A person is on it"}
                      </Text>
                    </View>
                  ) : (
                    <View style={[styles.tag, { backgroundColor: "rgba(255,255,255,0.06)" }]}>
                      <Text style={[styles.tagText, { color: colors.textMuted }]}>
                        ORKION is answering
                      </Text>
                    </View>
                  )}
                  {thread.case ? (
                    <View style={[styles.tag, { backgroundColor: `${colors.orange}22` }]}>
                      <Text style={[styles.tagText, { color: colors.orange }]}>
                        {fmtLabel(thread.case.case_type)} · {fmtLabel(thread.case.status)}
                      </Text>
                    </View>
                  ) : null}
                  {thread.updated_at ? (
                    <Text style={styles.footnote}>{fmtRelative(thread.updated_at)}</Text>
                  ) : null}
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
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },

  filterRow: { flexDirection: "row", gap: spacing.sm, padding: spacing.md, paddingBottom: 0 },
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

  threadCard: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 17 },
  footnote: { ...typography.caption, lineHeight: 16 },
  tagRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full },
  tagText: { fontSize: 10, fontWeight: "700" },
  unread: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}2a`,
    alignItems: "center",
  },
  unreadText: { color: colors.teal, fontSize: 11, fontWeight: "700" },

  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  threadContent: { padding: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
  caseChipCard: { gap: 2 },
  bubble: {
    maxWidth: "88%",
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  bubbleOwner: { alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.06)" },
  bubbleUs: { alignSelf: "flex-end", backgroundColor: `${colors.teal}14`, borderColor: `${colors.teal}33` },
  bubbleWho: { ...typography.caption, marginBottom: 3 },
  bubbleBody: { ...typography.body, lineHeight: 19 },

  composerWrap: {
    padding: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
    backgroundColor: colors.navBg,
    gap: spacing.sm,
  },
  actionRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  pillAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillActionText: { color: colors.teal, fontSize: 12, fontWeight: "600" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  composerInput: {
    flex: 1,
    maxHeight: 110,
    minHeight: 42,
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.lg,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.teal,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnOff: { opacity: 0.4 },
});
