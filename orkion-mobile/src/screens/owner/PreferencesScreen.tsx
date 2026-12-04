import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity, Alert,
} from "react-native";
import { preferences, clearTokens } from "@/api";
import type { Preferences } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";
import { useNavigation } from "@react-navigation/native";

const CHANNELS = ["whatsapp", "email", "sms", "push"];
const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिंदी" },
  { code: "ta", label: "தமிழ்" },
  { code: "te", label: "తెలుగు" },
];

export default function PreferencesScreen() {
  const navigation = useNavigation<any>();
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    preferences.get().then(setPrefs).finally(() => setLoading(false));
  }, []);

  const save = async (patch: Partial<Preferences>) => {
    if (!prefs) return;
    const updated = { ...prefs, ...patch };
    setPrefs(updated);
    setSaving(true);
    try {
      await preferences.update(patch);
    } catch (e: any) {
      Alert.alert("Save failed", e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await clearTokens();
    navigation.replace("Login");
  };

  if (loading) return <Spinner />;
  if (!prefs) return null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header title="Settings & Privacy" />
      <ScrollView contentContainerStyle={styles.content}>

        {/* Privacy consents */}
        <Text style={styles.sectionLabel}>Privacy Consents</Text>
        <Card style={styles.card}>
          {[
            { key: "marketing_consent", label: "Marketing communications", sub: "Offers, promotions and updates" },
            { key: "service_consent", label: "Service reminders", sub: "Maintenance alerts and booking reminders" },
            { key: "driving_insights_consent", label: "Driving insights", sub: "Mileage and usage analytics" },
          ].map((item) => (
            <View key={item.key} style={styles.toggleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.toggleLabel}>{item.label}</Text>
                <Text style={styles.toggleSub}>{item.sub}</Text>
              </View>
              <Switch
                value={prefs[item.key as keyof Preferences] as boolean}
                onValueChange={(v) => save({ [item.key]: v })}
                trackColor={{ false: "rgba(255,255,255,0.1)", true: `${colors.teal}60` }}
                thumbColor={prefs[item.key as keyof Preferences] ? colors.teal : "#888"}
              />
            </View>
          ))}
        </Card>

        {/* Channel */}
        <Text style={styles.sectionLabel}>Preferred Channel</Text>
        <View style={styles.channelGrid}>
          {CHANNELS.map((ch) => (
            <TouchableOpacity
              key={ch}
              onPress={() => save({ preferred_channel: ch })}
              style={[styles.channelBtn, prefs.preferred_channel === ch && styles.channelBtnActive]}
            >
              <Text style={[styles.channelText, prefs.preferred_channel === ch && styles.channelTextActive]}>
                {ch.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Language */}
        <Text style={styles.sectionLabel}>Language</Text>
        <View style={styles.langGrid}>
          {LANGUAGES.map((l) => (
            <TouchableOpacity
              key={l.code}
              onPress={() => save({ preferred_language: l.code })}
              style={[styles.langBtn, prefs.preferred_language === l.code && styles.langBtnActive]}
            >
              <Text style={[styles.langText, prefs.preferred_language === l.code && styles.langTextActive]}>
                {l.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {saving && <Text style={styles.savingText}>Saving…</Text>}

        {/* Sign out */}
        <Button label="Sign Out" variant="danger" onPress={handleSignOut} style={{ marginTop: spacing.xl }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 60 },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600", marginBottom: 8, marginTop: spacing.md, textTransform: "uppercase", letterSpacing: 0.5 },
  card: { gap: 0 },
  toggleRow: {
    flexDirection: "row", alignItems: "center", paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)",
  },
  toggleLabel: { color: colors.text, fontSize: 14, fontWeight: "500" },
  toggleSub: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
  channelGrid: { flexDirection: "row", gap: spacing.sm },
  channelBtn: {
    flex: 1, paddingVertical: 10, borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1, borderColor: colors.cardBorder,
    alignItems: "center",
  },
  channelBtnActive: { backgroundColor: `${colors.teal}20`, borderColor: `${colors.teal}50` },
  channelText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  channelTextActive: { color: colors.teal },
  langGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  langBtn: {
    paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1, borderColor: colors.cardBorder,
  },
  langBtnActive: { backgroundColor: `${colors.teal}20`, borderColor: `${colors.teal}50` },
  langText: { color: colors.textMuted, fontSize: 14 },
  langTextActive: { color: colors.teal, fontWeight: "600" },
  savingText: { color: colors.teal, fontSize: 12, textAlign: "center", marginTop: spacing.sm },
});
