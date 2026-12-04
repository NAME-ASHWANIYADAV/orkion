import React, { useEffect, useState, useRef } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput, ScrollView, Alert,
  TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { chat, cases } from "@/api";
import type { ChatMessage } from "@/api";
import Header from "@/components/Header";
import { colors, spacing, radius } from "@/theme";

// Quick replies the owner can tap instead of typing. The last one hands the
// thread to a person.
const QUICK_REPLIES = [
  "When is my next service?",
  "What is still under warranty?",
  "Book a service",
  "Talk to a person",
];

export default function ChatScreen() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const flatRef = useRef<FlatList>(null);

  useEffect(() => {
    chat.history()
      .then((h) => setMessages(h.reverse()))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  /** F10: put a person into this thread. The hand-off becomes a task the staff
   *  console picks up, carrying the last thing the owner said as context. */
  const handOffToPerson = async () => {
    if (sending || handedOff) return;
    const lastOwnerMessage = [...messages].reverse().find((m) => m.role === "user");
    setSending(true);
    try {
      await cases.submit({
        title: "Owner asked to talk to a person",
        description: lastOwnerMessage
          ? `Asked in chat. Their last message: "${lastOwnerMessage.content}"`
          : "Asked in chat, with nothing said before it.",
        priority: "high",
      });
      setHandedOff(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `handoff-${Date.now()}`,
          role: "assistant",
          content:
            "I have passed this to an advisor who already has your car's history, so you will not have to repeat yourself. They will reply here in this same thread.",
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (e: any) {
      Alert.alert("Could not reach an advisor", e.message);
    } finally {
      setSending(false);
    }
  };

  const onQuickReply = (text: string) => {
    if (text === "Talk to a person") return handOffToPerson();
    setInput(text);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setInput("");
    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);
    try {
      const { reply } = await chat.send(text);
      const assistantMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: reply,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [...prev, {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: "Sorry, I couldn't reach the server. Please try again.",
        created_at: new Date().toISOString(),
      }]);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 100);
    }
  }, [messages]);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.midnight }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={0}
    >
      <Header title="ORKION Assistant" subtitle="AI-powered ownership help" />
      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.teal} />
        </View>
      ) : (
        <FlatList
          ref={flatRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={[styles.bubble, item.role === "user" ? styles.userBubble : styles.aiBubble]}>
              {item.role === "assistant" && (
                <View style={styles.aiAvatar}>
                  <Text style={{ color: colors.teal, fontSize: 10, fontWeight: "700" }}>AI</Text>
                </View>
              )}
              <View style={[styles.bubbleInner, item.role === "user" ? styles.userInner : styles.aiInner]}>
                <Text style={[styles.bubbleText, item.role === "user" && styles.userText]}>
                  {item.content}
                </Text>
              </View>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="chatbubble-ellipses-outline" size={40} color={colors.textFaint} />
              <Text style={styles.emptyText}>Ask me anything about your vehicle</Text>
            </View>
          }
        />
      )}

      {/* Quick replies */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.quickRow}
        keyboardShouldPersistTaps="handled"
      >
        {QUICK_REPLIES.map((q) => {
          const isHandoff = q === "Talk to a person";
          const disabled = isHandoff && handedOff;
          return (
            <TouchableOpacity
              key={q}
              onPress={() => onQuickReply(q)}
              disabled={disabled || sending}
              style={[
                styles.quickChip,
                isHandoff && styles.quickChipPerson,
                disabled && styles.quickChipDone,
              ]}
            >
              {isHandoff ? (
                <Ionicons
                  name={disabled ? "checkmark" : "person-outline"}
                  size={12}
                  color={disabled ? colors.textFaint : colors.amber}
                />
              ) : null}
              <Text
                style={[
                  styles.quickText,
                  isHandoff && { color: disabled ? colors.textFaint : colors.amber },
                ]}
              >
                {disabled ? "An advisor is joining" : q}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Input */}
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="Ask about your vehicle…"
          placeholderTextColor={colors.textFaint}
          multiline
          returnKeyType="send"
          onSubmitEditing={send}
          blurOnSubmit={false}
        />
        <TouchableOpacity onPress={send} disabled={!input.trim() || sending} style={styles.sendBtn}>
          {sending ? (
            <ActivityIndicator size="small" color={colors.teal} />
          ) : (
            <Ionicons name="send" size={20} color={input.trim() ? colors.teal : colors.textFaint} />
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  loadingWrap: { flex: 1, justifyContent: "center", alignItems: "center" },
  list: { padding: spacing.md, paddingBottom: 8 },
  bubble: { flexDirection: "row", marginBottom: spacing.sm, alignItems: "flex-end" },
  userBubble: { justifyContent: "flex-end" },
  aiBubble: { justifyContent: "flex-start" },
  aiAvatar: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: `${colors.teal}20`,
    borderWidth: 1, borderColor: `${colors.teal}40`,
    justifyContent: "center", alignItems: "center",
    marginRight: 6, marginBottom: 2,
  },
  bubbleInner: {
    maxWidth: "75%", borderRadius: radius.lg, padding: 12,
  },
  userInner: { backgroundColor: colors.teal, borderBottomRightRadius: 4 },
  aiInner: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderBottomLeftRadius: 4,
  },
  bubbleText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  userText: { color: "#000", fontWeight: "500" },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80, gap: spacing.sm },
  emptyText: { color: colors.textMuted, fontSize: 14, textAlign: "center" },
  quickRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 7 },
  quickChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  quickChipPerson: { borderColor: `${colors.amber}45`, backgroundColor: `${colors.amber}12` },
  quickChipDone: { borderColor: colors.cardBorder, backgroundColor: "rgba(255,255,255,0.03)" },
  quickText: { color: colors.textMuted, fontSize: 12 },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    padding: spacing.sm,
    paddingBottom: Platform.OS === "ios" ? 24 : spacing.sm,
    backgroundColor: colors.navBg,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)",
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
    maxHeight: 100,
  },
  sendBtn: { width: 40, height: 40, justifyContent: "center", alignItems: "center" },
});
