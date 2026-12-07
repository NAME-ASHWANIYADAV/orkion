/**
 * The glovebox — every paper that belongs to the car.
 *
 * The audit's findings here were that a tap on a paper did nothing, that no
 * field was ever read off the page, that there was no way to renew anything,
 * and that a scanned value was trusted without anybody looking at it. So:
 *
 *   - a tap opens the paper through `documents.open`, which hands back a link
 *     good for ten minutes, and says so plainly when that fails;
 *   - Renew says where to renew it and whether a reminder is already waiting;
 *   - "Check the details" is the loop the audit asked for: the scanner reads,
 *     a person confirms or corrects, and only then are the fields trusted;
 *   - the papers running out soonest are at the top, and an expired one leads.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as WebBrowser from "expo-web-browser";
import { ApiError, API_URL, documents, getOwnerToken } from "@/api";
import type { DocumentItem } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel } from "@/lib/format";
import { t, useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

const DOC_ICONS: Record<string, string> = {
  registration: "document-text-outline",
  insurance: "shield-checkmark-outline",
  puc: "leaf-outline",
  warranty_card: "ribbon-outline",
  invoice: "receipt-outline",
  fastag: "card-outline",
  other: "document-outline",
};

/**
 * Mirrors the server's own confidence floor. Below it the dealer checks the
 * read by hand instead of the app acting on it — the owner is told that, and
 * never shown the number itself.
 */
const CONFIDENCE_FLOOR = 0.75;

const MONTH_KEYS = [
  "fmt.jan", "fmt.feb", "fmt.mar", "fmt.apr", "fmt.may", "fmt.jun",
  "fmt.jul", "fmt.aug", "fmt.sep", "fmt.oct", "fmt.nov", "fmt.dec",
];


type Section = { key: string; title: string; note: string; docs: DocumentItem[] };

/** Expired first, then whatever runs out soonest, then the ones with no date. */
function groupDocs(docs: DocumentItem[]): Section[] {
  const dated = docs
    .filter((d) => d.expiry_date != null)
    .sort((a, b) => (a.days_to_expiry ?? 0) - (b.days_to_expiry ?? 0));
  const expired = dated.filter((d) => d.is_expired || (d.days_to_expiry ?? 0) < 0);
  const live = dated.filter((d) => !expired.includes(d));
  const undated = docs.filter((d) => d.expiry_date == null);

  return [
    {
      key: "expired",
      title: t("doc.outOfDate"),
      note: t("doc.outOfDateNote"),
      docs: expired,
    },
    {
      key: "live",
      title: t("doc.runningOut"),
      note: t("doc.soonest"),
      docs: live,
    },
    {
      key: "undated",
      title: t("doc.noExpiry"),
      note: t("doc.noExpiryNote"),
      docs: undated,
    },
  ].filter((s) => s.docs.length > 0);
}

/** The expiry in words, taken from the server's own day count. */
function expiryLine(doc: DocumentItem): string {
  if (!doc.expiry_date) return t("doc.noExpiryOne");
  const when = fmtDate(doc.expiry_date);
  const days = doc.days_to_expiry;
  if (days == null) return t("doc.expires", { when });
  if (days < 0) {
    const n = Math.abs(days);
    return t("doc.expiredAgo", { when, n: t(n === 1 ? "fmt.day" : "fmt.days", { n }) });
  }
  if (days === 0) return t("doc.expiresToday", { when });
  return t("doc.expiresIn", {
    when,
    rel: t("fmt.in", { unit: t(days === 1 ? "fmt.day" : "fmt.days", { n: days }) }),
  });
}

/** The second line: who issued it and its number, when we have them. */
function issuerLine(doc: DocumentItem): string | null {
  const parts = [doc.issuer, doc.doc_number].filter(Boolean) as string[];
  return parts.length ? parts.join(" · ") : null;
}

type CheckState = {
  doc: DocumentItem;
  number: string;
  issuer: string;
  day: string;
  month: string;
  year: string;
};

