import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TextInput,
  TouchableOpacity, Alert, Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { cases } from "@/api";
import type { CaseItem } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";

const STATUS_COLORS: Record<string, string> = {
  open: colors.red,
  in_progress: colors.yellow,
  resolved: colors.teal,
  closed: colors.textMuted,
};

const PRIORITY_COLORS: Record<string, string> = {
  low: colors.textMuted,
  normal: colors.blue,
  high: colors.orange,
  urgent: colors.red,
};

const TEMPLATES = [
  "Service appointment was delayed significantly",
  "Vehicle noise — rattling sound from front suspension",
  "Dashboard warning light not explained",
  "Billing discrepancy on last invoice",
];

export default function CasesScreen() {
  const [caseList, setCaseList] = useState<CaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("normal");
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    cases.myCases().then(setCaseList).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const handleSubmit = async () => {
    if (!title.trim()) { Alert.alert("Required", "Please enter a title."); return; }
    setSubmitting(true);
    try {
      await cases.submit({ title: title.trim(), description: description.trim() || undefined, priority });
      setModalVisible(false);
      setTitle(""); setDescription(""); setPriority("normal");
      load();
    } catch (e: any) {
      Alert.alert("Failed", e.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header
        title="Support Cases"
        right={
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Ionicons name="add-circle-outline" size={24} color={colors.teal} />
          </TouchableOpacity>
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        {caseList.length === 0 ? (
          <Card><Text style={{ color: colors.textMuted, textAlign: "center" }}>No cases yet. Tap + to raise an issue.</Text></Card>
        ) : (
          caseList.map((c) => (
            <Card key={c.id} style={styles.caseCard}>
              <View style={styles.caseRow}>
                <Text style={styles.caseTitle}>{c.title}</Text>
                <View style={[styles.priorityBadge, { backgroundColor: `${PRIORITY_COLORS[c.priority] ?? colors.textMuted}20` }]}>
                  <Text style={[styles.priorityText, { color: PRIORITY_COLORS[c.priority] ?? colors.textMuted }]}>
                    {c.priority}
                  </Text>
                </View>
              </View>
              <View style={styles.caseStatusRow}>
                <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[c.status] ?? colors.textMuted }]} />
                <Text style={[styles.statusText, { color: STATUS_COLORS[c.status] ?? colors.textMuted }]}>
                  {c.status.replace(/_/g, " ")}
                </Text>
                <Text style={styles.caseDate}>
                  {new Date(c.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                </Text>
              </View>
              {c.description ? <Text style={styles.caseDesc}>{c.description}</Text> : null}
            </Card>
          ))
        )}
      </ScrollView>

      {/* New case modal */}
      <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet">
        <View style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Raise a Case</Text>
            <TouchableOpacity onPress={() => setModalVisible(false)}>
              <Ionicons name="close" size={24} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.modalContent}>
            {/* Quick templates */}
            <Text style={styles.sectionLabel}>Quick templates</Text>
            {TEMPLATES.map((t) => (
              <TouchableOpacity key={t} onPress={() => setTitle(t)} style={styles.template}>
                <Text style={styles.templateText}>{t}</Text>
              </TouchableOpacity>
            ))}

            <Text style={[styles.sectionLabel, { marginTop: spacing.md }]}>Issue title *</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="Describe your issue…"
              placeholderTextColor={colors.textFaint}
            />

            <Text style={[styles.sectionLabel, { marginTop: spacing.md }]}>Details (optional)</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={description}
              onChangeText={setDescription}
              placeholder="Additional details…"
              placeholderTextColor={colors.textFaint}
              multiline
              numberOfLines={4}
            />

            <Text style={[styles.sectionLabel, { marginTop: spacing.md }]}>Priority</Text>
            <View style={styles.priorityRow}>
              {["low", "normal", "high", "urgent"].map((p) => (
                <TouchableOpacity
                  key={p}
                  onPress={() => setPriority(p)}
                  style={[styles.priorityBtn, priority === p && { backgroundColor: `${PRIORITY_COLORS[p]}30`, borderColor: `${PRIORITY_COLORS[p]}60` }]}
                >
                  <Text style={[styles.priorityBtnText, { color: priority === p ? PRIORITY_COLORS[p] : colors.textMuted }]}>
                    {p}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Button label="Submit Case" onPress={handleSubmit} loading={submitting} style={{ marginTop: spacing.lg }} />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 40 },
  caseCard: { marginBottom: spacing.sm },
  caseRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  caseTitle: { color: colors.text, fontSize: 14, fontWeight: "600", flex: 1 },
  priorityBadge: { borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 2, marginLeft: 8 },
  priorityText: { fontSize: 10, fontWeight: "600", textTransform: "uppercase" },
  caseStatusRow: { flexDirection: "row", alignItems: "center", marginTop: 6, gap: 6 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 12, fontWeight: "500", textTransform: "capitalize", flex: 1 },
  caseDate: { color: colors.textFaint, fontSize: 11 },
  caseDesc: { color: colors.textFaint, fontSize: 12, marginTop: 6, fontStyle: "italic" },
  modal: { flex: 1, backgroundColor: colors.midnight },
  modalHeader: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    padding: spacing.md, paddingTop: 56,
    borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)",
  },
  modalTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  modalContent: { padding: spacing.md, paddingBottom: 60 },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "500", marginBottom: 6 },
  template: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: radius.sm,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  templateText: { color: colors.text, fontSize: 13 },
  input: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.md,
    padding: 12,
    color: colors.text,
    fontSize: 14,
  },
  textArea: { height: 100, textAlignVertical: "top" },
  priorityRow: { flexDirection: "row", gap: spacing.sm },
  priorityBtn: {
    flex: 1, paddingVertical: 8, borderRadius: radius.sm,
    borderWidth: 1, borderColor: colors.cardBorder,
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  priorityBtnText: { fontSize: 12, fontWeight: "600", textTransform: "capitalize" },
});
