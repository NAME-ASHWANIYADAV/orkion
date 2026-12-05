/**
 * The demo panel — the screen that lets a judge fire the spec's events.
 *
 * An outside audit could verify 18 of the spec's 35 acceptance checks and had
 * to leave 17 unverified, "mostly because the app has no demo panel to fire the
 * spec's events". This is that panel: a clock that every screen in the app
 * reads, one button per event in the spec, a plain-words answer saying what
 * actually happened and which owner it landed on, a way back into that owner's
 * record, and a reset that says what it wipes before it wipes it.
 *
 * Only a service manager or a dealer admin may drive it — the server enforces
 * that, and an advisor is told to ask their manager rather than shown a button
 * that fails.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import { ApiError, demo, staff } from "@/api";
import type { Customer, DemoScenario, DemoState, StaffIdentity } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import { fmtDate, fmtKm, fmtLabel, fmtRelative } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const PANEL_ROLES = ["service_manager", "dealer_admin"];

/** What the panel just did, in words a judge can read out. */
interface FireResult {
  key: string;
  title: string;
  lines: string[];
  customerId?: string | null;
  at: number;
}

/**
 * The events the panel can fire. Four of them are clock moves: the spec's
 * "service cycle comes due", "season changes", "warranty nears its end" and
 * "positive equity reached" are all the same lever — time — and saying so is
 * more honest than pretending each has its own switch.
 */
type Action =
  | { kind: "deal" }
  | { kind: "drives" }
  | { kind: "recall" }
  | { kind: "complaint" }
  | { kind: "expiry" }
  | { kind: "clock"; days: number };

interface ActionCard {
  key: string;
  title: string;
  body: string;
  /** The server-side scenario this proves, when there is one. */
  scenarioKey?: string;
  needsOwner?: boolean;
  action: Action;
}

const ACTIONS: ActionCard[] = [
  {
    key: "deal_delivered",
    title: "A car is delivered",
    body: "Makes the account, the car, the deal, the owner twin and a full glovebox in one action. The owner can sign in on the phone seconds later.",
    scenarioKey: "delivery_creates_account",
    action: { kind: "deal" },
  },
  {
    key: "service_due",
    title: "The service cycle comes due",
    body: "Moves the clock 30 days on, so the next service falls inside the notice window and the reminder work starts.",
    scenarioKey: "monsoon_clock_jump",
    action: { kind: "clock", days: 30 },
  },
  {
    key: "highway_week",
    title: "A highway week is driven",
    body: "Seven days of motorway driving for the chosen owner. Their daily distance, wear and service date all move with it.",
    needsOwner: true,
    action: { kind: "drives" },
  },
  {
    key: "season_change",
    title: "The season changes",
    body: "Three weeks on, into the monsoon. The seasonal check, the timeline and the papers all move together.",
    scenarioKey: "monsoon_clock_jump",
    action: { kind: "clock", days: 21 },
  },
  {
    key: "recall_issued",
    title: "A recall is issued",
    body: "A manufacturer campaign, matched to every car it applies to. It reaches owners who have offers switched off, and sits above everything else.",
    scenarioKey: "recall_tops_my_car",
    action: { kind: "recall" },
  },
  {
    key: "expiry_scan",
    title: "A document is about to expire",
    body: "Runs the nightly expiry sweep on today's date, so papers coming due are picked up now rather than overnight.",
    scenarioKey: "monsoon_clock_jump",
    action: { kind: "expiry" },
  },
  {
    key: "complaint",
    title: "A complaint is raised",
    body: "Opens a real complaint for the chosen owner. Promotions for them pause at once, and resume when the case closes.",
    scenarioKey: "complaint_pauses_offers",
    needsOwner: true,
    action: { kind: "complaint" },
  },
  {
    key: "warranty_ending",
    title: "The warranty nears its end",
    body: "Three months on, which is where the warranty stage changes and the app starts talking about cover rather than running-in.",
    action: { kind: "clock", days: 90 },
  },
  {
    key: "positive_equity",
    title: "Positive equity is reached",
    body: "A year on. The loan is further down, the car is worth less, and the owner crosses into the replacement window.",
    action: { kind: "clock", days: 365 },
  },
];