export default function DocumentsScreen() {
  const { t } = useI18n();
  const route = useRoute();
  const vehicleId = (route.params as { vehicleId?: string } | undefined)?.vehicleId;

  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [check, setCheck] = useState<CheckState | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const rows = vehicleId ? await documents.forVehicle(vehicleId) : await documents.my();
      setDocs(rows ?? []);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Nothing filed yet is an empty glovebox, not a failure.
        setDocs([]);
      } else {
        setFailure(
          e instanceof Error && e.message
            ? e.message
            : t("doc.loadFailSoft")
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [vehicleId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  const sections = useMemo(() => groupDocs(docs), [docs]);

  /* ── open ─────────────────────────────────────────────────────────────── */

  const openDoc = useCallback(async (doc: DocumentItem) => {
    setBusyId(doc.id);
    try {
      const link = await documents.open(doc.id);
      if (!link?.url) {
        Alert.alert(
          t("doc.nothingOpen"),
          "This paper is on your list, but no scan of it has been filed. Add a photo or a PDF and it will open from here."
        );
        return;
      }
      // Handing a signed URL to the phone's own handler failed on a stock
      // Pixel — nothing claimed a PDF, so the paper simply would not open.
      // An in-app browser renders it here instead, and the owner stays in
      // ORKION rather than being thrown out to whatever app answers.
      const opened = await WebBrowser.openBrowserAsync(link.url, {
        toolbarColor: colors.ink,
        controlsColor: colors.teal,
      }).then(
        () => true,
        () => false
      );
      if (!opened) {
        Alert.alert(t("doc.openFail"), t("doc.linkShortLived"));
        return;
      }
      if (!link.has_file) {
        Alert.alert(
          t("doc.standIn"),
          "No scan of your own paper is filed yet, so a placeholder opened instead. Add a photo or a PDF to replace it."
        );
      }
    } catch (e: any) {
      Alert.alert(t("doc.openFail"), e?.message ?? t("common.tryAgainSoon"));
    } finally {
      setBusyId(null);
    }
  }, []);

  /* ── renew ────────────────────────────────────────────────────────────── */

  const renewDoc = useCallback(async (doc: DocumentItem) => {
    setBusyId(doc.id);
    try {
      const r = await documents.renew(doc.id);
      const lines = [
        r.issuer ? t("doc.issuedBy", { who: r.issuer }) : null,
        r.expiry_date
          ? r.is_expired
            ? t("doc.ranOut", { date: fmtDate(r.expiry_date) })
            : t("doc.runsOut", { date: fmtDate(r.expiry_date) })
          : null,
        r.reminder_queued
          ? "A reminder is already waiting to go out to you, so you will not need to remember this."
          : t("doc.noReminder"),
        t("doc.willOpenRenewal"),
      ].filter(Boolean) as string[];

      Alert.alert(t("doc.renewYour", { name: fmtLabel(r.doc_type).toLowerCase() }), lines.join("\n\n"), [
        { text: "Not now", style: "cancel" },
        {
          text: t("doc.openPage"),
          onPress: async () => {
            const opened = await WebBrowser.openBrowserAsync(r.renewal_url, {
              toolbarColor: colors.ink,
              controlsColor: colors.teal,
            }).then(
              () => true,
              () => false
            );
            if (!opened) {
              Alert.alert(
                t("doc.renewPageFail"),
                "Your phone would not open the link. You can search for the issuer's own site and renew there."
              );
            }
          },
        },
      ]);
    } catch (e: any) {
      Alert.alert(t("doc.renewStartFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setBusyId(null);
    }
  }, []);

  /* ── confirm what the scanner read ────────────────────────────────────── */

  const openCheck = (doc: DocumentItem) => {
    const [y, m, d] = (doc.expiry_date ?? "").split("-");
    setCheck({
      doc,
      number: doc.doc_number ?? "",
      issuer: doc.issuer ?? "",
      day: d ?? "",
      month: m ?? "",
      year: y ?? "",
    });
  };

  const saveCheck = async () => {
    if (!check || saving) return;
    const { doc, number, issuer, day, month, year } = check;

    let expiry: string | undefined;
    if (day || month || year) {
      const d = Number(day);
      const m = Number(month);
      const y = Number(year);
      if (!d || !m || !y || d > 31 || m > 12 || year.length !== 4) {
        Alert.alert(
          t("doc.checkDate"),
          "Please give the day, the month as a number from 1 to 12, and the four-digit year — for example 28, 7, 2027."
        );
        return;
      }
      expiry = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }

    setSaving(true);
    try {
      await documents.confirm(doc.id, {
        ...(number.trim() ? { doc_number: number.trim() } : {}),
        ...(issuer.trim() ? { issuer: issuer.trim() } : {}),
        ...(expiry ? { expiry_date: expiry } : {}),
      });
      setCheck(null);
      await load();
      Alert.alert(
        t("doc.thankYou"),
        "These details are confirmed by you now, so we will act on them rather than on what the scanner guessed."
      );
    } catch (e: any) {
      Alert.alert(t("doc.saveFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setSaving(false);
    }
  };

  /* ── delete ───────────────────────────────────────────────────────────── */

  const deleteDoc = (doc: DocumentItem) => {
    const name = fmtLabel(doc.doc_type);
    const extra = issuerLine(doc);
    Alert.alert(
      t("doc.deleteQ", { name: name.toLowerCase() }),
      [
        extra ? `${name} — ${extra}` : name,
        "This removes it from your glovebox and cannot be undone. Your dealer keeps their own record of the visit it came from.",
      ].join("\n\n"),
      [
        { text: t("appt.keepIt"), style: "cancel" },
        {
          text: t("doc.delete"),
          style: "destructive",
          onPress: async () => {
            setBusyId(doc.id);
            try {
              await documents.delete(doc.id);
              setDocs((prev) => prev.filter((d) => d.id !== doc.id));
            } catch (e: any) {
              Alert.alert(t("doc.deleteFail"), e?.message ?? t("common.tryAgain2"));
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  /* ── add a paper ──────────────────────────────────────────────────────── */

  /**
   * The upload endpoint takes the file itself as multipart form data, which the
   * JSON helpers in the API layer cannot carry, so this one call is made by
   * hand with the same token the layer uses.
   */
  const addPaper = async () => {
    if (uploading) return;
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/*"],
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const file = picked.assets[0];

    setUploading(true);
    try {
      const token = await getOwnerToken();
      const body = new FormData();
      body.append("file", {
        uri: file.uri,
        name: file.name,
        type: file.mimeType || "application/octet-stream",
      } as unknown as Blob);
      body.append("doc_type", "other");
      if (vehicleId) body.append("vehicle_id", vehicleId);

      const path = vehicleId
        ? `/api/v1/documents/vehicle/${vehicleId}/upload`
        : "/api/v1/documents/upload";
      const response = await fetch(`${API_URL}${path}`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body,
      });
      if (!response.ok) throw new Error(t("doc.serverRefused", { code: response.status }));

      await load();
      Alert.alert(
        t("doc.added"),
        "We have read what we can off it. Have a look at the details and correct anything the scanner got wrong."
      );
    } catch (e: any) {
      Alert.alert(t("doc.addFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setUploading(false);
    }
  };

  /* ── rows ─────────────────────────────────────────────────────────────── */

  const renderDoc = (doc: DocumentItem) => {
    const expired = doc.is_expired || (doc.days_to_expiry ?? 0) < 0;
    const soon = !expired && doc.days_to_expiry != null && doc.days_to_expiry <= 30;
    const tone = expired ? colors.red : soon ? colors.amber : colors.teal;
    const beingChecked =
      doc.verified !== true &&
      doc.ocr_confidence != null &&
      doc.ocr_confidence < CONFIDENCE_FLOOR;
    const busy = busyId === doc.id;
    const name = fmtLabel(doc.doc_type);

    return (
      <Card key={doc.id} style={expired ? styles.cardExpired : undefined}>
        <View style={styles.docHead}>
          <View style={styles.docIcon}>
            <Ionicons
              name={(DOC_ICONS[doc.doc_type] ?? "document-outline") as any}
              size={20}
              color={tone}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.docName}>{name}</Text>
            {issuerLine(doc) ? <Text style={styles.docSub}>{issuerLine(doc)}</Text> : null}
            <Text style={[styles.docExpiry, { color: tone }]}>{expiryLine(doc)}</Text>
          </View>
          {busy ? <ActivityIndicator size="small" color={colors.teal} /> : null}
        </View>

        {/* Who has looked at what the scanner read. */}
        <View style={styles.markerRow}>
          <Ionicons
            name={
              doc.verified
                ? "checkmark-circle"
                : beingChecked
                ? "time-outline"
                : "help-circle-outline"
            }
            size={14}
            color={doc.verified ? colors.green : beingChecked ? colors.amber : colors.textMuted}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
          <Text style={styles.markerText}>
            {doc.verified
              ? t("doc.confirmed")
              : beingChecked
              ? t("doc.beingChecked")
              : t("doc.notConfirmed")}
          </Text>
        </View>

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.action}
            onPress={() => openDoc(doc)}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={t("doc.a11yOpen", { name: name.toLowerCase() })}
          >
            <Ionicons name="open-outline" size={14} color={colors.teal} />
            <Text style={styles.actionText}>Open</Text>
          </TouchableOpacity>

          {doc.expiry_date ? (
            <TouchableOpacity
              style={styles.action}
              onPress={() => renewDoc(doc)}
              disabled={busy}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t("doc.a11yRenew", { name: name.toLowerCase() })}
            >
              <Ionicons name="refresh" size={14} color={colors.teal} />
              <Text style={styles.actionText}>{t("doc.renew")}</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.action}
            onPress={() => openCheck(doc)}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={t("doc.a11yCheck", { name: name.toLowerCase() })}
          >
            <Ionicons name="create-outline" size={14} color={colors.teal} />
            <Text style={styles.actionText}>{t("doc.checkDetails")}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.action, styles.actionDanger]}
            onPress={() => deleteDoc(doc)}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={t("doc.a11yDelete", { name: name.toLowerCase() })}
          >
            <Ionicons name="trash-outline" size={14} color={colors.red} />
            <Text style={[styles.actionText, { color: colors.red }]}>{t("doc.delete")}</Text>
          </TouchableOpacity>
        </View>
      </Card>
    );
  };

  const header = (
    <Header
      title={t("doc.title")}
      subtitle={vehicleId ? t("doc.carPapers") : undefined}
      right={
        <TouchableOpacity
          onPress={addPaper}
          disabled={uploading}
          accessibilityRole="button"
          accessibilityLabel={t("doc.addPaper")}
          hitSlop={8}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={colors.teal} />
          ) : (
            <Ionicons name="add-circle-outline" size={24} color={colors.teal} />
          )}
        </TouchableOpacity>
      }
    />
  );

  if (loading) {
    return (
      <View style={styles.flex}>
        {header}
        <ServerBanner />
        <View style={styles.centre}>
          <ActivityIndicator size="large" color={colors.teal} />
          <Text style={styles.centreText}>
            Opening your glovebox. The demo server sleeps when nobody is using it, so the
            first load can take about a minute.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      {header}
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />
        }
      >
        <ServerBanner />

        {failure ? (
          <Card variant="danger">
            <Text style={styles.sectionTitle}>{t("doc.loadFail")}</Text>
            <Text style={styles.bodyText}>{failure}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={refresh}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t("doc.a11yRetry")}
            >
              <Ionicons name="refresh" size={15} color={colors.teal} />
              <Text style={styles.retryText}>{t("cases.tryAgain")}</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {!failure && docs.length === 0 ? (
          <Card>
            <Text style={styles.sectionTitle}>{t("doc.empty")}</Text>
            <Text style={styles.bodyText}>
              This is where the car's papers live: insurance, registration, the pollution
              certificate, the warranty card, your invoices. Keep them here and you can
              show any of them at a check post without digging through the dashboard, and
              we will tell you before one runs out instead of after.
            </Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={addPaper}
              disabled={uploading}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t("doc.addFirst")}
            >
              <Ionicons name="add-circle-outline" size={15} color={colors.teal} />
              <Text style={styles.retryText}>{t("doc.addFirst")}</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {sections.map((section) => (
          <View key={section.key} style={styles.section}>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            <Text style={styles.sectionNote}>{section.note}</Text>
            {section.docs.map(renderDoc)}
          </View>
        ))}
      </ScrollView>

      {/* The person-checks-the-scan loop. */}
      <Modal
        visible={check !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setCheck(null)}
      >
        <Pressable style={styles.backdrop} onPress={() => setCheck(null)}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.sheetWrap}
          >
            <Pressable style={styles.sheet} onPress={() => {}}>
              <Text style={styles.sheetTitle}>
                {check ? t("doc.checkYour", { name: fmtLabel(check.doc.doc_type).toLowerCase() }) : ""}
              </Text>
              <Text style={styles.bodyText}>
                We read these off the page. Correct anything that is wrong — what you
                confirm here is what we act on.
              </Text>

              <Text style={styles.fieldLabel}>{t("doc.number")}</Text>
              <TextInput
                value={check?.number ?? ""}
                onChangeText={(v) => setCheck((c) => (c ? { ...c, number: v } : c))}
                style={styles.input}
                placeholder={t("doc.numberPh")}
                placeholderTextColor={colors.textFaint}
                autoCapitalize="characters"
                accessibilityLabel={t("doc.a11yNumber")}
              />

              <Text style={styles.fieldLabel}>{t("doc.issuer")}</Text>
              <TextInput
                value={check?.issuer ?? ""}
                onChangeText={(v) => setCheck((c) => (c ? { ...c, issuer: v } : c))}
                style={styles.input}
                placeholder={t("doc.issuerPh")}
                placeholderTextColor={colors.textFaint}
                accessibilityLabel={t("doc.a11yIssuer")}
              />

              <Text style={styles.fieldLabel}>{t("doc.expiry")}</Text>
              <View style={styles.dateRow}>
                <TextInput
                  value={check?.day ?? ""}
                  onChangeText={(v) =>
                    setCheck((c) => (c ? { ...c, day: v.replace(/\D/g, "").slice(0, 2) } : c))
                  }
                  style={[styles.input, styles.dateInput]}
                  placeholder="28"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="number-pad"
                  accessibilityLabel={t("doc.a11yDay")}
                />
                <TextInput
                  value={check?.month ?? ""}
                  onChangeText={(v) =>
                    setCheck((c) => (c ? { ...c, month: v.replace(/\D/g, "").slice(0, 2) } : c))
                  }
                  style={[styles.input, styles.dateInput]}
                  placeholder="7"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="number-pad"
                  accessibilityLabel={t("doc.a11yMonth")}
                />
                <TextInput
                  value={check?.year ?? ""}
                  onChangeText={(v) =>
                    setCheck((c) => (c ? { ...c, year: v.replace(/\D/g, "").slice(0, 4) } : c))
                  }
                  style={[styles.input, styles.dateInputYear]}
                  placeholder="2027"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="number-pad"
                  accessibilityLabel={t("doc.a11yYear")}
                />
              </View>
              <Text style={styles.hint}>
                Day, month as a number, then the year.
                {check?.day && check?.month && check?.year
                  ? ` That reads as ${check.day} ${
                      MONTH_KEYS[Number(check.month) - 1] ? t(MONTH_KEYS[Number(check.month) - 1]) : "—"
                    } ${check.year}.`
                  : " Leave these blank if the paper has no expiry."}
              </Text>

              <View style={styles.sheetActions}>
                <TouchableOpacity
                  style={styles.sheetCancel}
                  onPress={() => setCheck(null)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={t("doc.leaveAsIs")}
                >
                  <Text style={styles.sheetCancelText}>{t("doc.leaveIt")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.sheetSave}
                  onPress={saveCheck}
                  disabled={saving}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={t("doc.confirmDetails")}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={colors.midnight} />
                  ) : (
                    <Text style={styles.sheetSaveText}>{t("doc.theseRight")}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  centre: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: spacing.md },
  centreText: { ...typography.small, textAlign: "center", lineHeight: 18 },

  section: { gap: spacing.sm },
  sectionTitle: { ...typography.h3 },
  sectionNote: { ...typography.caption, lineHeight: 15 },
  bodyText: { ...typography.small, color: colors.text, marginTop: 4, lineHeight: 18 },

  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}18`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  retryText: { color: colors.teal, fontWeight: "600", fontSize: 14 },

  cardExpired: { borderColor: `${colors.red}55` },
  docHead: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  docIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: "rgba(255,255,255,0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  docName: { ...typography.body, fontWeight: "700" },
  docSub: { ...typography.caption, marginTop: 2 },
  docExpiry: { ...typography.small, marginTop: 4, fontWeight: "600", lineHeight: 17 },

  markerRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  markerText: { ...typography.caption, flex: 1, lineHeight: 15 },

  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
    backgroundColor: `${colors.teal}12`,
  },
  actionDanger: { borderColor: `${colors.red}40`, backgroundColor: `${colors.red}10` },
  actionText: { color: colors.teal, fontSize: 12, fontWeight: "600" },

  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  sheetWrap: { width: "100%" },
  sheet: {
    backgroundColor: colors.navy,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    padding: spacing.md,
    paddingBottom: spacing.lg,
  },
  sheetTitle: { ...typography.h3 },
  fieldLabel: { ...typography.caption, marginTop: spacing.md, marginBottom: 4 },
  input: {
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
  },
  dateRow: { flexDirection: "row", gap: spacing.sm },
  dateInput: { width: 64, textAlign: "center" },
  dateInputYear: { width: 86, textAlign: "center" },
  hint: { ...typography.caption, marginTop: 6, lineHeight: 15 },

  sheetActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  sheetCancel: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: "center",
  },
  sheetCancelText: { ...typography.body, color: colors.textMuted, fontWeight: "600" },
  sheetSave: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: radius.md,
    backgroundColor: colors.teal,
    alignItems: "center",
  },
  sheetSaveText: { fontSize: 15, fontWeight: "700", color: colors.midnight },
});
