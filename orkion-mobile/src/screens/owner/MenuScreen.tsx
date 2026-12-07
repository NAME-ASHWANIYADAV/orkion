/**
 * More — everything that is not one of the four tabs.
 *
 * The tab bar holds the four things an owner does weekly. This holds the rest,
 * grouped the way an owner thinks about the car rather than the way the API is
 * laid out: what it is doing now, what owning it involves, and who to ask.
 *
 * It is dark on purpose. The page behind it is paper; this reads as the drawer
 * pulled over it, which is also why the advisor sits pinned at the bottom —
 * the last line of the menu is a person, not another link.
 */
import React, { useCallback, useState } from "react";
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { clearTokens, documents, journey, owner } from "@/api";
import type { JourneyHome, OwnerProfile } from "@/api";
import { useI18n } from "@/i18n";
import { colors, radius, spacing, typography } from "@/theme";

interface Row {
  label: string;
  /** The string table key; `label` stays as the English fallback and the id. */
  tkey: string;
  icon: string;
  screen?: string;
  badge?: number;
  tag?: string;
  action?: "sign-out";
}

const GROUPS: Array<{ title: string; tkey: string; rows: Row[] }> = [
  {
    title: "Overview", tkey: "menu.group.overview",
    rows: [
      { label: "My car", tkey: "menu.myCar", icon: "cube-outline", screen: "VehicleProfile" },
      { label: "Health report", tkey: "menu.health", icon: "heart-outline", screen: "VehicleProfile" },
      { label: "Driving insights", tkey: "menu.insights", icon: "pulse-outline", screen: "Trips" },
    ],
  },
  {
    title: "Ownership", tkey: "menu.group.ownership",
    rows: [
      { label: "Service & bookings", tkey: "menu.service", icon: "construct-outline", screen: "Service" },
      { label: "12-month plan", tkey: "menu.plan", icon: "calendar-outline", screen: "Timeline" },
      { label: "Glovebox", tkey: "menu.glovebox", icon: "document-text-outline", screen: "Documents" },
      { label: "Warranty", tkey: "menu.warranty", icon: "shield-checkmark-outline", screen: "Warranty" },
      { label: "Trade-in value", tkey: "menu.tradeIn", icon: "trending-up-outline", screen: "TradeIn" },
    ],
  },
  {
    title: "Rewards & help", tkey: "menu.group.rewards",
    rows: [
      { label: "Loyalty & rewards", tkey: "menu.loyalty", icon: "gift-outline", screen: "Rewards" },
      { label: "Offers", tkey: "menu.offers", icon: "pricetag-outline", screen: "Offers" },
      { label: "Ask ORKION", tkey: "menu.ask", icon: "sparkles-outline", screen: "Chat", tag: "AI" },
      { label: "Support cases", tkey: "menu.cases", icon: "chatbox-ellipses-outline", screen: "Cases" },
      { label: "Preferences & privacy", tkey: "menu.preferences", icon: "settings-outline", screen: "Preferences" },
    ],
  },
];

