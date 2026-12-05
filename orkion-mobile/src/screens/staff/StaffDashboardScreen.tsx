/**
 * The advisor's morning.
 *
 * The audit caught the header saying "2 open cases" while the board showed
 * one. Nothing here reads a separate counter: every number on this screen is
 * the length of the very list the tile opens, fetched from the same call that
 * fills that list. If the two could ever disagree, the number would not be here.
 *
 * Role matters. A service advisor sees their own store's work; a manager and a
 * dealer admin also get the dealer's numbers and the demo panel. What a role
 * cannot act on is absent, not greyed out and not a dead button.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, clearTokens, demo, staff } from "@/api";
import type { CaseItem, Customer, StaffIdentity, StaffTask } from "@/api";
import Card from "@/components/Card";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */

/**
 * The conversation rows the console reads carry the owner's name, who holds
 * the thread and the case behind it. `src/api/index.ts` declares an older
 * shape for this endpoint, so the fields the server actually sends are typed
 * here and reported back rather than invented into the API layer.
 */
interface ThreadRow {
  id: string;
  customer_id: string;
  owner_name?: string | null;
  unread?: number;
  held?: boolean;
  held_by?: { id: string; name: string | null } | null;
  last_message?: { content?: string | null } | null;
}

/** The task fields the server sends beyond the declared `StaffTask`. */
type TaskRow = StaffTask & {
  owner_name?: string | null;
  assigned_to_id?: string | null;
  assigned_role?: string | null;
};

/** Roles that may read the dealer's numbers, and the demo panel's two. */
const REPORT_ROLES = ["service_manager", "dealer_admin"];
const PANEL_ROLES = ["service_manager", "dealer_admin"];
const TRADE_IN_ROLES = ["salesperson", "service_manager", "dealer_admin"];

const OUTSTANDING = ["open", "claimed"];

