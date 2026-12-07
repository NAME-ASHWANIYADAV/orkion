/**
 * The owner's one thread with the dealer.
 *
 * What the audit found, and what this screen now does about it:
 *
 * - The thread was built from a newest-first list that the screen reversed, so
 *   questions and answers drifted apart. The history endpoint answers oldest
 *   first now, and this renders it in that order.
 * - Answers quoted figures with nothing behind them. Every AI reply carries
 *   `citations`, shown under the bubble, and "Why this answer?" reads back the
 *   reason log the engine wrote — plain sentences only, never rule ids.
 * - "Talk to a person" opened a complaint, which quietly paused the owner's
 *   offers. It calls the hand-off endpoint now, which files a hand-off instead.
 * - A staff reply never arrived unless the owner closed and reopened the app.
 *   While a person holds the thread the screen polls for their reply, and stops
 *   the moment the screen loses focus.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { ApiError, chat, privacy } from "@/api";
import CitationRow, { citationsFromFacts } from "@/components/CitationRow";
import type { Citation } from "@/components/CitationRow";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { useI18n } from "@/i18n";
import { fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */

/**
 * The chat endpoints carry more than `src/api/index.ts` describes today — who
 * holds the thread, the hand-off it opened, the citations behind an answer.
 * These are the shapes the backend actually sends, read through a cast until
 * the API layer catches up.
 */
interface HeldBy {
  id: string;
  name: string | null;
}

interface RawMessage {
  id: string;
  role: string;
  content: string;
  sender_name?: string | null;
  decision_id?: string | null;
  created_at?: string | null;
}

interface HistoryResponse {
  conversation_id: string | null;
  held: boolean;
  held_by: HeldBy | null;
  held_at: string | null;
  messages: RawMessage[];
}

interface Handoff {
  case_id: string;
  case_type: string;
  case_created: boolean;
  task_id: string;
  task_type: string;
  assigned_role: string;
  priority: string;
  reason: string;
  summary: string;
}

interface SendResponse {
  conversation_id: string;
  held: boolean;
  held_by: HeldBy | null;
  message_id: string | null;
  reply: string | null;
  reply_message_id: string | null;
  decision_id: string | null;
  citations?: Citation[] | null;
  handed_off: boolean;
  handoff: Handoff | null;
  quick_replies?: string[] | null;
  created_at: string | null;
}

interface HandoffResponse {
  conversation_id: string;
  reply: string | null;
  reply_message_id: string | null;
  decision_id: string | null;
  handoff: Handoff | null;
  created_at: string | null;
}

type Role = "owner" | "ai" | "staff";

interface MessageRow {
  id: string;
  role: Role;
  content: string;
  senderName: string | null;
  decisionId: string | null;
  createdAt: string | null;
  citations: Citation[];
}

/** An owner message that has left the composer but not yet reached the server. */
interface OutboxRow {
  id: string;
  text: string;
  status: "sending" | "failed";
}

interface WhySheet {
  messageId: string;
  loading: boolean;
  error: string | null;
  summary: string | null;
  reasons: string[];
}

/* ----------------------------------------------------------------- helpers */

const QUESTION_CHIPS = [
  "When is my next service?",
  "What's left on my warranty?",
  "Any offers for me?",
];

interface Chip {
  label: string;
  kind: "ask" | "book" | "later" | "person";
  onPress: () => void;
}

/** How often to look for an advisor's reply while a person holds the thread. */
const POLL_MS = 8000;

function toRole(role: string): Role {
  if (role === "owner" || role === "user") return "owner";
  if (role === "staff") return "staff";
  return "ai";
}

function toRow(message: RawMessage, citations: Citation[] = []): MessageRow {
  return {
    id: message.id,
    role: toRole(message.role),
    content: message.content,
    senderName: message.sender_name ?? null,
    decisionId: message.decision_id ?? null,
    createdAt: message.created_at ?? null,
    citations,
  };
}

/** "9:04 am" from an ISO stamp, and nothing at all when there is no stamp. */
function timeOf(iso: string | null): string {
  if (!iso || iso.length < 16) return "";
  return fmtTime(iso.slice(11, 19), "");
}

/** Who is picking a hand-off up, in the words an owner would use. */
function handoffWho(handoff: Handoff, heldBy: HeldBy | null): string {
  if (heldBy?.name) return heldBy.name;
  return handoff.assigned_role === "service_manager"
    ? "A service manager"
    : "A service advisor";
}

