import React, { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { journey } from "@/api";
import type { Offer } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Button from "@/components/Button";
import Spinner from "@/components/Spinner";
import { colors, radius, spacing, typography } from "@/theme";

const CATEGORY_ICON: Record<string, string> = {
  protection: "shield-checkmark-outline",
  safety: "medkit-outline",
  utility: "cube-outline",
  convenience: "car-outline",
  seasonal: "partly-sunny-outline",
};

export default function OffersScreen() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [held, setHeld] = useState(false);
  const [holdReason, setHoldReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [accepted, setAccepted] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const data = await journey.offers();
      setOffers(data.offers);
      setHeld(data.held);
      setHoldReason(data.hold_reason);
    } catch (e: any) {
      Alert.alert("Could not load offers", e.message);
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

  const accept = (offer: Offer) => {
    Alert.alert(
      offer.title,
      `${offer.reason}\n\nAdd this to your next visit for Rs ${offer.price.toLocaleString("en-IN")}?`,
      [
        { text: "Not now", style: "cancel" },
        {
          text: "Add to visit",
          onPress: () => {
            setAccepted((prev) => [...prev, offer.id]);
            Alert.alert(
              "Added",
              "This will appear as a fitting line on your next booked visit."
            );
          },
        },
      ]
    );
  };

  if (loading) return <Spinner />;

  return (
    <View style={styles.flex}>
      <Header title="Offers" subtitle="Matched to how you drive" />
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
        {held ? (
          <Card variant="danger">
            <View style={styles.row}>
              <Ionicons name="pause-circle-outline" size={20} color={colors.red} />
              <Text style={styles.holdText}>{holdReason}</Text>
            </View>
          </Card>
        ) : offers.length === 0 ? (
          <Card>
            <Text style={styles.empty}>
              Nothing fits your driving right now. We would rather stay quiet than
              send an offer that does not suit your car.
            </Text>
          </Card>
        ) : (
          <>
            <Text style={styles.intro}>
              Each of these was picked from your own driving and the season ahead.
            </Text>
            {offers.map((offer) => {
              const isAccepted = accepted.includes(offer.id);
              return (
                <Card key={offer.id} style={styles.offerCard}>
                  <View style={styles.offerHead}>
                    <View style={styles.iconWrap}>
                      <Ionicons
                        name={(CATEGORY_ICON[offer.category] ?? "pricetag-outline") as any}
                        size={20}
                        color={colors.teal}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.offerTitle}>{offer.title}</Text>
                      <Text style={styles.offerCategory}>{offer.category.toUpperCase()}</Text>
                    </View>
                    <Text style={styles.price}>Rs {offer.price.toLocaleString("en-IN")}</Text>
                  </View>

                  <View style={styles.reasonBox}>
                    <Ionicons name="information-circle-outline" size={14} color={colors.textMuted} />
                    <Text style={styles.reason}>{offer.reason}</Text>
                  </View>

                  <Text style={styles.fitAt}>{offer.fit_at}</Text>

                  <Button
                    label={isAccepted ? "Added to your next visit" : "Add to next visit"}
                    variant={isAccepted ? "secondary" : "primary"}
                    disabled={isAccepted}
                    onPress={() => accept(offer)}
                    style={{ marginTop: spacing.md }}
                  />
                </Card>
              );
            })}
          </>
        )}

        <Text style={styles.footnote}>
          You will see at most three at a time, and none at all while a complaint is
          open. Turn these off any time in Preferences.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  intro: { ...typography.small, lineHeight: 18 },
  empty: { ...typography.body, color: colors.textMuted, textAlign: "center", lineHeight: 20 },
  holdText: { ...typography.body, color: colors.red, flex: 1, lineHeight: 19 },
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
  offerCategory: { ...typography.caption, marginTop: 2, letterSpacing: 0.5 },
  price: { ...typography.h3, color: colors.teal },
  reasonBox: {
    flexDirection: "row",
    gap: 6,
    marginTop: spacing.md,
    padding: spacing.sm,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.sm,
  },
  reason: { ...typography.small, color: colors.text, flex: 1, lineHeight: 18 },
  fitAt: { ...typography.caption, marginTop: spacing.sm },
  footnote: {
    ...typography.caption,
    textAlign: "center",
    lineHeight: 16,
    marginTop: spacing.sm,
  },
});