function list<T>(payload: T[] | Record<string, unknown>, key: string): T[] {
  if (Array.isArray(payload)) return payload;
  const inner = (payload as Record<string, unknown>)?.[key];
  return Array.isArray(inner) ? (inner as T[]) : [];
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role cannot open this.";
    if (e.status === 404) return "Nothing here yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

/** A date-only comparison against the day the app believes it is. */
function startOfDay(value: string): number {
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export default function StaffDashboardScreen() {
  const navigation = useNavigation<any>();
  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [leads, setLeads] = useState<TaskRow[] | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [identity, caseRows, taskPayload, threadPayload, customerPayload] = await Promise.all([
        staff.me(),
        staff.listCases(),
        staff.tasks(),
        staff.conversations(),
        staff.customers(),
      ]);
      setMe(identity);
      setCases(caseRows);
      setTasks(list<TaskRow>(taskPayload as any, "tasks"));
      setThreads(list<ThreadRow>(threadPayload as any, "conversations"));
      setCustomers(list<Customer>(customerPayload as any, "customers"));

      // The demo clock moves every date in the app, so "due today" has to be
      // measured against the day the server thinks it is. Only a manager may
      // read the clock; everyone else falls back to the device's date.
      if (PANEL_ROLES.includes(identity.role)) {
        const state = await demo.state().catch(() => null);
        setToday(state?.clock?.effective_date ?? null);
      } else {
        setToday(null);
      }

      // The trade-in queue belongs to sales. An advisor simply does not see it.
      // Only the ones still to call are counted, which is exactly what the
      // trade-in screen opens on, so the tile and that list always match.
      if (TRADE_IN_ROLES.includes(identity.role)) {
        const leadPayload = await staff.tradeInLeads().catch(() => null);
        setLeads(
          leadPayload
            ? list<TaskRow>(leadPayload as any, "leads").filter((l) => l.status !== "done")
            : null
        );
      } else {
        setLeads(null);
      }
    } catch (e) {
      setError(explain(e, "Could not load your morning."));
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

  const now = today ? startOfDay(today) : startOfDay(new Date().toISOString());

  const openTasks = useMemo(
    () => tasks.filter((t) => OUTSTANDING.includes(t.status)),
    [tasks]
  );
  const dueToday = useMemo(
    () => openTasks.filter((t) => t.due_at && startOfDay(t.due_at) <= now),
    [openTasks, now]
  );
  const held = useMemo(() => threads.filter((t) => t.held), [threads]);
  const urgentTasks = useMemo(
    () => openTasks.filter((t) => t.priority === "urgent" || t.priority === "high"),
    [openTasks]
  );

  const nameOf = useCallback(
    (customerId?: string | null) =>
      customers.find((c) => c.id === customerId)?.full_name ?? "this owner",
    [customers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [search, customers]);

  const signOut = () => {
    Alert.alert("Sign out", "You will need your staff email and password to come back.", [
      { text: "Stay signed in", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: async () => {
          await clearTokens();
          navigation.replace("Login");
        },
      },
    ]);
  };

  const canReport = !!me && REPORT_ROLES.includes(me.role);
  const canPanel = !!me && PANEL_ROLES.includes(me.role);

  const tiles: Array<{ label: string; value: number; tone: string; go: () => void }> = [
    {
      label: "Open cases",
      value: cases.length,
      tone: colors.orange,
      go: () => navigation.navigate("StaffCases"),
    },
    {
      label: "With a person",
      value: held.length,
      tone: colors.teal,
      go: () => navigation.navigate("Conversations", { initialFilter: "held" }),
    },
    {
      label: "Due today",
      value: dueToday.length,
      tone: colors.blue,
      go: () => navigation.navigate("Tasks", { initialDue: "today" }),
    },
  ];
  if (leads) {
    tiles.push({
      label: "Trade-in asks",
      value: leads.length,
      tone: colors.purple,
      go: () => navigation.navigate("TradeInLeads"),
    });
  }

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.logo}>
            <Text style={{ color: colors.teal }}>ORK</Text>ION
          </Text>
          <Text style={styles.logoSub}>
            {me
              ? `${me.full_name} · ${me.role_label ?? fmtLabel(me.role)}${
                  me.store_name ? ` · ${me.store_name}` : ""
                }`
              : "Staff console"}
          </Text>
        </View>
        <TouchableOpacity onPress={signOut} hitSlop={8}>
          <Text style={styles.signOut}>Sign out</Text>
        </TouchableOpacity>
      </View>

      <ServerBanner />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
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
            <Text style={styles.muted}>Loading your morning…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when nobody is using it and can take a minute to wake.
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
        ) : (
          <>
            <Text style={styles.sectionLabel}>Today</Text>
            <View style={styles.tileRow}>
              {tiles.map((tile) => (
                <TouchableOpacity
                  key={tile.label}
                  style={styles.tile}
                  activeOpacity={0.8}
                  onPress={tile.go}
                >
                  <Text style={[styles.tileValue, { color: tile.tone }]}>{tile.value}</Text>
                  <Text style={styles.tileLabel}>{tile.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.footnote}>
              Every number here is the length of the list it opens
              {today ? `, counted against ${fmtDate(today)}` : ""}.
            </Text>

            <Text style={styles.sectionLabel}>Needs you first</Text>
            {held.length === 0 && urgentTasks.length === 0 ? (
              <Card>
                <Text style={styles.muted}>
                  Nothing is waiting on a person. ORKION is answering the rest.
                </Text>
              </Card>
            ) : (
              <>
                {held.slice(0, 4).map((thread) => (
                  <TouchableOpacity
                    key={thread.id}
                    activeOpacity={0.85}
                    onPress={() =>
                      navigation.navigate("Conversations", {
                        initialFilter: "held",
                        openConversationId: thread.id,
                      })
                    }
                  >
                    <Card style={styles.row}>
                      <Ionicons name="chatbubble-ellipses" size={18} color={colors.teal} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>
                          {thread.owner_name ?? nameOf(thread.customer_id)}
                        </Text>
                        <Text style={styles.muted} numberOfLines={1}>
                          {thread.held_by?.name
                            ? `${thread.held_by.name} is on this thread`
                            : "A person holds this thread"}
                          {thread.unread ? ` · ${thread.unread} unread` : ""}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                    </Card>
                  </TouchableOpacity>
                ))}
                {urgentTasks.slice(0, 4).map((task) => (
                  <TouchableOpacity
                    key={task.id}
                    activeOpacity={0.85}
                    onPress={() => navigation.navigate("Tasks")}
                  >
                    <Card style={styles.row}>
                      <Ionicons
                        name="alert-circle"
                        size={18}
                        color={task.priority === "urgent" ? colors.red : colors.orange}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>{task.title}</Text>
                        <Text style={styles.muted} numberOfLines={1}>
                          {fmtLabel(task.task_type)}
                          {task.owner_name ? ` · ${task.owner_name}` : ""}
                          {task.due_at ? ` · due ${fmtRelative(task.due_at)}` : ""}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                    </Card>
                  </TouchableOpacity>
                ))}
              </>
            )}

            <Text style={styles.sectionLabel}>Open</Text>
            <View style={styles.linkWrap}>
              {[
                { label: "Cases board", icon: "albums-outline", to: "StaffCases", show: true },
                { label: "Conversations", icon: "chatbubbles-outline", to: "Conversations", show: true },
                { label: "Tasks", icon: "list-outline", to: "Tasks", show: true },
                {
                  label: "Trade-in asks",
                  icon: "trending-up-outline",
                  to: "TradeInLeads",
                  show: !!leads,
                },
                {
                  label: "Dealer numbers",
                  icon: "stats-chart-outline",
                  to: "StaffInsights",
                  show: canReport,
                },
                { label: "Demo panel", icon: "options-outline", to: "DemoPanel", show: canPanel },
              ]
                .filter((l) => l.show)
                .map((l) => (
                  <TouchableOpacity
                    key={l.to}
                    style={styles.link}
                    activeOpacity={0.8}
                    onPress={() => navigation.navigate(l.to)}
                  >
                    <Ionicons name={l.icon as any} size={16} color={colors.teal} />
                    <Text style={styles.linkText}>{l.label}</Text>
                  </TouchableOpacity>
                ))}
            </View>

            <Text style={styles.sectionLabel}>
              Owners {me?.store_name ? `at ${me.store_name}` : "you look after"} · {customers.length}
            </Text>
            <View style={styles.searchWrap}>
              <Ionicons name="search-outline" size={16} color={colors.textMuted} />
              <TextInput
                style={styles.searchInput}
                value={search}
                onChangeText={setSearch}
                placeholder="Search by name or email"
                placeholderTextColor={colors.textFaint}
                autoCorrect={false}
              />
            </View>
            {filtered.length === 0 ? (
              <Card>
                <Text style={styles.muted}>
                  {customers.length === 0
                    ? "No owners here yet."
                    : "No owner matches that search."}
                </Text>
              </Card>
            ) : (
              filtered.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  activeOpacity={0.85}
                  onPress={() => navigation.navigate("Owner360", { customerId: c.id })}
                >
                  <Card style={styles.row}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>
                        {c.full_name.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>{c.full_name}</Text>
                      <Text style={styles.muted} numberOfLines={1}>
                        {c.vehicle_label ? `${c.vehicle_label} · ` : ""}
                        {c.email}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                  </Card>
                </TouchableOpacity>
              ))
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  header: {
    flexDirection: "row",
    alignItems: "center",
    padding: spacing.md,
    paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  logo: { fontSize: 20, fontWeight: "800", color: colors.text },
  logoSub: { ...typography.caption, marginTop: 2 },
  signOut: { ...typography.small },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },

  sectionLabel: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: spacing.sm,
  },
  tileRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tile: {
    flexGrow: 1,
    flexBasis: "46%",
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  tileValue: { fontSize: 26, fontWeight: "800" },
  tileLabel: { ...typography.small, marginTop: 2 },

  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 17 },
  footnote: { ...typography.caption, lineHeight: 16 },

  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  linkWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  link: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  linkText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  searchInput: { flex: 1, paddingVertical: 10, color: colors.text, fontSize: 14 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: `${colors.teal}20`,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.teal, fontWeight: "700", fontSize: 16 },
});