export default function MenuScreen() {
  const navigation = useNavigation<any>();
  const { t } = useI18n();
  const [me, setMe] = useState<OwnerProfile | null>(null);
  const [home, setHome] = useState<JourneyHome | null>(null);
  const [papers, setPapers] = useState(0);

  const load = useCallback(async () => {
    const [profile, h, docs] = await Promise.all([
      owner.getProfile().catch(() => null),
      journey.home().catch(() => null),
      documents.my().catch(() => null),
    ]);
    if (profile) setMe(profile);
    if (h) setHome(h);
    const list = Array.isArray(docs) ? docs : (docs as any)?.documents ?? [];
    // The badge counts only papers that actually need the owner to do
    // something, so a quiet glovebox shows no number at all.
    setPapers(
      list.filter((d: any) => d?.status === "expired" || d?.status === "due_soon").length
    );
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const name = me?.full_name || t("menu.account");
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  const car = home?.vehicle;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* -------------------------------------------------- the person */}
        <View style={styles.headRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{letters || "··"}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            <Text style={styles.tier}>
              {home?.loyalty?.tier
                ? t("menu.member", { tier: home.loyalty.tier })
                : t("menu.member", { tier: "" }).trim()}{" · "}
              {t("menu.points", { n: home?.loyalty?.points ?? 0 })}
            </Text>
          </View>
        </View>

        {/* ----------------------------------------------------- the car */}
        {car ? (
          <TouchableOpacity
            style={styles.carRow}
            activeOpacity={0.85}
            onPress={() => navigation.navigate("VehicleProfile")}
          >
            <View style={styles.carIcon}>
              <Ionicons name="car-sport" size={17} color={colors.teal} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.carName} numberOfLines={1}>
                {[car.make, car.model].filter(Boolean).join(" ")}
              </Text>
              <Text style={styles.carReg} numberOfLines={1}>
                {car.reg_number ?? `${car.year}`}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={colors.inkFaint} />
          </TouchableOpacity>
        ) : null}

        {/* --------------------------------------------------- the links */}
        {GROUPS.map((group) => (
          <View key={group.title} style={{ gap: 2 }}>
            <Text style={styles.groupTitle}>{t(group.tkey).toUpperCase()}</Text>
            {group.rows.map((row) => (
              <TouchableOpacity
                key={row.label}
                style={styles.row}
                activeOpacity={0.8}
                onPress={() => row.screen && navigation.navigate(row.screen)}
              >
                <Ionicons name={row.icon as any} size={19} color={colors.inkMuted} />
                <Text style={styles.rowLabel}>{t(row.tkey)}</Text>
                {row.tag ? (
                  <View style={styles.tag}>
                    <Text style={styles.tagText}>{row.tag}</Text>
                  </View>
                ) : null}
                {row.label === "Glovebox" && papers > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{papers}</Text>
                  </View>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        ))}

        {/* ------------------------------------------------- the advisor */}
        <View style={styles.advisor}>
          <View style={styles.advisorAvatar}>
            <Ionicons name="person" size={16} color={colors.inkText} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.advisorName}>{t("menu.advisor")}</Text>
            <Text style={styles.advisorSub}>
              {home?.open_complaint ? t("menu.advisorOpen") : t("menu.advisorHours")}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.advisorBtn}
            onPress={() => Linking.openURL("tel:+911140000000")}
            accessibilityLabel={t("menu.a11yCall")}
          >
            <Ionicons name="call" size={16} color={colors.inkText} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.advisorBtn, { backgroundColor: colors.teal }]}
            onPress={() => navigation.navigate("Chat")}
            accessibilityLabel={t("menu.a11yMessage")}
          >
            <Ionicons name="chatbubble-ellipses" size={16} color="#fff" />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.signOut}
          onPress={async () => {
            await clearTokens();
            navigation.reset({ index: 0, routes: [{ name: "Login" }] });
          }}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.red} />
          <Text style={styles.signOutText}>{t("menu.signOut")}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.inkDeep },
  scroll: { padding: spacing.md, paddingTop: spacing.xl + spacing.sm, gap: spacing.md },

  headRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2 },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: radius.full,
    backgroundColor: colors.teal,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontWeight: "800", fontSize: 15 },
  name: { fontSize: 19, fontWeight: "700", color: colors.inkText },
  tier: { fontSize: 12, color: colors.orange, fontWeight: "600", marginTop: 1 },

  carRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    backgroundColor: colors.inkCard,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.inkBorder,
    padding: spacing.sm + 4,
  },
  carIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: "rgba(0,169,143,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  carName: { fontSize: 14, fontWeight: "700", color: colors.inkText },
  carReg: { fontSize: 12, color: colors.inkMuted },

  groupTitle: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkFaint,
    letterSpacing: 1.1,
    marginTop: spacing.sm,
    marginBottom: 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    paddingVertical: 13,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radius.md,
  },
  rowLabel: { flex: 1, fontSize: 15, color: colors.inkText, fontWeight: "500" },
  tag: {
    backgroundColor: "rgba(0,169,143,0.2)",
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  tagText: { fontSize: 10, fontWeight: "800", color: colors.teal },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: colors.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontSize: 11, fontWeight: "800", color: "#fff" },

  advisor: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.inkCard,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.inkBorder,
    padding: spacing.sm + 4,
    marginTop: spacing.sm,
  },
  advisorAvatar: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  advisorName: { fontSize: 14, fontWeight: "700", color: colors.inkText },
  advisorSub: { fontSize: 11, color: colors.inkMuted },
  advisorBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },

  signOut: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: spacing.md,
  },
  signOutText: { color: colors.red, fontWeight: "700", fontSize: 14 },
});