/** The defaults the delivery scenario uses, editable on screen. */
const DEFAULT_OWNER_NAME = "Asha Menon";
const DEFAULT_OWNER_EMAIL = "asha.menon@orkion.test";

const RECALL = {
  code: "ORK-RECALL-01",
  title: "Front suspension bolt inspection",
  description: "A batch of bolts may be under-torqued. Inspect and replace where needed.",
  severity: "high",
  make: "Hyundai",
  model: "Creta",
  year_from: 2020,
  year_to: 2026,
  remedy: "Inspect and replace the bolt. About an hour, at no charge.",
  labour_hours: 1,
};

function scenarioList(payload: unknown): DemoScenario[] {
  if (Array.isArray(payload)) return payload as DemoScenario[];
  const inner = (payload as Record<string, unknown>)?.scenarios;
  return Array.isArray(inner) ? (inner as DemoScenario[]) : [];
}

function customerList(payload: unknown): Customer[] {
  if (Array.isArray(payload)) return payload as Customer[];
  const inner = (payload as Record<string, unknown>)?.customers;
  return Array.isArray(inner) ? (inner as Customer[]) : [];
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role cannot drive the demo panel.";
    if (e.status === 404) return "Nothing here yet.";
    if (e.status === 503) return e.message || "That part of the server is not ready yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

/** "7 days ahead of the real date", "back on the real date". */
function offsetWord(offset: number): string {
  if (!offset) return "The app is on the real date.";
  const days = Math.abs(offset);
  const unit = days === 1 ? "day" : "days";
  return offset > 0
    ? `The app is running ${days} ${unit} ahead of the real date.`
    : `The app is running ${days} ${unit} behind the real date.`;
}

const COUNT_WORDS: Array<{ key: keyof DemoState["counts"]; label: string }> = [
  { key: "owners", label: "owners" },
  { key: "cars", label: "cars" },
  { key: "open_cases", label: "open cases" },
  { key: "open_complaints", label: "complaints" },
  { key: "live_offers", label: "live offers" },
  { key: "queued_messages", label: "messages waiting" },
  { key: "open_recalls", label: "open recalls" },
  { key: "documents", label: "papers" },
  { key: "simulated_trips", label: "simulated trips" },
];

export default function DemoPanelScreen() {
  const navigation = useNavigation<any>();
  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [state, setState] = useState<DemoState | null>(null);
  const [scenarios, setScenarios] = useState<DemoScenario[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<FireResult[]>([]);
  const [freeDays, setFreeDays] = useState("");
  const [newOwnerName, setNewOwnerName] = useState(DEFAULT_OWNER_NAME);
  const [newOwnerEmail, setNewOwnerEmail] = useState(DEFAULT_OWNER_EMAIL);

  const load = useCallback(async () => {
    setError(null);
    try {
      const identity = await staff.me().catch(() => null);
      if (identity) setMe(identity);
      if (identity && !PANEL_ROLES.includes(identity.role)) {
        setBlocked(true);
        return;
      }
      setBlocked(false);
      const [demoState, scenarioPayload, customerPayload] = await Promise.all([
        demo.state(),
        demo.scenarios().catch(() => []),
        staff.customers().catch(() => [] as Customer[]),
      ]);
      setState(demoState);
      setScenarios(scenarioList(scenarioPayload));
      const people = customerList(customerPayload);
      setCustomers(people);
      setOwnerId((prev) => prev ?? people[0]?.id ?? null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setBlocked(true);
        return;
      }
      setError(explain(e, "Could not load the demo panel."));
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

  const owner = useMemo(
    () => customers.find((c) => c.id === ownerId) ?? null,
    [customers, ownerId]
  );

  const firedAt = useMemo(() => {
    const map: Record<string, string | null> = {};
    (state?.scenarios ?? []).forEach((s) => {
      map[s.key] = s.fired ? s.last_fired_at : null;
    });
    return map;
  }, [state]);

  const scenarioByKey = useMemo(() => {
    const map: Record<string, DemoScenario> = {};
    scenarios.forEach((s) => {
      map[s.key] = s;
    });
    return map;
  }, [scenarios]);

  const record = (result: Omit<FireResult, "at">) =>
    setResults((prev) => [{ ...result, at: Date.now() }, ...prev].slice(0, 6));

  /* ------------------------------------------------------------- firing */

  const moveClock = async (days: number, label: string) => {
    setBusy(label);
    try {
      const res = await demo.setClock({ advance_days: days });
      record({
        key: label,
        title: label,
        lines: [
          `The app now thinks it is ${fmtDate(res.effective_date)}.`,
          "Every date in the app moved with it — service dates, the warranty stage, the papers and the seasonal check.",
        ],
      });
      await load();
    } catch (e) {
      Alert.alert("The clock did not move", explain(e, "Please try again."));
    } finally {
      setBusy(null);
    }
  };

  const backToToday = async () => {
    setBusy("today");
    try {
      const res = await demo.setClock({ offset_days: 0 });
      record({
        key: "today",
        title: "Back to today",
        lines: [`The app is on the real date again: ${fmtDate(res.effective_date)}.`],
      });
      await load();
    } catch (e) {
      Alert.alert("The clock did not move", explain(e, "Please try again."));
    } finally {
      setBusy(null);
    }
  };

  const fire = async (card: ActionCard) => {
    if (card.needsOwner && !ownerId) {
      Alert.alert("Pick an owner first", "This event has to land on somebody.");
      return;
    }
    if (card.action.kind === "clock") {
      await moveClock(card.action.days, card.title);
      return;
    }

    setBusy(card.key);
    try {
      if (card.action.kind === "deal") {
        const res = await demo.dealDelivered({
          owner_name: newOwnerName.trim() || DEFAULT_OWNER_NAME,
          email: (newOwnerEmail.trim() || DEFAULT_OWNER_EMAIL).toLowerCase(),
          make: "Hyundai",
          model: "Creta",
          year: 2024,
          color: "Fiery Red",
          city: "New Delhi",
          daily_km: 30,
        });
        const papers = Array.isArray(res?.documents) ? res.documents.length : 0;
        record({
          key: card.key,
          title: card.title,
          customerId: res?.customer_id ?? null,
          lines: [
            res?.created
              ? `${newOwnerName || DEFAULT_OWNER_NAME} now has an account, a 2024 Hyundai Creta and ${papers} papers in the glovebox.`
              : `${newOwnerName || DEFAULT_OWNER_NAME} already had this delivery, so the same owner and the same car came back — not a second account.`,
            `They can sign in on the phone as ${res?.owner_email ?? newOwnerEmail}${
              res?.password ? ` with the password ${res.password}` : ""
            }.`,
            res?.delivery_date ? `Delivered ${fmtDate(res.delivery_date)}.` : "",
          ].filter(Boolean),
        });
      } else if (card.action.kind === "drives") {
        const res = await demo.simulateDrives({
          customer_id: ownerId!,
          profile: "highway",
          days: 7,
        });
        const km = res?.detail?.total_km ?? res?.detail?.km;
        record({
          key: card.key,
          title: card.title,
          customerId: ownerId,
          lines: [
            `${res?.trips ?? 0} trips of motorway driving landed on ${
              owner?.full_name ?? "this owner"
            }.`,
            km != null ? `About ${fmtKm(km)} over seven days.` : "",
            "Their next service date and the wear on the car move with the driving, not with a fixed interval.",
          ].filter(Boolean),
        });
      } else if (card.action.kind === "recall") {
        const res = await demo.recallIssued(RECALL);
        record({
          key: card.key,
          title: card.title,
          lines: [
            `${RECALL.title} was issued and matched ${res?.matched_vehicles ?? 0} car${
              res?.matched_vehicles === 1 ? "" : "s"
            }.`,
            "Matched owners see it at the top of My Car, even those who have offers switched off.",
            res?.event_created === false
              ? "This campaign had already been issued, so nothing was duplicated."
              : "",
          ].filter(Boolean),
        });
      } else if (card.action.kind === "complaint") {
        const res = await demo.openComplaint({
          customer_id: ownerId!,
          title: "Rattle from the dashboard since the last service",
          description: "Raised from the demo panel so offers can be seen pausing.",
        });
        record({
          key: card.key,
          title: card.title,
          customerId: ownerId,
          lines: [
            res?.created
              ? `A complaint is now open for ${owner?.full_name ?? "this owner"}.`
              : `${owner?.full_name ?? "This owner"} already had this complaint open, so it was left as it was.`,
            "Promotions for them are paused while it is open, and the reason log says so.",
            "Closing the case on the cases board lets them resume.",
          ],
        });
      } else if (card.action.kind === "expiry") {
        const res = await demo.expiryScan();
        const counts = res?.counts ?? {};
        record({
          key: card.key,
          title: card.title,
          lines: [
            `The sweep ran on ${fmtDate(res?.effective_date)} and looked at ${
              res?.scanned ?? 0
            } paper${res?.scanned === 1 ? "" : "s"} coming due.`,
            `${counts.proposed ?? 0} reminders were written, ${counts.held ?? 0} were held for the dealer to look at, and ${
              counts.already_sent ?? 0
            } had already gone.`,
          ],
        });
      }
      await load();
    } catch (e) {
      Alert.alert(`${card.title} did not fire`, explain(e, "Please try again."));
    } finally {
      setBusy(null);
    }
  };

  const freeMove = () => {
    const days = Number(freeDays);
    if (!Number.isFinite(days) || days === 0) {
      Alert.alert("How many days?", "Type a number of days to move, such as 45.");
      return;
    }
    setFreeDays("");
    moveClock(Math.round(days), `Move ${Math.round(days)} days`);
  };

  const reset = () => {
    Alert.alert(
      "Put the seed back?",
      "This closes every open case, cancels every message waiting to go and every pending proposal, clears the live offers, deletes the simulated trips, clears the complaint and workshop flags, and puts the clock back to today.\n\nIt keeps the owners, their cars, the deals, the papers and every sign-in, so a judge's phone keeps working.",
      [
        { text: "Leave it as it is", style: "cancel" },
        {
          text: "Reset the demo",
          style: "destructive",
          onPress: async () => {
            setBusy("reset");
            try {
              const res = await demo.reset();
              const cleared = res?.cleared ?? {};
              record({
                key: "reset",
                title: "The demo was reset",
                lines: [
                  `${cleared.cases_closed ?? 0} cases closed, ${
                    cleared.messages_cancelled ?? 0
                  } messages cancelled, ${cleared.offers_cleared ?? 0} offers cleared and ${
                    cleared.trips_deleted ?? 0
                  } simulated trips deleted.`,
                  `The clock is back on ${fmtDate(res?.effective_date)}.`,
                  "Owners, cars, deals and papers were kept.",
                ],
              });
              await load();
            } catch (e) {
              Alert.alert("The reset did not run", explain(e, "Please try again."));
            } finally {
              setBusy(null);
            }
          },
        },
      ]
    );
  };

  /* --------------------------------------------------------------- views */

  if (blocked) {
    return (
      <View style={styles.flex}>
        <Header title="Demo panel" subtitle={me?.role_label ?? fmtLabel(me?.role)} />
        <View style={styles.content}>
          <Card variant="highlight">
            <Text style={styles.cardTitle}>Ask your manager</Text>
            <Text style={styles.muted}>
              The demo panel moves the clock and creates records for everybody in the dealership,
              so only a service manager or a dealer admin can drive it. Your own queues, the cases
              board and the owner records are all still yours.
            </Text>
          </Card>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <Header title="Demo panel" subtitle={me?.role_label ?? fmtLabel(me?.role)} />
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
            <Text style={styles.muted}>Loading the panel…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when idle and can take a minute to wake.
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
            {/* ------------------------------------------------ the clock */}
            <Card variant="highlight" style={{ gap: spacing.sm }}>
              <Text style={styles.sectionLabel}>The app thinks it is</Text>
              <Text style={styles.clock}>{fmtDate(state?.clock?.effective_date)}</Text>
              <Text style={styles.muted}>{offsetWord(state?.clock?.offset_days ?? 0)}</Text>
              <Text style={styles.footnote}>
                Every date in the app is read from this clock: the next service, the warranty
                stage, the papers, the seasonal check, the timeline. Move it and the whole app
                moves at once — on the phone too.
              </Text>

              <View style={styles.btnRow}>
                {[7, 30, 90].map((days) => (
                  <TouchableOpacity
                    key={days}
                    style={styles.pill}
                    disabled={!!busy}
                    onPress={() => moveClock(days, `Move ${days} days`)}
                  >
                    {busy === `Move ${days} days` ? (
                      <ActivityIndicator size="small" color={colors.teal} />
                    ) : (
                      <Text style={styles.pillText}>+{days} days</Text>
                    )}
                  </TouchableOpacity>
                ))}
                <TouchableOpacity style={styles.pill} disabled={!!busy} onPress={backToToday}>
                  {busy === "today" ? (
                    <ActivityIndicator size="small" color={colors.teal} />
                  ) : (
                    <Text style={styles.pillText}>Back to today</Text>
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.freeRow}>
                <TextInput
                  style={styles.freeInput}
                  value={freeDays}
                  onChangeText={setFreeDays}
                  placeholder="Days, e.g. 45"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="numbers-and-punctuation"
                />
                <TouchableOpacity style={styles.pill} disabled={!!busy} onPress={freeMove}>
                  <Text style={styles.pillText}>Move</Text>
                </TouchableOpacity>
              </View>
            </Card>

            {/* -------------------------------------------- readiness */}
            {state?.counts ? (
              <>
                <Text style={styles.sectionLabel}>Before you start</Text>
                <Card style={{ gap: 4 }}>
                  <View style={styles.countWrap}>
                    {COUNT_WORDS.map((item) => (
                      <View key={item.key} style={styles.countChip}>
                        <Text style={styles.countValue}>{state.counts[item.key] ?? 0}</Text>
                        <Text style={styles.countLabel}>{item.label}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={styles.footnote}>
                    The data is in place. If these are all zero, reset the demo or fire a delivery
                    first.
                  </Text>
                </Card>
              </>
            ) : null}

            {/* -------------------------------------------- the owner */}
            <Text style={styles.sectionLabel}>Which owner the events land on</Text>
            <Card style={{ gap: spacing.sm }}>
              {customers.length === 0 ? (
                <Text style={styles.muted}>
                  No owners yet. Fire a delivery below and one appears.
                </Text>
              ) : (
                <>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.btnRow}>
                      {customers.slice(0, 12).map((c) => (
                        <TouchableOpacity
                          key={c.id}
                          onPress={() => setOwnerId(c.id)}
                          style={[styles.pill, ownerId === c.id && styles.pillOn]}
                        >
                          <Text style={[styles.pillText, ownerId === c.id && styles.pillTextOn]}>
                            {c.full_name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                  {owner ? (
                    <TouchableOpacity
                      style={styles.linkRow}
                      onPress={() => navigation.navigate("Owner360", { customerId: owner.id })}
                    >
                      <Ionicons name="person-circle-outline" size={16} color={colors.teal} />
                      <Text style={styles.pillText}>Open {owner.full_name}'s record</Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </Card>

            {/* -------------------------------------------- what happened */}
            {results.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>What just happened</Text>
                {results.map((result) => (
                  <Card key={`${result.key}-${result.at}`} variant="highlight" style={{ gap: 4 }}>
                    <Text style={styles.cardTitle}>{result.title}</Text>
                    {result.lines.map((line, i) => (
                      <Text key={i} style={styles.muted}>
                        {line}
                      </Text>
                    ))}
                    {result.customerId ? (
                      <TouchableOpacity
                        style={styles.linkRow}
                        onPress={() =>
                          navigation.navigate("Owner360", { customerId: result.customerId })
                        }
                      >
                        <Ionicons name="arrow-forward" size={14} color={colors.teal} />
                        <Text style={styles.pillText}>See it on this owner's record</Text>
                      </TouchableOpacity>
                    ) : null}
                  </Card>
                ))}
              </>
            ) : null}

            {/* -------------------------------------------- the events */}
            <Text style={styles.sectionLabel}>Fire an event</Text>
            {ACTIONS.map((card) => {
              const scenario = card.scenarioKey ? scenarioByKey[card.scenarioKey] : undefined;
              const fired = card.scenarioKey ? firedAt[card.scenarioKey] : null;
              return (
                <Card key={card.key} style={{ gap: 6 }}>
                  <Text style={styles.cardTitle}>{card.title}</Text>
                  <Text style={styles.muted}>{card.body}</Text>
                  {scenario?.what_it_proves ? (
                    <Text style={styles.footnote}>Proves: {scenario.what_it_proves}</Text>
                  ) : null}
                  {card.needsOwner ? (
                    <Text style={styles.footnote}>
                      Lands on {owner?.full_name ?? "the owner you pick above"}.
                    </Text>
                  ) : null}
                  {fired ? (
                    <Text style={styles.footnote}>Last fired {fmtRelative(fired)}.</Text>
                  ) : null}

                  {card.action.kind === "deal" ? (
                    <View style={{ gap: spacing.sm }}>
                      <TextInput
                        style={styles.input}
                        value={newOwnerName}
                        onChangeText={setNewOwnerName}
                        placeholder="The buyer's name"
                        placeholderTextColor={colors.textFaint}
                      />
                      <TextInput
                        style={styles.input}
                        value={newOwnerEmail}
                        onChangeText={setNewOwnerEmail}
                        placeholder="The buyer's email"
                        placeholderTextColor={colors.textFaint}
                        autoCapitalize="none"
                        keyboardType="email-address"
                      />
                      <Text style={styles.footnote}>
                        Firing this twice with the same email gives back the same owner and the
                        same car, never a second account.
                      </Text>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    style={styles.fireBtn}
                    disabled={!!busy}
                    onPress={() => fire(card)}
                  >
                    {busy === card.key || busy === card.title ? (
                      <ActivityIndicator size="small" color="#000" />
                    ) : (
                      <Text style={styles.fireBtnText}>Fire it</Text>
                    )}
                  </TouchableOpacity>
                </Card>
              );
            })}

            {/* -------------------------------------------- the checklist */}
            {scenarios.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>What a judge can check</Text>
                {scenarios.map((scenario) => (
                  <Card key={scenario.key} style={{ gap: 4 }}>
                    <View style={styles.row}>
                      <Ionicons
                        name={firedAt[scenario.key] ? "checkmark-circle" : "ellipse-outline"}
                        size={16}
                        color={firedAt[scenario.key] ? colors.green : colors.textFaint}
                      />
                      <Text style={[styles.cardTitle, { flex: 1 }]}>{scenario.title}</Text>
                    </View>
                    <Text style={styles.muted}>{scenario.what_it_proves}</Text>
                    {(scenario.steps ?? []).map((step, i) => (
                      <Text key={i} style={styles.footnote}>
                        {i + 1}. {step}
                      </Text>
                    ))}
                    <Text style={styles.footnote}>
                      {firedAt[scenario.key]
                        ? `Already shown ${fmtRelative(firedAt[scenario.key])}.`
                        : "Not shown yet in this run."}
                    </Text>
                  </Card>
                ))}
              </>
            ) : null}

            {/* -------------------------------------------- the reset */}
            <Text style={styles.sectionLabel}>Between runs</Text>
            <Card variant="danger" style={{ gap: 6 }}>
              <Text style={styles.cardTitle}>Put the seed back</Text>
              <Text style={styles.muted}>
                Closes every open case, cancels every message waiting to go and every pending
                proposal, clears the live offers, deletes the simulated trips, clears the complaint
                and workshop flags, and puts the clock back to today.
              </Text>
              <Text style={styles.footnote}>
                It keeps the owners, their cars, the deals, the papers and every sign-in, so a
                phone already signed in keeps working.
              </Text>
              <TouchableOpacity style={styles.resetBtn} disabled={!!busy} onPress={reset}>
                {busy === "reset" ? (
                  <ActivityIndicator size="small" color={colors.red} />
                ) : (
                  <Text style={styles.resetText}>Reset the demo</Text>
                )}
              </TouchableOpacity>
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  sectionLabel: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: spacing.sm,
  },
  clock: { fontSize: 30, fontWeight: "800", color: colors.text },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },

  btnRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 13,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillOn: { backgroundColor: `${colors.teal}33`, borderColor: colors.teal },
  pillText: { color: colors.teal, fontSize: 12, fontWeight: "600" },
  pillTextOn: { color: colors.text },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },

  freeRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  freeInput: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  input: {
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },

  countWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  countChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: "center",
    minWidth: 78,
  },
  countValue: { color: colors.text, fontSize: 16, fontWeight: "700" },
  countLabel: { ...typography.caption },

  fireBtn: {
    backgroundColor: colors.teal,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 2,
  },
  fireBtnText: { color: "#000", fontSize: 14, fontWeight: "700" },
  resetBtn: {
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: `${colors.red}1f`,
    borderWidth: 1,
    borderColor: `${colors.red}55`,
  },
  resetText: { color: colors.red, fontSize: 14, fontWeight: "700" },
});
