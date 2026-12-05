/**
 * Owner 360 — one owner, everything the dealer knows, in reading order.
 *
 * Every figure here comes from `GET /api/v1/staff/owner360/{id}`, which does
 * not recompute anything: the next service is the same `service_due` the
 * owner's own app reads, the warranty is the same warranty, the timeline is the
 * same twelve months. That is deliberate — the audit found Home and this screen
 * disagreeing about when the next service was due, and a console that recomputes
 * will always drift.
 *
 * The screen ends with the reason log: the last things ORKION decided for this
 * owner, each with the plain-words reason. A dealer has to be able to answer
 * "why did my customer get this?" without reading code, and that is the answer.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, staff } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import ServerBanner from "@/components/ServerBanner";
import {
  fmtDate,
  fmtKm,
  fmtLabel,
  fmtPercent,
  fmtRange,
  fmtRelative,
  fmtRupeeRange,
  fmtRupees,
} from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */
/* `staff.owner360()` is declared as `any` in the API layer, so the shape the
 * server sends is written out here rather than guessed at call sites. */

interface DueBlock {
  due_from: string | null;
  due_to: string | null;
  due_km: number | null;
  limit?: string | null;
  odometer_km?: number | null;
  km_remaining?: number | null;
  days_remaining?: number | null;
  overdue?: boolean;
  daily_km?: number | null;
  last_service_date?: string | null;
  headline?: string | null;
  plain?: string[];
  booked?: { date?: string | null; status?: string | null } | null;
}

interface WarrantyBlock {
  stage?: string | null;
  expiry_date?: string | null;
  distance_limit_km?: number | null;
  days_remaining?: number | null;
  km_remaining?: number | null;
  limited_by?: string | null;
}

interface Owner360 {
  customer_id: string;
  owner: {
    full_name: string;
    email?: string | null;
    phone?: string | null;
    city?: string | null;
    preferred_language?: string | null;
  };
  store?: { id?: string | null; name?: string | null } | null;
  car?: {
    make?: string | null;
    model?: string | null;
    variant?: string | null;
    year?: number | null;
    reg_number?: string | null;
    color?: string | null;
    fuel_type?: string | null;
    transmission?: string | null;
    delivery_date?: string | null;
    odometer_km?: number | null;
  } | null;
  stage?: { key?: string; title?: string; subtitle?: string } | null;
  service_due?: DueBlock | null;
  warranty?: WarrantyBlock | null;
  trade_in?: {
    value_low?: number | null;
    value_high?: number | null;
    loan_payoff?: number | null;
    equity?: number | null;
    equity_low?: number | null;
    equity_high?: number | null;
    note?: string | null;
  } | null;
  churn?: {
    score?: number;
    band?: string;
    days_since_service?: number | null;
    reasons?: Array<{ code?: string; text?: string; weight?: number }>;
  } | null;
  loyalty?: {
    tier?: string | null;
    points?: number | null;
    clv_estimate?: number | null;
    holdout_group?: boolean;
  } | null;
  consent?: {
    marketing?: boolean;
    service?: boolean;
    driving_insights?: boolean;
    preferred_channel?: string | null;
    quiet_hours?: { start?: number | null; end?: number | null };
  } | null;
  history?: Array<{
    id: string;
    store_name?: string | null;
    status?: string | null;
    service_type?: string | null;
    open_date?: string | null;
    close_date?: string | null;
    odometer_in?: number | null;
    total_amount?: number | null;
  }>;
  open_cases?: Array<{
    id: string;
    title: string;
    status?: string | null;
    priority?: string | null;
    case_type?: string | null;
    created_at?: string | null;
    unanswered?: boolean;
  }>;
  conversation?: {
    conversation_id?: string | null;
    held_by?: string | null;
    messages?: Array<{
      id: string;
      role: string;
      content: string;
      sender_name?: string | null;
      created_at?: string | null;
    }>;
  } | null;
  recalls_open?: Array<{ id: string; status?: string | null; notified_at?: string | null }>;
  documents?: Array<{
    id: string;
    doc_type?: string | null;
    expires_at?: string | null;
    verified?: boolean;
    expiring_soon?: boolean;
  }>;
  decision_log?: Array<{
    id: string;
    decision?: string | null;
    summary?: string | null;
    plain?: string[];
    created_at?: string | null;
  }>;
  next_action?: { code?: string; title?: string; detail?: string | null } | null;
  sources?: Record<string, boolean>;
}