function handoffHow(handoff: Handoff): string {
  const where =
    handoff.task_type === "call" ? "They will call you" : "They will reply right here";
  return `${where}, and they can already see your car's history and this chat — so you will not have to repeat yourself.`;
}

/* ------------------------------------------------------------------ screen */

export default function ChatScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();

  const [rows, setRows] = useState<MessageRow[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [held, setHeld] = useState(false);
  const [heldBy, setHeldBy] = useState<HeldBy | null>(null);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [askingForPerson, setAskingForPerson] = useState(false);
  /** What the last reply offered. Empty until the owner has said something. */
  const [quickReplies, setQuickReplies] = useState<string[]>([]);
  const [why, setWhy] = useState<WhySheet | null>(null);

  const listRef = useRef<FlatList<MessageRow>>(null);
  /** Polling reads these, so the interval is not re-armed on every keystroke. */
  const heldRef = useRef(false);
  const loadingRef = useRef(false);

  useEffect(() => {
    heldRef.current = held;
  }, [held]);

  const scrollToEnd = useCallback(() => {
    // A frame after the rows land, or the list measures its old height.
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
  }, []);

  /* -------------------------------------------------------------- loading */

  const load = useCallback(async (mode: "first" | "quiet") => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (mode === "first") {
      setLoading(true);
      setError(null);
    }
    try {
      // Older builds of the server answered with a bare array.
      const raw = (await chat.history()) as unknown as HistoryResponse | RawMessage[];
      const payload: HistoryResponse = Array.isArray(raw)
        ? { conversation_id: null, held: false, held_by: null, held_at: null, messages: raw }
        : raw;

      setHeld(Boolean(payload.held));
      setHeldBy(payload.held_by ?? null);
      setRows((previous) => {
        // The thread endpoint does not carry citations, so the ones learned in
        // this session are carried across the refresh instead of dropped.
        const known = new Map(previous.map((row) => [row.id, row.citations]));
        return (payload.messages ?? []).map((message) =>
          toRow(message, known.get(message.id) ?? [])
        );
      });
      setError(null);
    } catch (e) {
      // No thread yet is an empty screen, not a failure to shout about.
      if (e instanceof ApiError && e.status === 404) {
        setRows([]);
        setError(null);
      } else if (mode === "first") {
        setError(e instanceof Error ? e.message : "We could not open your chat just now.");
      }
    } finally {
      loadingRef.current = false;
      if (mode === "first") setLoading(false);
    }
  }, []);

  useEffect(() => {
    load("first").then(scrollToEnd);
  }, [load, scrollToEnd]);

  /** While a person has the thread, their reply should simply appear. */
  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => {
        if (heldRef.current) load("quiet");
      }, POLL_MS);
      return () => clearInterval(timer);
    }, [load])
  );

  /* -------------------------------------------------------------- sending */

  const deliver = useCallback(
    async (text: string, outboxId: string) => {
      try {
        const res = (await chat.send(text)) as unknown as SendResponse;
        setOutbox((previous) => previous.filter((row) => row.id !== outboxId));

        const confirmed: MessageRow[] = [
          {
            id: res.message_id ?? outboxId,
            role: "owner",
            content: text,
            senderName: null,
            decisionId: null,
            createdAt: res.created_at ?? null,
            citations: [],
          },
        ];
        // A held thread comes back with no reply: a person is writing instead.
        if (res.reply) {
          confirmed.push({
            id: res.reply_message_id ?? `${outboxId}-reply`,
            role: "ai",
            content: res.reply,
            senderName: "ORKION",
            decisionId: res.decision_id ?? null,
            createdAt: res.created_at ?? null,
            citations: res.citations ?? [],
          });
        }
        setRows((previous) => [...previous, ...confirmed]);
        setQuickReplies(res.quick_replies ?? []);
        setHeld(Boolean(res.held));
        setHeldBy(res.held_by ?? null);
        if (res.handed_off && res.handoff) setHandoff(res.handoff);
        scrollToEnd();
      } catch {
        // The message is kept and marked, never dropped.
        setOutbox((previous) =>
          previous.map((row) =>
            row.id === outboxId ? { ...row, status: "failed" as const } : row
          )
        );
      }
    },
    [scrollToEnd]
  );

  const send = useCallback(
    (text: string) => {
      const body = text.trim();
      if (!body) return;
      const id = `local-${Date.now()}-${Math.round(Math.random() * 1000)}`;
      setOutbox((previous) => [...previous, { id, text: body, status: "sending" }]);
      setNotice(null);
      scrollToEnd();
      deliver(body, id);
    },
    [deliver, scrollToEnd]
  );

  const retry = useCallback(
    (row: OutboxRow) => {
      setOutbox((previous) =>
        previous.map((item) =>
          item.id === row.id ? { ...item, status: "sending" as const } : item
        )
      );
      deliver(row.text, row.id);
    },
    [deliver]
  );

  const onSendPress = useCallback(() => {
    const body = input.trim();
    if (!body) return;
    setInput("");
    send(body);
  }, [input, send]);

  /* ------------------------------------------------------------- the chips */

  /** The row under the thread.
   *
   * Before the owner has said anything there is nothing to reply to, so it
   * holds the three questions people actually open the chat to ask. After a
   * reply it holds what the server offered — Book, Another time, Not now and
   * Talk to a person — and every one of them does something: Book opens the
   * service flow, the two "later" chips tell the server so in the thread, and
   * Talk to a person hands off. None of them just fill the text box.
   */
  const chips = useMemo<Chip[]>(() => {
    if (!quickReplies.length) {
      return [
        ...QUESTION_CHIPS.map((question) => ({
          label: question,
          kind: "ask" as const,
          onPress: () => send(question),
        })),
        { label: t("chat.person"), kind: "person" as const, onPress: () => {} },
      ];
    }
    return quickReplies.map((label) => {
      const key = label.toLowerCase();
      if (key === "book") {
        return {
          label,
          kind: "book" as const,
          onPress: () => navigation.navigate("Service" as never),
        };
      }
      if (key === "talk to a person") {
        return { label, kind: "person" as const, onPress: () => {} };
      }
      return { label, kind: "later" as const, onPress: () => send(label) };
    });
  }, [quickReplies, send, navigation, t]);

  /* ------------------------------------------------------ talk to a person */

  const askForPerson = useCallback(async () => {
    if (askingForPerson) return;
    setAskingForPerson(true);
    setNotice(null);
    try {
      const res = (await chat.handOff(
        "The owner asked to speak to a person from the chat."
      )) as unknown as HandoffResponse;
      const reply = res.reply;
      if (reply) {
        setRows((previous) => [
          ...previous,
          {
            id: res.reply_message_id ?? `handoff-${Date.now()}`,
            role: "ai",
            content: reply,
            senderName: "ORKION",
            decisionId: res.decision_id ?? null,
            createdAt: res.created_at ?? null,
            citations: [],
          },
        ]);
      }
      if (res.handoff) setHandoff(res.handoff);
      scrollToEnd();
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "We could not reach an advisor just now. Please try again."
      );
    } finally {
      setAskingForPerson(false);
    }
  }, [askingForPerson, scrollToEnd]);

  /* ------------------------------------------------------ why this answer? */

  const openWhy = useCallback(async (row: MessageRow) => {
    if (!row.decisionId) return;
    setWhy({ messageId: row.id, loading: true, error: null, summary: null, reasons: [] });
    try {
      const detail = await privacy.why(row.decisionId);
      setWhy({
        messageId: row.id,
        loading: false,
        error: null,
        summary: detail.summary ?? null,
        reasons: detail.reasons ?? [],
      });
      // The reason log also holds the citations, so the sources come back even
      // for answers that arrived before the app was last closed.
      const recovered = citationsFromFacts(detail.facts);
      if (recovered.length > 0) {
        setRows((previous) =>
          previous.map((item) =>
            item.id === row.id && item.citations.length === 0
              ? { ...item, citations: recovered }
              : item
          )
        );
      }
    } catch {
      setWhy({
        messageId: row.id,
        loading: false,
        error: "We could not read the reason just now.",
        summary: null,
        reasons: [],
      });
    }
  }, []);

  /* --------------------------------------------------------------- render */

  const heldTitle = heldBy?.name ? `${heldBy.name} is on this chat` : t("chat.advisorHere");
  const whyRow = rows.find((item) => item.id === why?.messageId) ?? null;

  const listEmpty = useMemo(() => {
    if (loading || error) return null;
    return (
      <View style={styles.empty}>
        <Ionicons name="chatbubble-ellipses-outline" size={38} color={colors.textFaint} />
        <Text style={styles.emptyTitle}>{t("chat.askTitle")}</Text>
        <Text style={styles.emptyBody}>
          Your service dates, what the warranty still covers, your last bill — and a
          person whenever you would rather speak to one.
        </Text>
      </View>
    );
  }, [loading, error]);

  const renderMessage = ({ item }: { item: MessageRow }) => {
    const mine = item.role === "owner";
    const fromPerson = item.role === "staff";
    const stamp = timeOf(item.createdAt);

    return (
      <View style={[styles.messageWrap, mine ? styles.alignEnd : styles.alignStart]}>
        {fromPerson ? (
          <Text style={styles.senderName}>
            {item.senderName ?? "Your advisor"} · from your dealer
          </Text>
        ) : null}

        <View style={styles.bubbleRow}>
          {item.role === "ai" ? (
            <View style={styles.aiAvatar}>
              <Text style={styles.aiAvatarText}>AI</Text>
            </View>
          ) : null}
          {fromPerson ? (
            <View style={styles.personAvatar}>
              <Ionicons name="person" size={12} color={colors.amber} />
            </View>
          ) : null}
          <View
            style={[
              styles.bubble,
              mine ? styles.bubbleMine : fromPerson ? styles.bubblePerson : styles.bubbleAi,
            ]}
          >
            <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>
              {item.content}
            </Text>
            {stamp ? <Text style={[styles.stamp, mine && styles.stampMine]}>{stamp}</Text> : null}
          </View>
        </View>

        {mine ? null : (
          <View style={styles.underBubble}>
            <CitationRow citations={item.citations} />
            {item.decisionId ? (
              <TouchableOpacity
                onPress={() => openWhy(item)}
                style={styles.whyButton}
                accessibilityRole="button"
                accessibilityLabel={t("chat.why")}
                hitSlop={8}
              >
                <Ionicons name="help-circle-outline" size={13} color={colors.textMuted} />
                <Text style={styles.whyText}>{t("chat.why")}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      </View>
    );
  };

  const footer = (
    <View>
      {handoff ? (
        <View style={styles.handoffCard}>
          <View style={styles.handoffHead}>
            <Ionicons name="person-circle-outline" size={18} color={colors.amber} />
            <Text style={styles.handoffTitle}>
              {handoffWho(handoff, heldBy)} is picking this up
            </Text>
          </View>
          <Text style={styles.handoffBody}>{handoffHow(handoff)}</Text>
          <TouchableOpacity
            onPress={() => navigation.navigate("CaseDetail", { caseId: handoff.case_id })}
            style={styles.handoffButton}
            accessibilityRole="button"
            accessibilityLabel="Open the case this chat opened"
          >
            <Text style={styles.handoffButtonText}>{t("chat.openCase")}</Text>
            <Ionicons name="arrow-forward" size={14} color={colors.amber} />
          </TouchableOpacity>
        </View>
      ) : null}

      {outbox.map((row) => (
        <View key={row.id} style={[styles.messageWrap, styles.alignEnd]}>
          <View style={styles.bubbleRow}>
            <View
              style={[
                styles.bubble,
                styles.bubbleMine,
                row.status === "failed" && styles.bubbleFailed,
              ]}
            >
              <Text style={[styles.bubbleText, styles.bubbleTextMine]}>{row.text}</Text>
              <Text style={[styles.stamp, styles.stampMine]}>
                {row.status === "failed" ? "Not sent" : "sending…"}
              </Text>
            </View>
          </View>
          {row.status === "failed" ? (
            <TouchableOpacity
              onPress={() => retry(row)}
              style={styles.retryRow}
              accessibilityRole="button"
              accessibilityLabel="Send this message again"
            >
              <Ionicons name="refresh" size={12} color={colors.red} />
              <Text style={styles.retryRowText}>{t("chat.sendAgain")}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ))}
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Header
        title="ORKION"
        subtitle={t("chat.subtitle")}
        showBack={false}
        right={
          <TouchableOpacity
            onPress={askForPerson}
            disabled={askingForPerson}
            accessibilityRole="button"
            accessibilityLabel={t("chat.person")}
            hitSlop={8}
          >
            <Ionicons
              name="person-circle-outline"
              size={24}
              color={askingForPerson ? colors.textFaint : colors.amber}
            />
          </TouchableOpacity>
        }
      />
      <ServerBanner />

      {loading ? (
        <View style={styles.centre}>
          <ActivityIndicator color={colors.teal} />
          <Text style={styles.centreText}>{t("chat.opening")}</Text>
        </View>
      ) : error ? (
        <View style={styles.centre}>
          <Ionicons name="cloud-offline-outline" size={34} color={colors.textFaint} />
          <Text style={styles.centreText}>{error}</Text>
          <TouchableOpacity
            onPress={() => load("first").then(scrollToEnd)}
            style={styles.retryButton}
            accessibilityRole="button"
            accessibilityLabel="Try opening the chat again"
          >
            <Text style={styles.retryButtonText}>{t("chat.tryAgain")}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(row) => row.id}
          renderItem={renderMessage}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={footer}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        />
      )}

      {held ? (
        <View style={styles.heldBanner}>
          <Ionicons name="person" size={14} color={colors.amber} />
          <View style={styles.heldBody}>
            <Text style={styles.heldTitle}>{heldTitle}</Text>
            <Text style={styles.heldText}>
              Write as you normally would — they are reading it. ORKION is standing by
              and will not answer over them.
            </Text>
          </View>
        </View>
      ) : null}

      {notice ? (
        <View style={styles.noticeBanner}>
          <Ionicons name="alert-circle-outline" size={14} color={colors.red} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
        keyboardShouldPersistTaps="handled"
      >
        {chips.map((chip) =>
          chip.kind === "person" ? (
            <TouchableOpacity
              key={chip.label}
              onPress={askForPerson}
              disabled={askingForPerson}
              style={[styles.chip, styles.chipPerson]}
              accessibilityRole="button"
              accessibilityLabel={chip.label}
            >
              {askingForPerson ? (
                <ActivityIndicator size="small" color={colors.amber} />
              ) : (
                <Ionicons name="person-outline" size={12} color={colors.amber} />
              )}
              <Text style={[styles.chipText, styles.chipTextPerson]}>{chip.label}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              key={chip.label}
              onPress={chip.onPress}
              style={[styles.chip, chip.kind === "book" ? styles.chipBook : null]}
              accessibilityRole="button"
              accessibilityLabel={chip.label}
            >
              {chip.kind === "book" ? (
                <Ionicons name="calendar-outline" size={12} color={colors.teal} />
              ) : null}
              <Text
                style={[styles.chipText, chip.kind === "book" ? styles.chipTextBook : null]}
              >
                {chip.label}
              </Text>
            </TouchableOpacity>
          )
        )}
      </ScrollView>

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={t("chat.placeholder")}
          placeholderTextColor={colors.textFaint}
          multiline
          returnKeyType="send"
          onSubmitEditing={onSendPress}
          blurOnSubmit={false}
          accessibilityLabel="Write a message"
        />
        <TouchableOpacity
          onPress={onSendPress}
          disabled={!input.trim()}
          style={styles.sendButton}
          accessibilityRole="button"
          accessibilityLabel="Send"
        >
          <Ionicons name="send" size={20} color={input.trim() ? colors.teal : colors.textFaint} />
        </TouchableOpacity>
      </View>

      {/* Why this answer? — the plain sentences the engine logged, nothing else. */}
      <Modal
        visible={why !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setWhy(null)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setWhy(null)}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>{t("chat.why")}</Text>
              <TouchableOpacity
                onPress={() => setWhy(null)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.sheetBody}>
              {why?.loading ? (
                <View style={styles.sheetLoading}>
                  <ActivityIndicator color={colors.teal} />
                  <Text style={styles.centreText}>{t("chat.readingNotes")}</Text>
                </View>
              ) : null}

              {why?.error ? (
                <>
                  <Text style={styles.sheetNote}>{why.error}</Text>
                  <TouchableOpacity
                    onPress={() => {
                      if (whyRow) openWhy(whyRow);
                    }}
                    style={styles.retryButton}
                    accessibilityRole="button"
                    accessibilityLabel={t("chat.tryAgain")}
                  >
                    <Text style={styles.retryButtonText}>{t("chat.tryAgain")}</Text>
                  </TouchableOpacity>
                </>
              ) : null}

              {why?.summary ? <Text style={styles.sheetSummary}>{why.summary}</Text> : null}

              {(why?.reasons ?? []).map((line, index) => (
                <View key={`${index}-${line}`} style={styles.reasonRow}>
                  <Text style={styles.reasonBullet}>•</Text>
                  <Text style={styles.reasonText}>{line}</Text>
                </View>
              ))}

              {why && !why.loading && !why.error && why.reasons.length === 0 ? (
                <Text style={styles.sheetNote}>
                  This one came straight from your car's own records, with no rule
                  behind it to explain.
                </Text>
              ) : null}

              <CitationRow citations={whyRow?.citations} heading="The figures behind it" />
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.midnight },
  centre: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    padding: spacing.lg,
  },
  centreText: { ...typography.small, textAlign: "center" },
  list: { padding: spacing.md, paddingBottom: spacing.sm, flexGrow: 1 },

  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingTop: 60,
  },
  emptyTitle: { ...typography.h3 },
  emptyBody: { ...typography.small, textAlign: "center", lineHeight: 18, maxWidth: 280 },

  messageWrap: { marginBottom: spacing.md, maxWidth: "88%" },
  alignEnd: { alignSelf: "flex-end", alignItems: "flex-end" },
  alignStart: { alignSelf: "flex-start", alignItems: "flex-start" },
  senderName: { ...typography.caption, color: colors.amber, marginBottom: 3, marginLeft: 34 },
  bubbleRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },

  aiAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: `${colors.teal}20`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
    alignItems: "center",
    justifyContent: "center",
  },
  aiAvatarText: { color: colors.teal, fontSize: 10, fontWeight: "700" },
  personAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: `${colors.amber}20`,
    borderWidth: 1,
    borderColor: `${colors.amber}40`,
    alignItems: "center",
    justifyContent: "center",
  },

  bubble: { flexShrink: 1, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 10 },
  bubbleMine: { backgroundColor: colors.teal, borderBottomRightRadius: 4 },
  bubbleAi: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderBottomLeftRadius: 4,
  },
  bubblePerson: {
    backgroundColor: `${colors.amber}12`,
    borderWidth: 1,
    borderColor: `${colors.amber}45`,
    borderBottomLeftRadius: 4,
  },
  bubbleFailed: { opacity: 0.55 },
  bubbleText: { ...typography.body, lineHeight: 20 },
  bubbleTextMine: { color: "#000", fontWeight: "500" },
  stamp: { ...typography.caption, marginTop: 3 },
  stampMine: { color: "rgba(0,0,0,0.45)" },

  underBubble: { marginLeft: 34, gap: 4, alignSelf: "stretch" },
  whyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  whyText: { ...typography.caption, color: colors.textMuted },

  retryRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  retryRowText: { ...typography.caption, color: colors.red },
  retryButton: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
    backgroundColor: `${colors.teal}15`,
    alignSelf: "center",
  },
  retryButtonText: { ...typography.body, color: colors.teal, fontWeight: "600" },

  handoffCard: {
    marginBottom: spacing.md,
    padding: spacing.md,
    gap: 6,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: `${colors.amber}45`,
    backgroundColor: `${colors.amber}10`,
  },
  handoffHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  handoffTitle: { ...typography.h3, flex: 1, fontSize: 14 },
  handoffBody: { ...typography.small, lineHeight: 18 },
  handoffButton: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  handoffButtonText: { ...typography.body, color: colors.amber, fontWeight: "600" },

  heldBanner: {
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "flex-start",
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.amber}45`,
    backgroundColor: `${colors.amber}12`,
  },
  heldBody: { flex: 1 },
  heldTitle: { ...typography.body, fontWeight: "600" },
  heldText: { ...typography.caption, lineHeight: 15, marginTop: 1 },

  noticeBanner: {
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: `${colors.red}40`,
    backgroundColor: `${colors.red}12`,
  },
  noticeText: { ...typography.small, flex: 1 },

  chipRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 7 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  chipPerson: { borderColor: `${colors.amber}45`, backgroundColor: `${colors.amber}12` },
  chipBook: { borderColor: `${colors.teal}45`, backgroundColor: `${colors.teal}12` },
  chipTextBook: { color: colors.teal },
  chipText: { ...typography.small, color: colors.textMuted },
  chipTextPerson: { color: colors.amber },

  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    padding: spacing.sm,
    paddingBottom: Platform.OS === "ios" ? 24 : spacing.sm,
    backgroundColor: colors.navBg,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)",
  },
  input: {
    flex: 1,
    maxHeight: 100,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: "rgba(255,255,255,0.06)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
  },
  sendButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },

  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.navy,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    maxHeight: "80%",
    paddingBottom: spacing.lg,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  sheetTitle: { ...typography.h3, flex: 1 },
  sheetBody: { padding: spacing.md, gap: spacing.sm },
  sheetLoading: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sheetSummary: { ...typography.body, lineHeight: 20 },
  sheetNote: { ...typography.small, lineHeight: 18 },
  reasonRow: { flexDirection: "row", gap: spacing.sm },
  reasonBullet: { ...typography.body, color: colors.teal },
  reasonText: { ...typography.body, flex: 1, lineHeight: 20 },
});
