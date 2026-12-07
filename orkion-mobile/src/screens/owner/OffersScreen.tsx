import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  Linking,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { offers as offersApi } from "@/api";
import type { Offer, OffersResponse } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import WhyChip from "@/components/WhyChip";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";
import { fmtDate, fmtRupees } from "@/lib/format";

/** The outcome the backend returned after "Add to my next visit". */
interface AcceptOutcome {
  outcome: "added_to_visit" | "order_created";
  appointmentId: string | null;
  paymentLink: string | null;
  title: string;
  message: string;
}

const RULE_ICON: Record<string, string> = {
  rough_road: "trail-sign-outline",
  monsoon: "rainy-outline",
  heat: "sunny-outline",
  highway: "speedometer-outline",
  city_stop_go: "car-outline",
  dust: "cloud-outline",
};

function iconFor(ruleCode: string | null): string {
  if (!ruleCode) return "pricetag-outline";
  const key = Object.keys(RULE_ICON).find((k) => ruleCode.includes(k));
  return key ? RULE_ICON[key] : "pricetag-outline";
}

export default function OffersScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<any>();
  const [data, setData] = useState<OffersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState<AcceptOutcome | null>(null);
  const [declined, setDeclined] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await offersApi.list();
      setData(res);
      setAccepted(null);
      setDeclined(false);
    } catch (e: any) {
      Alert.alert(t("offers.loadFail"), e?.message ?? t("common.tryAgain2"));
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

  const onAccept = async (offer: Offer) => {
    setBusy(true);
    try {
      const res = await offersApi.accept(offer.id);
      setAccepted({
        outcome: res.outcome,
        appointmentId: res.appointment_id ?? null,
        paymentLink: res.payment_link ?? null,
        title: res.title ?? offer.title,
        message: res.message ?? "",
      });
    } catch (e: any) {
      Alert.alert(t("offers.addFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setBusy(false);
    }
  };

  const onDecline = async (offer: Offer) => {
    setBusy(true);
    try {
      await offersApi.decline(offer.id);
      setDeclined(true);
    } catch (e: any) {
      Alert.alert(t("offers.recordFail"), e?.message ?? t("common.tryAgain2"));
    } finally {
      setBusy(false);
    }
  };

  const openPaymentLink = async (link: string) => {
    try {
      const ok = await Linking.canOpenURL(link);
      if (!ok) {
        Alert.alert(t("offers.paymentLink"), link);
        return;
      }
      await Linking.openURL(link);
    } catch {
      Alert.alert(t("offers.paymentLink"), link);
    }
  };

  if (loading) return <Spinner />;

  const offer: Offer | null = data?.offers?.[0] ?? null;
  const held = data?.held ?? false;

  return (
    <View style={styles.flex}>
      <Header title={t("offers.screenTitle")} subtitle={t("offers.subtitle")} />
      <ScrollView
        contentContainerStyle={styles.container}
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
        {/* ---------- After "Add to my next visit" ---------- */}
        {accepted ? (
          <Card variant="highlight">
            <View style={styles.row}>
              <Ionicons name="checkmark-circle" size={20} color={colors.teal} />
              <Text style={styles.acceptedTitle}>
                {accepted.outcome === "added_to_visit"
                  ? t("offers.added")
                  : t("offers.orderCreated")}
              </Text>
            </View>

            <Text style={styles.acceptedBody}>
              {accepted.message ||
                (accepted.outcome === "added_to_visit"
                  ? `${accepted.title} will be fitted at your next booked visit.`
                  : `${accepted.title} has been ordered.`)}
            </Text>

            {accepted.outcome === "added_to_visit" && accepted.appointmentId ? (
              <Button
                label={t("offers.openVisit")}
                variant="secondary"
                onPress={() =>
                  navigation.navigate("Appointment", {
                    appointmentId: accepted.appointmentId,
                  })
                }
                style={{ marginTop: spacing.md }}
              />
            ) : null}

            {accepted.outcome === "order_created" && accepted.paymentLink ? (
              <>
                <Text style={styles.linkNote}>
                  You have no visit booked, so this was set up as an order. Pay here
                  and the part is reserved for you.
                </Text>
                <Text
                  style={styles.linkText}
                  accessibilityRole="text"
                  numberOfLines={2}
                >
                  {accepted.paymentLink}
                </Text>
                <Button
                  label={t("offers.openPayment")}
                  onPress={() => openPaymentLink(accepted.paymentLink as string)}
                  style={{ marginTop: spacing.md }}
                />
              </>
            ) : null}
          </Card>
        ) : null}

        {/* ---------- After "Not for me" ---------- */}
        {declined ? (
          <Card>
            <View style={styles.row}>
              <Ionicons name="close-circle-outline" size={20} color={colors.textMuted} />
              <Text style={styles.declinedText}>
                Noted. This one will not come back, and nothing takes its place today.
              </Text>
            </View>
          </Card>
        ) : null}

        {/* ---------- Held ---------- */}
        {!accepted && !declined && held ? (
          <Card variant="danger">
            <View style={styles.row}>
              <Ionicons name="pause-circle-outline" size={20} color={colors.red} />
              <Text style={styles.holdTitle}>{t("offers.onHold")}</Text>
            </View>
            <Text style={styles.holdBody}>
              {data?.hold_reason ?? t("offers.ruleHold")}
            </Text>
            {data?.plain?.length ? (
              <View style={styles.plainBox}>
                {data.plain.map((line, i) => (
                  <View key={`${i}-${line}`} style={styles.plainRow}>
                    <Text style={styles.bullet}>·</Text>
                    <Text style={styles.plainText}>{line}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            <WhyChip ruleIds={data?.rule_ids ?? []} plain={data?.plain ?? []} />
          </Card>
        ) : null}

        {/* ---------- Nothing fits, and nothing is held ---------- */}
        {!accepted && !declined && !held && !offer ? (
          <Card>
            <View style={styles.row}>
              <Ionicons name="checkmark-done-outline" size={20} color={colors.teal} />
              <Text style={styles.quietTitle}>{t("offers.nothing")}</Text>
            </View>
            <Text style={styles.quietBody}>
              Nothing about your roads or the season ahead calls for anything right
              now. Saying nothing is an answer here, not a gap — you will hear from
              ORKION when your own driving makes something worth fitting.
            </Text>
          </Card>
        ) : null}

        {/* ---------- The one live offer ---------- */}
        {!accepted && !declined && offer ? (
          <Card style={styles.offerCard}>
            <View style={styles.offerHead}>
              <View style={styles.iconWrap}>
                <Ionicons
                  name={iconFor(offer.rule_code) as any}
                  size={20}
                  color={colors.teal}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.offerTitle}>{offer.title}</Text>
                <Text style={styles.offerSince}>
                  Raised {fmtDate(offer.created_at)}
                </Text>
              </View>
              <Text style={styles.price}>{fmtRupees(offer.price)}</Text>
            </View>

            {offer.body ? <Text style={styles.offerBody}>{offer.body}</Text> : null}

            {offer.reason ? (
              <View style={styles.reasonBox}>
                <Ionicons
                  name="information-circle-outline"
                  size={14}
                  color={colors.teal}
                />
                <Text style={styles.reason}>{offer.reason}</Text>
              </View>
            ) : null}

            <WhyChip decisionId={offer.decision_id} />

            <Button
              label={t("offers.addToVisit")}
              onPress={() => onAccept(offer)}
              loading={busy}
              style={{ marginTop: spacing.md }}
            />
            <Button
              label={t("offers.notForMe")}
              variant="ghost"
              disabled={busy}
              onPress={() => onDecline(offer)}
              style={{ marginTop: spacing.xs }}
            />
          </Card>
        ) : null}

        <Text style={styles.footnote}>
          {`ORKION keeps ${
            (data?.max_live ?? 1) === 1 ? "one offer" : `${data?.max_live} offers`
          } live at a time, and none at all while a complaint is open.`}
          {data?.as_of ? ` Checked ${fmtDate(data.as_of)}.` : ""}
          {" Turn these off any time in Preferences."}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },

  acceptedTitle: { ...typography.h3, color: colors.teal, flex: 1 },
  acceptedBody: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: spacing.sm,
    lineHeight: 20,
  },
  linkNote: {
    ...typography.small,
    marginTop: spacing.md,
    lineHeight: 18,
  },
  linkText: {
    ...typography.caption,
    color: colors.teal,
    marginTop: spacing.xs,
  },

  declinedText: { ...typography.body, color: colors.textMuted, flex: 1, lineHeight: 19 },

  holdTitle: { ...typography.h3, color: colors.red, flex: 1 },
  holdBody: { ...typography.body, marginTop: spacing.sm, lineHeight: 20 },
  plainBox: { marginTop: spacing.sm, gap: 2 },
  plainRow: { flexDirection: "row", gap: 6 },
  bullet: { ...typography.small, color: colors.textFaint },
  plainText: { ...typography.small, flex: 1, lineHeight: 18 },

  quietTitle: { ...typography.h3, flex: 1 },
  quietBody: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: spacing.sm,
    lineHeight: 20,
  },

  offerCard: {},
  offerHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: `${colors.teal}18`,
    alignItems: "center",
    justifyContent: "center",
  },
  offerTitle: { ...typography.h3 },
  offerSince: { ...typography.caption, marginTop: 2 },
  price: { ...typography.h3, color: colors.teal },
  offerBody: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: spacing.md,
    lineHeight: 20,
  },
  reasonBox: {
    flexDirection: "row",
    gap: 6,
    marginTop: spacing.md,
    padding: spacing.sm,
    backgroundColor: `${colors.teal}12`,
    borderRadius: radius.sm,
  },
  reason: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },

  footnote: {
    ...typography.caption,
    textAlign: "center",
    lineHeight: 16,
    marginTop: spacing.sm,
  },
});