const CHURN_WORD: Record<string, string> = {
  high: "Likely to drift away",
  medium: "Worth keeping an eye on",
  low: "Settled with us",
};

const STAGE_WORD: Record<string, string> = {
  new_owner: "First weeks with the car",
  routine: "Routine ownership",
  warranty_ending: "Warranty is running out",
  out_of_warranty: "Out of warranty",
  replacement_window: "Ready to think about the next car",
  in_workshop: "Car is in the workshop",
};

const WARRANTY_WORD: Record<string, string> = {
  in_warranty: "Under warranty",
  ending: "Warranty is ending",
  expired: "Warranty has run out",
  unknown: "Warranty unknown",
};

const DECISION_WORD: Record<string, string> = {
  act: "ORKION acted",
  send: "ORKION wrote to them",
  hold: "ORKION held back",
  silence: "ORKION stayed quiet",
  skip: "ORKION skipped it",
};

function explain(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "This owner belongs to another store.";
    if (e.status === 404) return "No owner here.";
    return e.message || "Could not load this owner.";
  }
  return (e as Error)?.message || "Could not load this owner.";
}

function who(role: string, senderName?: string | null): string {
  if (role === "owner" || role === "user") return "The owner";
  if (role === "staff") return senderName || "An advisor";
  return "ORKION";
}

