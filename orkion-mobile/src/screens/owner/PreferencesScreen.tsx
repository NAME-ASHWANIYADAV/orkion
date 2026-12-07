import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  TouchableOpacity,
  TextInput,
  Alert,
  Platform,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { preferences, trips, clearTokens } from "@/api";
import type { Preferences, PreferencesUpdate } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { currentPermission, registerForPush } from "@/lib/push";
import { fmtLabel, fmtTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * The preference centre.
 *
 * The audit found three purpose toggles, one channel field and a language
 * picker that changed nothing. Everything here now comes from
 * `preferences.get()` and goes back through `preferences.update()`, which
 * writes the append-only consent ledger and, when driving insights are turned
 * off, deletes the trips in the same request. Every save says what changed.
 */

type PurposeKey = "offers" | "service" | "driving_insights";
type ChannelKey = "whatsapp" | "email" | "sms" | "push";

const PURPOSES: Array<{ key: PurposeKey; title: string; stops: string }> = [
  {
    key: "offers",
    title: "Offers and accessory suggestions",
    stops:
      "Off stops accessory offers, discounts and trade-in suggestions. Service reminders and safety recalls still reach you.",
  },
  {
    key: "service",
    title: "Service reminders and booking updates",
    stops:
      "Off stops due-date reminders, the day-before note and booking confirmations. You can still book a visit yourself.",
  },
  {
    key: "driving_insights",
    title: "Using how you drive to time your service",
    stops:
      "Off deletes the drives we hold and stops weekly km, road mix and traffic being shown or used. Service timing falls back to the standard interval.",
  },
];

const CHANNELS: Array<{ key: ChannelKey; title: string; detail: string }> = [
  { key: "whatsapp", title: "WhatsApp", detail: "Reminders and replies on WhatsApp" },
  { key: "email", title: "Email", detail: "A written record you can keep" },
  { key: "sms", title: "SMS", detail: "Works without data" },
  { key: "push", title: "Push on this phone", detail: "Needs the phone's own notification permission" },
];

const CHANGED_LABELS: Record<string, string> = {
  offers: "offers",
  service: "service reminders",
  driving_insights: "driving insights",
  "channel.whatsapp": "WhatsApp",
  "channel.email": "email",
  "channel.sms": "SMS",
  "channel.push": "push",
  preferred_channel: "preferred channel",
  quiet_hours_start: "quiet hours start",
  quiet_hours_end: "quiet hours end",
  topics: "topics",
  language: "language",
  address: "address",
};

const describeChanged = (changed: string[]): string =>
  changed.map((key) => CHANGED_LABELS[key] ?? fmtLabel(key).toLowerCase()).join(", ");

const hourLabel = (hour: number) => fmtTime(`${String(hour).padStart(2, "0")}:00:00`);

export default function PreferencesScreen() {
  const navigation = useNavigation<any>();
  const { t, setLang } = useI18n();

  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [topics, setTopics] = useState<Record<string, boolean>>({});
  const [topicLabels, setTopicLabels] = useState<Record<string, string>>({});
  const [alwaysOn, setAlwaysOn] = useState<string[]>(["recalls"]);
  const [pushPerm, setPushPerm] = useState<"granted" | "denied" | "undetermined">("undetermined");

  const [quietStart, setQuietStart] = useState(22);
  const [quietEnd, setQuietEnd] = useState(7);
  const [quietDirty, setQuietDirty] = useState(false);

  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("");
  const [addressDirty, setAddressDirty] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [languageNote, setLanguageNote] = useState<string | null>(null);

  const apply = useCallback((next: Preferences) => {
    setPrefs(next);
    setQuietStart(next.quiet_hours?.start ?? 22);
    setQuietEnd(next.quiet_hours?.end ?? 7);
    setQuietDirty(false);
    setAddressLine(next.address?.line ?? "");
    setCity(next.address?.city ?? "");
    setAddressDirty(false);
    if (next.topics) setTopics(next.topics);
    if (next.topic_labels) setTopicLabels(next.topic_labels);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [got, topicList, perm] = await Promise.all([
          preferences.get(),
          preferences.topics().catch(() => null),
          currentPermission(),
        ]);
        apply(got);
        if (topicList) {
          setTopics(topicList.topics);
          setTopicLabels(topicList.labels);
          setAlwaysOn(topicList.always_on ?? ["recalls"]);
        }
        setPushPerm(perm);
      } catch (e: any) {
        Alert.alert("Could not load your settings", e?.message ?? "Please try again.");
      } finally {
        setLoading(false);
      }
    })();
  }, [apply]);

  /** Every save reports what the server says changed, and any purge. */
  const save = async (update: PreferencesUpdate): Promise<boolean> => {
    setSaving(true);
    setLanguageNote(null);
    try {
      const res = await preferences.update(update);
      apply(res);
      const changed = res.changed ?? [];
      let message = changed.length
        ? `Saved: ${describeChanged(changed)}.`
        : "Nothing to change — that was already the setting.";
      const purged = res.usage_purged;
      if (purged) {
        message += ` ${purged.trips_deleted} stored ${
          purged.trips_deleted === 1 ? "drive" : "drives"
        } deleted.`;
      }
      setNote(message);
      return true;
    } catch (e: any) {
      Alert.alert("Could not save", e?.message ?? "Please try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const setPurpose = (key: PurposeKey, value: boolean) => {
    if (key === "offers") return save({ offers_consent: value });
    if (key === "service") return save({ service_consent: value });
    return save({ driving_insights_consent: value });
  };

  const setChannel = async (key: ChannelKey, value: boolean) => {
    if (key !== "push" || !value) {
      await save({ channels: { [key]: value } });
      return;
    }
    // Push on: the phone's permission decides, not this switch.
    const perm = await currentPermission();
    if (perm === "granted") {
      await save({ channels: { push: true } });
      return;
    }
    const registration = await registerForPush();
    setPushPerm(await currentPermission());
    if (!registration.granted) {
      setNote(
        "This phone refused notifications, so push stays off. You can allow them in the phone's own settings and try again."
      );
      Alert.alert(
        "Notifications are off on this phone",
        registration.reason ??
          "Android did not grant notification permission, so no reminder could arrive. Push is left off."
      );
      return;
    }
    if (registration.token) {
      try {
        await trips.registerPushToken(registration.token, Platform.OS === "ios" ? "ios" : "android");
      } catch {
        // The switch still saves; the token can be registered again next time.
      }
    }
    await save({ channels: { push: true } });
  };

  const pickPreferred = (key: ChannelKey) => {
    if (!prefs) return;
    if (!prefs.channels?.[key]) {
      Alert.alert(
        "That channel is switched off",
        `Turn ${CHANNELS.find((c) => c.key === key)?.title ?? key} on above before making it your preferred channel.`
      );
      return;
    }
    save({ preferred_channel: key });
  };

  const nudgeQuiet = (which: "start" | "end", delta: number) => {
    const next = (((which === "start" ? quietStart : quietEnd) + delta) % 24 + 24) % 24;
    if (which === "start") setQuietStart(next);
    else setQuietEnd(next);
    setQuietDirty(true);
  };

  const saveTopic = async (key: string, value: boolean) => {
    const before = topics;
    setTopics({ ...topics, [key]: value });
    try {
      const res = (await preferences.updateTopics({ [key]: value })) as {
        topics?: Record<string, boolean>;
      };
      if (res?.topics) setTopics(res.topics);
      setNote(`Saved: ${(topicLabels[key] ?? fmtLabel(key)).toLowerCase()}.`);
    } catch (e: any) {
      setTopics(before);
      Alert.alert("Could not save", e?.message ?? "Please try again.");
    }
  };

  const pickLanguage = async (code: string, label: string, native: string) => {
    const ok = await save({ language: code });
    if (!ok) return;
    if (code === "en" || code === "hi") {
      setLang(code);
      return;
    }
    // Only English and Hindi have app strings. Say so rather than pretend.
    setLang("en");
    setLanguageNote(
      `Your messages will be written in ${label} (${native}). The app's own text is in English for now.`
    );
  };

  const handleSignOut = async () => {
    await clearTokens();
    navigation.reset({ index: 0, routes: [{ name: "Login" }] });
  };

  if (loading) return <Spinner />;
  if (!prefs) {
    return (
      <View style={styles.flex}>
        <Header title={t("tab.preferences")} showBack={false} />
        <View style={styles.center}>
          <Text style={styles.body}>{t("pref.loadFail")}</Text>
        </View>
      </View>
    );
  }

  const topicKeys = Object.keys(topicLabels).length
    ? Object.keys(topicLabels)
    : Object.keys(topics);

  return (
    <View style={styles.flex}>
      <Header
        title={t("tab.preferences")}
        subtitle={t("pref.subtitle")}
        showBack={false}
      />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {note ? (
          <View style={styles.noteBox} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle-outline" size={15} color={colors.teal} />
            <Text style={styles.noteText}>{note}</Text>
          </View>
        ) : null}

        {/* ---------------------------------------------------- purposes */}
        <Card>
          <Text style={styles.sectionTitle}>{t("pref.agreeTo")}</Text>
          <Text style={styles.sectionSub}>
            Each one says what turning it off actually stops. Safety recalls always reach you.
          </Text>
          {PURPOSES.map((purpose, index) => {
            const value = Boolean(prefs.purposes?.[purpose.key]);
            return (
              <View
                key={purpose.key}
                style={[styles.row, index === PURPOSES.length - 1 && styles.rowLast]}
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>
                    {prefs.purpose_labels?.[purpose.key] ?? purpose.title}
                  </Text>
                  <Text style={styles.rowDetail}>{purpose.stops}</Text>
                </View>
                <Switch
                  value={value}
                  onValueChange={(next) => {
                    void setPurpose(purpose.key, next);
                  }}
                  disabled={saving}
                  accessibilityRole="switch"
                  accessibilityLabel={purpose.title}
                  accessibilityState={{ checked: value }}
                  trackColor={{ false: "rgba(15,27,51,0.14)", true: `${colors.teal}70` }}
                  thumbColor={value ? colors.teal : "#f4f6fa"}
                />
              </View>
            );
          })}
          {prefs.purposes?.driving_insights ? (
            <Button
              label={t("pref.seeDrives")}
              variant="secondary"
              onPress={() => navigation.navigate("Trips")}
              style={styles.linkBtn}
            />
          ) : (
            <Button
              label={t("privacy.insights")}
              variant="secondary"
              onPress={() => navigation.navigate("Trips")}
              style={styles.linkBtn}
            />
          )}
        </Card>

        {/* ---------------------------------------------------- channels */}
        <Card>
          <Text style={styles.sectionTitle}>{t("pref.whereReach")}</Text>
          <Text style={styles.sectionSub}>
            Switch off a channel and nothing goes out on it, whatever the topic.
          </Text>
          {CHANNELS.map((channel, index) => {
            const value = Boolean(prefs.channels?.[channel.key]);
            const isPush = channel.key === "push";
            return (
              <View
                key={channel.key}
                style={[styles.row, index === CHANNELS.length - 1 && styles.rowLast]}
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{channel.title}</Text>
                  <Text style={styles.rowDetail}>{channel.detail}</Text>
                  {isPush ? (
                    <Text
                      style={[
                        styles.permText,
                        {
                          color:
                            pushPerm === "granted"
                              ? colors.green
                              : pushPerm === "denied"
                              ? colors.red
                              : colors.textMuted,
                        },
                      ]}
                    >
                      {pushPerm === "granted"
                        ? "This phone allows notifications"
                        : pushPerm === "denied"
                        ? "This phone is blocking notifications — allow them in the phone's settings"
                        : "This phone has not been asked yet"}
                    </Text>
                  ) : null}
                </View>
                <Switch
                  value={value}
                  onValueChange={(next) => setChannel(channel.key, next)}
                  disabled={saving}
                  accessibilityRole="switch"
                  accessibilityLabel={`${channel.title} messages`}
                  accessibilityState={{ checked: value }}
                  trackColor={{ false: "rgba(15,27,51,0.14)", true: `${colors.teal}70` }}
                  thumbColor={value ? colors.teal : "#f4f6fa"}
                />
              </View>
            );
          })}

          <Text style={styles.label}>{t("pref.preferredChannel")}</Text>
          <Text style={styles.rowDetail}>
            Where we go first when something matters. The others stay as a fallback.
          </Text>
          <View style={styles.chipRow}>
            {CHANNELS.map((channel) => {
              const active = prefs.preferred_channel === channel.key;
              const off = !prefs.channels?.[channel.key];
              return (
                <TouchableOpacity
                  key={channel.key}
                  onPress={() => pickPreferred(channel.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Make ${channel.title} the preferred channel`}
                  accessibilityState={{ selected: active, disabled: off }}
                  style={[styles.chip, active && styles.chipActive, off && styles.chipOff]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {channel.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>

        {/* ------------------------------------------------- quiet hours */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.quietHours")}</Text>
          <Text style={styles.sectionSub}>
            Nothing reaches you between these hours. A message due in the quiet window waits until it ends.
          </Text>
          {(
            [
              { which: "start" as const, title: "Quiet from", value: quietStart },
              { which: "end" as const, title: "Quiet until", value: quietEnd },
            ]
          ).map((picker) => (
            <View key={picker.which} style={styles.stepperRow}>
              <Text style={styles.rowTitle}>{picker.title}</Text>
              <View style={styles.stepper}>
                <TouchableOpacity
                  onPress={() => nudgeQuiet(picker.which, -1)}
                  accessibilityRole="button"
                  accessibilityLabel={`An hour earlier for ${picker.title.toLowerCase()}`}
                  style={styles.stepBtn}
                >
                  <Ionicons name="remove" size={16} color={colors.teal} />
                </TouchableOpacity>
                <Text style={styles.stepValue} accessibilityLabel={`${picker.title} ${hourLabel(picker.value)}`}>
                  {hourLabel(picker.value)}
                </Text>
                <TouchableOpacity
                  onPress={() => nudgeQuiet(picker.which, 1)}
                  accessibilityRole="button"
                  accessibilityLabel={`An hour later for ${picker.title.toLowerCase()}`}
                  style={styles.stepBtn}
                >
                  <Ionicons name="add" size={16} color={colors.teal} />
                </TouchableOpacity>
              </View>
            </View>
          ))}
          {quietDirty ? (
            <Button
              label={t("common.save")}
              onPress={() =>
                save({ quiet_hours_start: quietStart, quiet_hours_end: quietEnd })
              }
              loading={saving}
              style={styles.linkBtn}
            />
          ) : null}
        </Card>

        {/* ------------------------------------------------------ topics */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.topics")}</Text>
          {topicKeys.map((key, index) => {
            const locked = alwaysOn.includes(key);
            const value = locked ? true : Boolean(topics[key]);
            return (
              <View key={key} style={[styles.row, index === topicKeys.length - 1 && styles.rowLast]}>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{topicLabels[key] ?? fmtLabel(key)}</Text>
                  {locked ? (
                    <Text style={styles.rowDetail}>
                      Always on — a safety recall is not marketing.
                    </Text>
                  ) : null}
                </View>
                <Switch
                  value={value}
                  onValueChange={(next) => saveTopic(key, next)}
                  disabled={locked}
                  accessibilityRole="switch"
                  accessibilityLabel={topicLabels[key] ?? fmtLabel(key)}
                  accessibilityState={{ checked: value, disabled: locked }}
                  trackColor={{ false: "rgba(15,27,51,0.14)", true: `${colors.teal}70` }}
                  thumbColor={locked ? colors.textFaint : value ? colors.teal : "#f4f6fa"}
                />
              </View>
            );
          })}
        </Card>

        {/* ---------------------------------------------------- language */}
        <Card>
          <Text style={styles.sectionTitle}>{t("pref.language")}</Text>
          <Text style={styles.sectionSub}>
            Your choice sets the language of your messages. English and Hindi also change the app's
            own text straight away.
          </Text>
          <View style={styles.chipRow}>
            {(prefs.available_languages ?? []).map((language) => {
              const active = prefs.language === language.code;
              return (
                <TouchableOpacity
                  key={language.code}
                  onPress={() => pickLanguage(language.code, language.label, language.native)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${language.label}`}
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {language.native}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {languageNote ? <Text style={styles.inlineNote}>{languageNote}</Text> : null}
        </Card>

        {/* ----------------------------------------------------- address */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.address")}</Text>
          <Text style={styles.sectionSub}>
            A new address lets ORKION suggest a nearer workshop and a more honest drive time.
          </Text>
          <TextInput
            value={addressLine}
            onChangeText={(text) => {
              setAddressLine(text);
              setAddressDirty(true);
            }}
            placeholder={t("pref.addrPh1")}
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            accessibilityLabel="Street address"
          />
          <TextInput
            value={city}
            onChangeText={(text) => {
              setCity(text);
              setAddressDirty(true);
            }}
            placeholder={t("pref.addrPh2")}
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            accessibilityLabel={t("pref.addrPh2")}
          />
          {addressDirty ? (
            <Button
              label={t("pref.saveAddr")}
              onPress={() => save({ address: addressLine.trim(), city: city.trim() })}
              loading={saving}
              style={styles.linkBtn}
            />
          ) : null}
        </Card>

        {/* ----------------------------------------------------- privacy */}
        <Card>
          <Text style={styles.sectionTitle}>{t("privacy.title")}</Text>
          <Text style={styles.sectionSub}>
            What we sent you, why you saw it, the history of what you agreed to, and how to have it
            all deleted.
          </Text>
          <Button
            label={t("pref.privacyLink")}
            variant="secondary"
            onPress={() => navigation.navigate("Privacy")}
            style={styles.linkBtn}
          />
        </Card>

        <Button label={t("privacy.signOut")} variant="danger" onPress={handleSignOut} style={styles.signOut} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  body: { ...typography.body },

  sectionTitle: { ...typography.h3, marginBottom: 4 },
  sectionSub: { ...typography.small, lineHeight: 17, marginBottom: spacing.sm },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  rowLast: { borderBottomWidth: 0 },
  rowText: { flex: 1 },
  rowTitle: { ...typography.body, fontWeight: "600" },
  rowDetail: { ...typography.caption, lineHeight: 16, marginTop: 3 },
  permText: { ...typography.caption, marginTop: 4 },

  label: { ...typography.body, fontWeight: "600", marginTop: spacing.md },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  chipActive: { backgroundColor: `${colors.teal}20`, borderColor: `${colors.teal}50` },
  chipOff: { opacity: 0.45 },
  chipText: { ...typography.small, color: colors.text },
  chipTextActive: { color: colors.teal, fontWeight: "600" },

  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colors.teal}18`,
    borderWidth: 1,
    borderColor: `${colors.teal}35`,
  },
  stepValue: { ...typography.body, fontWeight: "700", minWidth: 74, textAlign: "center" },

  input: {
    ...typography.body,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: spacing.sm,
  },

  noteBox: {
    flexDirection: "row",
    gap: 6,
    alignItems: "flex-start",
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}30`,
  },
  noteText: { ...typography.small, color: colors.text, flex: 1, lineHeight: 17 },
  inlineNote: { ...typography.caption, marginTop: spacing.sm, lineHeight: 16 },

  linkBtn: { marginTop: spacing.md },
  signOut: { marginTop: spacing.sm },
});