function hours(h?: number | null): string {
  if (h == null) return "—";
  const suffix = h < 12 ? "am" : "pm";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour} ${suffix}`;
}

export default function Owner360Screen() {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const { customerId } = (route.params ?? {}) as { customerId: string };

  const [data, setData] = useState<Owner360 | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const payload = (await staff.owner360(customerId)) as Owner360;
      setData(payload);
    } catch (e) {
      setError(explain(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [customerId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const car = data?.car;
  const carLine = useMemo(() => {
    if (!car) return "No car on this owner yet";
    const parts = [car.year, car.make, car.model, car.variant].filter(Boolean);
    return parts.length ? parts.join(" ") : "No car on this owner yet";
  }, [car]);

  const due = data?.service_due;
  const churn = data?.churn;
  const messages = data?.conversation?.messages ?? [];
  const recent = messages.slice(-5);

  return (
    <View style={styles.flex}>
      <Header title="Owner record" subtitle={data?.owner?.full_name ?? "Loading"} />
      <ServerBanner />
      <ScrollView
        contentContainerStyle={styles.content}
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
            <Text style={styles.muted}>Loading this owner…</Text>
            <Text style={styles.footnote}>
              The demo server sleeps when idle and can take a minute to wake.
            </Text>
          </Card>
        ) : error || !data ? (
          <Card variant="danger">
            <Text style={styles.cardTitle}>{error ?? "Could not load this owner."}</Text>
            <TouchableOpacity onPress={load} style={styles.retry}>
              <Ionicons name="refresh" size={14} color={colors.teal} />
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : (
          <>
            {/* ---------------------------------------- who they are */}
            <Card style={{ gap: 4 }}>
              <Text style={styles.name}>{data.owner.full_name}</Text>
              <Text style={styles.muted}>
                {[data.owner.email, data.owner.phone].filter(Boolean).join(" · ") || "No contact details"}
              </Text>
              <Text style={styles.footnote}>
                {[data.owner.city, data.store?.name ? `Serviced at ${data.store.name}` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View style={styles.divider} />
              <Text style={styles.cardTitle}>{carLine}</Text>
              <Text style={styles.muted}>
                {[
                  car?.reg_number,
                  car?.color,
                  car?.fuel_type ? fmtLabel(car.fuel_type) : null,
                  car?.transmission ? fmtLabel(car.transmission) : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "No registration on file"}
              </Text>
              <Text style={styles.footnote}>
                {car?.odometer_km != null ? `About ${fmtKm(car.odometer_km)} on the clock` : ""}
                {car?.delivery_date ? ` · delivered ${fmtDate(car.delivery_date)}` : ""}
              </Text>
            </Card>

            {data.next_action?.title ? (
              <Card variant="highlight" style={{ gap: 4 }}>
                <Text style={styles.sectionLabel}>Do this next</Text>
                <Text style={styles.cardTitle}>{data.next_action.title}</Text>
                {data.next_action.detail ? (
                  <Text style={styles.muted}>{data.next_action.detail}</Text>
                ) : null}
              </Card>
            ) : null}

            {/* ---------------------------------------- the twin's read */}
            <Text style={styles.sectionLabel}>How ORKION reads this owner</Text>
            <Card style={{ gap: 8 }}>
              <View>
                <Text style={styles.cardTitle}>
                  {STAGE_WORD[data.stage?.key ?? ""] ?? data.stage?.title ?? "Routine ownership"}
                </Text>
                {data.stage?.subtitle ? (
                  <Text style={styles.muted}>{data.stage.subtitle}</Text>
                ) : null}
              </View>
              <View style={styles.divider} />
              <View style={styles.pairRow}>
                <Text style={styles.pairKey}>Risk of leaving us</Text>
                <Text style={styles.pairVal}>
                  {CHURN_WORD[churn?.band ?? ""] ?? "Not scored"}
                  {churn?.score != null ? ` (${fmtPercent(churn.score)})` : ""}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.pairKey}>What they are worth to us</Text>
                <Text style={styles.pairVal}>
                  {data.loyalty?.clv_estimate != null
                    ? `${fmtRupees(data.loyalty.clv_estimate)} — a modelled estimate`
                    : "Not estimated yet"}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.pairKey}>How they drive</Text>
                <Text style={styles.pairVal}>
                  {due?.daily_km != null
                    ? `About ${Math.round(due.daily_km)} km a day`
                    : "Not enough driving data"}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.pairKey}>Last workshop visit</Text>
                <Text style={styles.pairVal}>
                  {churn?.days_since_service != null
                    ? `${churn.days_since_service} days ago`
                    : due?.last_service_date
                    ? fmtDate(due.last_service_date)
                    : "No visit on record"}
                </Text>
              </View>
              {churn?.reasons?.length ? (
                <>
                  <View style={styles.divider} />
                  {churn.reasons.map((reason, i) => (
                    <Text key={`${reason.code ?? i}`} style={styles.bullet}>
                      · {reason.text}
                    </Text>
                  ))}
                </>
              ) : null}
              {data.loyalty?.holdout_group ? (
                <Text style={styles.footnote}>
                  This owner is in the silent holdout group: ORKION decides, and says nothing to
                  them, so the dealer has something to measure against.
                </Text>
              ) : null}
            </Card>

            {/* ---------------------------------------- next service */}
            <Text style={styles.sectionLabel}>Next service</Text>
            <Card style={{ gap: 6 }}>
              {due?.due_from || due?.due_to ? (
                <>
                  <Text style={styles.big}>{fmtRange(due.due_from, due.due_to)}</Text>
                  <Text style={styles.muted}>
                    or at {fmtKm(due.due_km)}, whichever comes first
                  </Text>
                  {due.overdue ? (
                    <Text style={[styles.cardTitle, { color: colors.red }]}>
                      Past due — this is the call to make.
                    </Text>
                  ) : null}
                  {due.km_remaining != null ? (
                    <Text style={styles.footnote}>
                      About {fmtKm(due.km_remaining)} to go
                      {due.days_remaining != null ? ` · ${due.days_remaining} days` : ""}
                      {due.limit ? ` · ${due.limit === "distance" ? "distance comes first" : "time comes first"}` : ""}
                    </Text>
                  ) : null}
                  {due.booked?.date ? (
                    <Text style={styles.footnote}>
                      Already booked for {fmtDate(due.booked.date)}
                      {due.booked.status ? ` (${fmtLabel(due.booked.status).toLowerCase()})` : ""}.
                    </Text>
                  ) : null}
                  {(due.plain ?? []).map((line, i) => (
                    <Text key={i} style={styles.bullet}>
                      · {line}
                    </Text>
                  ))}
                  <Text style={styles.footnote}>
                    This is the same answer the owner sees in their own app — one calculation,
                    read by both.
                  </Text>
                </>
              ) : (
                <Text style={styles.muted}>
                  No service date yet. It needs a car with a delivery date and some driving behind it.
                </Text>
              )}
            </Card>

            {/* ---------------------------------------- warranty */}
            <Text style={styles.sectionLabel}>Warranty</Text>
            <Card style={{ gap: 4 }}>
              <Text style={styles.cardTitle}>
                {WARRANTY_WORD[data.warranty?.stage ?? "unknown"] ?? "Warranty unknown"}
              </Text>
              <Text style={styles.muted}>
                {data.warranty?.expiry_date
                  ? `Runs to ${fmtDate(data.warranty.expiry_date)}`
                  : "No expiry date on file"}
                {data.warranty?.distance_limit_km
                  ? ` or ${fmtKm(data.warranty.distance_limit_km)}`
                  : ""}
              </Text>
              {data.warranty?.km_remaining != null || data.warranty?.days_remaining != null ? (
                <Text style={styles.footnote}>
                  {data.warranty.km_remaining != null
                    ? `About ${fmtKm(data.warranty.km_remaining)} left`
                    : ""}
                  {data.warranty.days_remaining != null
                    ? `${data.warranty.km_remaining != null ? " · " : ""}${data.warranty.days_remaining} days left`
                    : ""}
                </Text>
              ) : null}
            </Card>

            {/* ---------------------------------------- trade-in */}
            {data.trade_in ? (
              <>
                <Text style={styles.sectionLabel}>If they traded it in today</Text>
                <Card style={{ gap: 4 }}>
                  <Text style={styles.cardTitle}>
                    {fmtRupeeRange(data.trade_in.value_low, data.trade_in.value_high)}
                  </Text>
                  <Text style={styles.muted}>
                    {data.trade_in.loan_payoff != null
                      ? `Loan still to pay: ${fmtRupees(data.trade_in.loan_payoff)}`
                      : "No loan on file"}
                  </Text>
                  <Text style={styles.muted}>
                    {data.trade_in.equity_low != null || data.trade_in.equity_high != null
                      ? `Equity: ${fmtRupeeRange(data.trade_in.equity_low, data.trade_in.equity_high)}`
                      : data.trade_in.equity != null
                      ? `Equity: ${fmtRupees(data.trade_in.equity)}`
                      : "Equity not worked out yet"}
                  </Text>
                  {data.trade_in.note ? (
                    <Text style={styles.footnote}>{data.trade_in.note}</Text>
                  ) : null}
                </Card>
              </>
            ) : null}

            {/* ---------------------------------------- loyalty */}
            <Text style={styles.sectionLabel}>Loyalty</Text>
            <Card style={{ gap: 4 }}>
              <Text style={styles.cardTitle}>
                {data.loyalty?.tier ? fmtLabel(data.loyalty.tier) : "No tier yet"} ·{" "}
                {data.loyalty?.points ?? 0} points
              </Text>
              <Text style={styles.footnote}>
                Points are earned on visits, spend and referrals, and spent on the rewards the
                owner picks.
              </Text>
            </Card>

            {/* ---------------------------------------- what they allow */}
            {data.consent ? (
              <>
                <Text style={styles.sectionLabel}>What they have agreed to</Text>
                <Card style={{ gap: 4 }}>
                  <Text style={styles.muted}>
                    Offers: {data.consent.marketing ? "yes" : "no"} · Service notes:{" "}
                    {data.consent.service ? "yes" : "no"} · Driving insights:{" "}
                    {data.consent.driving_insights ? "yes" : "no"}
                  </Text>
                  <Text style={styles.footnote}>
                    {data.consent.preferred_channel
                      ? `Reach them on ${fmtLabel(data.consent.preferred_channel).toLowerCase()}`
                      : "No preferred channel"}
                    {data.consent.quiet_hours
                      ? ` · quiet from ${hours(data.consent.quiet_hours.start)} to ${hours(
                          data.consent.quiet_hours.end
                        )}`
                      : ""}
                  </Text>
                  {!data.consent.marketing ? (
                    <Text style={styles.footnote}>
                      Offers are switched off, so ORKION sends none. Safety recalls and booking
                      updates still go.
                    </Text>
                  ) : null}
                </Card>
              </>
            ) : null}

            {/* ---------------------------------------- recalls and papers */}
            {(data.recalls_open?.length ?? 0) > 0 ? (
              <Card variant="danger" style={{ gap: 4 }}>
                <Text style={styles.cardTitle}>
                  {data.recalls_open!.length} safety recall
                  {data.recalls_open!.length === 1 ? "" : "s"} outstanding on this car
                </Text>
                <Text style={styles.muted}>
                  A recall goes above everything else, even for an owner with offers switched off.
                </Text>
              </Card>
            ) : null}

            {(data.documents?.length ?? 0) > 0 ? (
              <>
                <Text style={styles.sectionLabel}>Papers</Text>
                <Card style={{ gap: 4 }}>
                  {data.documents!.slice(0, 5).map((doc) => (
                    <Text key={doc.id} style={styles.muted}>
                      {fmtLabel(doc.doc_type, "Document")} —{" "}
                      {doc.expires_at ? `expires ${fmtDate(doc.expires_at)}` : "no expiry on file"}
                      {doc.expiring_soon ? " · due soon" : ""}
                      {doc.verified ? "" : " · not checked yet"}
                    </Text>
                  ))}
                </Card>
              </>
            ) : null}

            {/* ---------------------------------------- open cases */}
            <Text style={styles.sectionLabel}>Open cases</Text>
            {(data.open_cases?.length ?? 0) === 0 ? (
              <Card>
                <Text style={styles.muted}>Nothing open. Nothing is being held for this owner.</Text>
              </Card>
            ) : (
              data.open_cases!.map((item) => (
                <Card key={item.id} style={{ gap: 4 }}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.muted}>
                    {fmtLabel(item.case_type, "Case")} · {fmtLabel(item.status)} ·{" "}
                    {fmtLabel(item.priority)} priority
                  </Text>
                  <Text style={styles.footnote}>
                    Raised {fmtRelative(item.created_at)}
                    {item.unanswered ? " · nobody has replied yet" : ""}
                  </Text>
                </Card>
              ))
            )}

            {/* ---------------------------------------- recent messages */}
            <Text style={styles.sectionLabel}>Recent messages</Text>
            {recent.length === 0 ? (
              <Card>
                <Text style={styles.muted}>This owner has not written to us yet.</Text>
              </Card>
            ) : (
              <Card style={{ gap: spacing.sm }}>
                {data.conversation?.held_by ? (
                  <Text style={styles.footnote}>
                    {data.conversation.held_by} is on this thread, so ORKION is not replying.
                  </Text>
                ) : null}
                {recent.map((message) => (
                  <View key={message.id}>
                    <Text style={styles.footnote}>
                      {who(message.role, message.sender_name)}
                      {message.created_at ? ` · ${fmtRelative(message.created_at)}` : ""}
                    </Text>
                    <Text style={styles.muted}>{message.content}</Text>
                  </View>
                ))}
                {data.conversation?.conversation_id ? (
                  <TouchableOpacity
                    style={styles.pill}
                    onPress={() =>
                      navigation.navigate("Conversations", {
                        openConversationId: data.conversation?.conversation_id,
                      })
                    }
                  >
                    <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.teal} />
                    <Text style={styles.pillText}>Open the thread</Text>
                  </TouchableOpacity>
                ) : null}
              </Card>
            )}

            {/* ---------------------------------------- visits */}
            {(data.history?.length ?? 0) > 0 ? (
              <>
                <Text style={styles.sectionLabel}>Workshop history</Text>
                <Card style={{ gap: 6 }}>
                  {data.history!.slice(0, 4).map((ro) => (
                    <View key={ro.id}>
                      <Text style={styles.muted}>
                        {fmtLabel(ro.service_type, "Visit")} ·{" "}
                        {fmtDate(ro.close_date ?? ro.open_date)}
                        {ro.store_name ? ` · ${ro.store_name}` : ""}
                      </Text>
                      <Text style={styles.footnote}>
                        {ro.odometer_in != null ? `${fmtKm(ro.odometer_in)} · ` : ""}
                        {ro.total_amount != null ? fmtRupees(ro.total_amount) : "no bill on file"}
                        {ro.status ? ` · ${fmtLabel(ro.status).toLowerCase()}` : ""}
                      </Text>
                    </View>
                  ))}
                </Card>
              </>
            ) : null}

            {/* ---------------------------------------- the reason log */}
            <Text style={styles.sectionLabel}>Why this owner got what they got</Text>
            {(data.decision_log?.length ?? 0) === 0 ? (
              <Card>
                <Text style={styles.muted}>
                  ORKION has not decided anything for this owner yet.
                </Text>
              </Card>
            ) : (
              <Card style={{ gap: spacing.sm }}>
                <Text style={styles.footnote}>
                  The last things ORKION decided — messages, offers, reminders and the silences —
                  each with the reason it gave at the time. This is the same log the owner reads
                  under "Why am I seeing this?".
                </Text>
                {data.decision_log!.slice(0, 12).map((row) => (
                  <View key={row.id} style={styles.logRow}>
                    <Text style={styles.cardTitle}>
                      {DECISION_WORD[row.decision ?? ""] ?? "ORKION decided"}
                      {row.created_at ? ` · ${fmtRelative(row.created_at)}` : ""}
                    </Text>
                    {row.summary ? <Text style={styles.muted}>{row.summary}</Text> : null}
                    {(row.plain ?? []).map((line, i) => (
                      <Text key={i} style={styles.bullet}>
                        · {line}
                      </Text>
                    ))}
                  </View>
                ))}
              </Card>
            )}

            <Text style={styles.footnote}>
              Everything on this screen is read from the owner's own record. Nothing here is
              recalculated for the console, so the dealer and the owner always see the same
              answer.
            </Text>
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
  name: { ...typography.h2 },
  big: { fontSize: 20, fontWeight: "700", color: colors.text },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  bullet: { ...typography.small, lineHeight: 18, color: colors.textMuted },
  divider: { height: 1, backgroundColor: colors.cardBorder, marginVertical: 6 },
  pairRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  pairKey: { ...typography.small, flex: 1 },
  pairVal: { ...typography.small, color: colors.text, flex: 1.2, textAlign: "right" },
  logRow: { gap: 2 },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: spacing.sm },
  retryText: { color: colors.teal, fontSize: 13, fontWeight: "600" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: radius.full,
    backgroundColor: `${colors.teal}14`,
    borderWidth: 1,
    borderColor: `${colors.teal}40`,
  },
  pillText: { color: colors.teal, fontSize: 12, fontWeight: "600" },
});
