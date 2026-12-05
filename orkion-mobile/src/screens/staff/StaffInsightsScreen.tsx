/**
 * The dealer's numbers.
 *
 * The audit found this screen showing a 100% reply rate next to a hand-off
 * nobody had answered, and no holdout group to compare anything against. So
 * three rules hold here:
 *
 *   - every tile says what it counts, in a line of plain text underneath it;
 *   - no percentage appears without saying what it is a percentage of;
 *   - a modelled estimate is labelled as a model's guess, not as a measurement.
 *
 * The comparison is stated as a difference between ORKION's owners and the
 * silent holdout group, with both group sizes on screen — a difference between
 * two tiny groups is not a result, and the reader can see that for themselves.
 */
import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, analytics, staff } from "@/api";
import type { OutboxItem, StaffIdentity } from "@/api";
import Card from "@/components/Card";
import ServerBanner from "@/components/ServerBanner";
import { fmtLabel, fmtPercent, fmtRupees } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/* ------------------------------------------------------------------ shapes */

/** The KPI strip, including the honest fields the server added. */
interface KpiStrip {
  total_customers: number;
  total_vehicles: number;
  high_churn_risk: number;
  open_cases: number;
  outbox_queued: number;
  avg_response_rate: number;
  reply_rate?: number;
  messages_delivered_this_month?: number;
  replies_this_month?: number;
  silent_decisions?: number;
  decisions_this_month?: number;
  period_month?: string;
}

/** One owner the model puts at risk, with the reasons it used. */
interface AtRiskOwner {
  customer_id: string;
  full_name: string;
  churn_risk_score: number;
  last_service_date: string | null;
  days_since_service: number | null;
  has_open_complaint: boolean;
  loyalty_tier: string | null;
  reasons: string[];
}

interface ArmFigures {
  owners: number;
  churn_rate: number;
  lifetime_value: number;
  opt_out_rate: number;
}

interface Headline {
  period_month?: string;
  month?: string;
  frozen?: boolean;
  ai: ArmFigures;
  holdout: ArmFigures;
  delta: { churn_rate?: number; lifetime_value?: number; opt_out_rate?: number };
  holdout_assigned?: number;
  holdout_share?: number;
}

const REPORT_ROLES = ["service_manager", "dealer_admin"];

/** The six months ending with the month the server says it is. */
function recentMonths(anchor: string, count = 6): string[] {
  const [y, m] = anchor.split("-").map(Number);
  if (!y || !m) return [anchor];
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function monthWord(period?: string): string {
  if (!period) return "this month";
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[m - 1]} ${y}`;
}

function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "Your role cannot read the dealer's numbers.";
    if (e.status === 404) return "Nothing measured yet.";
    return e.message || fallback;
  }
  return (e as Error)?.message || fallback;
}

export default function StaffInsightsScreen() {
  const navigation = useNavigation<any>();
  const [me, setMe] = useState<StaffIdentity | null>(null);
  const [atRisk, setAtRisk] = useState<AtRiskOwner[]>([]);
  const [showAtRisk, setShowAtRisk] = useState(false);
  const [kpis, setKpis] = useState<KpiStrip | null>(null);
  const [headline, setHeadline] = useState<Headline | null>(null);
  const [months, setMonths] = useState<Array<{ period: string; figures: Headline | null }>>([]);
  const [service, setService] = useState<Record<string, number>>({});
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const identity = await staff.me().catch(() => null);
      if (identity) setMe(identity);
      if (identity && !REPORT_ROLES.includes(identity.role)) {
        setError("Your role cannot read the dealer's numbers. A manager can show you these.");
        return;
      }

      const [strip, head, svc, queued, risky] = await Promise.all([
        analytics.kpis() as Promise<KpiStrip>,
        analytics.dashboard() as Promise<Headline>,
        analytics.serviceSummary().catch(() => ({ repair_orders_by_status: {} })),
        staff.outbox("queued").catch(() => [] as OutboxItem[]),
        // The owners behind the at-risk figure. A number nobody can open is
        // not a measurement, so the tile below is a button onto this list.
        analytics.churnList(20).catch(() => [] as AtRiskOwner[]) as Promise<AtRiskOwner[]>,
      ]);
      setKpis(strip);
      setAtRisk(Array.isArray(risky) ? risky : []);
      setHeadline(head);
      setService(svc.repair_orders_by_status ?? {});
      setOutbox(Array.isArray(queued) ? queued : []);

      // The monthly snapshots: the same headline, one month at a time.
      const anchor = head?.period_month ?? head?.month ?? strip?.period_month ?? "";
      if (anchor) {
        const periods = recentMonths(anchor);
        const figures = await Promise.all(
          periods.map((p) =>
            (analytics.dashboard(p) as Promise<Headline>).catch(() => null)
          )
        );
        setMonths(periods.map((period, i) => ({ period, figures: figures[i] })));
      } else {
        setMonths([]);
      }
    } catch (e) {
      setError(explain(e, "Could not load the dealer's numbers."));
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

  const period = headline?.period_month ?? headline?.month ?? kpis?.period_month;

  const worstChurn = useMemo(
    () =>
      Math.max(
        0.0001,
        ...months.map((m) => m.figures?.ai?.churn_rate ?? 0),
        headline?.ai?.churn_rate ?? 0
      ),
    [months, headline]
  );

  const serviceTotal = useMemo(
    () => Object.values(service).reduce((a, b) => a + b, 0),
    [service]
  );

  const send = (item: OutboxItem) => {
    Alert.alert(
      "Send this to the owner?",
      `It goes out over ${fmtLabel(item.channel).toLowerCase()}:\n\n${item.content}`,
      [
        { text: "Not now", style: "cancel" },
        {
          text: "Send it",
          onPress: async () => {
            setBusy(item.id);
            try {
              await staff.markSent(item.id);
              setOutbox((prev) => prev.filter((o) => o.id !== item.id));
            } catch (e) {
              Alert.alert("It did not go", explain(e, "Please try again."));
            } finally {
              setBusy(null);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.flex}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Dealer numbers</Text>
          <Text style={styles.subtitle}>
            {period ? monthWord(period) : "This month"}
            {headline?.frozen ? " · closed and frozen" : " · still open, so it moves with the data"}
          </Text>
        </View>
        <Ionicons name="stats-chart-outline" size={22} color={colors.teal} />
      </View>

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
            <Text style={styles.muted}>Working out the numbers…</Text>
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
            {/* ------------------------------------------- the KPI tiles */}
            {kpis ? (
              <>
                <Text style={styles.sectionLabel}>Where the dealer stands</Text>
                <View style={styles.tileWrap}>
                  <View style={styles.tile}>
                    <Text style={styles.tileValue}>{kpis.total_customers}</Text>
                    <Text style={styles.tileLabel}>Owners on the books</Text>
                    <Text style={styles.tileDef}>
                      Every owner this dealer has, across {kpis.total_vehicles} cars.
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.tile}
                    activeOpacity={0.85}
                    disabled={!atRisk.length}
                    onPress={() => setShowAtRisk((open) => !open)}
                  >
                    <Text style={[styles.tileValue, { color: colors.red }]}>
                      {kpis.high_churn_risk}
                    </Text>
                    <Text style={styles.tileLabel}>At risk of leaving</Text>
                    <Text style={styles.tileDef}>
                      Owners the model puts above a one-in-two chance of drifting away. A model's
                      guess, not a measurement.
                    </Text>
                    {atRisk.length ? (
                      <Text style={styles.tileOpen}>
                        {showAtRisk ? "Hide who they are" : "See who they are"}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                  <View style={styles.tile}>
                    <Text style={[styles.tileValue, { color: colors.orange }]}>
                      {kpis.open_cases}
                    </Text>
                    <Text style={styles.tileLabel}>Open cases</Text>
                    <Text style={styles.tileDef}>
                      The same query the cases board runs, so this and the board cannot disagree.
                    </Text>
                  </View>
                  <View style={styles.tile}>
                    <Text style={[styles.tileValue, { color: colors.teal }]}>
                      {fmtPercent(kpis.reply_rate ?? kpis.avg_response_rate)}
                    </Text>
                    <Text style={styles.tileLabel}>Owners reply</Text>
                    <Text style={styles.tileDef}>
                      {kpis.replies_this_month ?? 0} replies to the{" "}
                      {kpis.messages_delivered_this_month ?? 0} messages actually delivered in{" "}
                      {monthWord(period)} — queued messages are not counted.
                    </Text>
                  </View>
                  <View style={styles.tile}>
                    <Text style={[styles.tileValue, { color: colors.purple }]}>
                      {kpis.silent_decisions ?? 0}
                    </Text>
                    <Text style={styles.tileLabel}>Times ORKION stayed quiet</Text>
                    <Text style={styles.tileDef}>
                      Out of {kpis.decisions_this_month ?? 0} decisions this month. A silence is a
                      decision, and each one carries its reason.
                    </Text>
                  </View>
                  <View style={styles.tile}>
                    <Text style={[styles.tileValue, { color: colors.amber }]}>
                      {kpis.outbox_queued}
                    </Text>
                    <Text style={styles.tileLabel}>Messages waiting to go</Text>
                    <Text style={styles.tileDef}>
                      Written and held for a person to approve, or for the owner's quiet hours to
                      pass.
                    </Text>
                  </View>
                </View>
                {showAtRisk && atRisk.length ? (
                  <Card style={{ gap: spacing.sm }}>
                    <Text style={styles.riskHead}>
                      The {atRisk.length} owners behind that number
                    </Text>
                    <Text style={styles.footnote}>
                      Worst first. Each line says what the model used, so the figure can be
                      argued with. Tap an owner to open their file.
                    </Text>
                    {atRisk.map((owner) => (
                      <TouchableOpacity
                        key={owner.customer_id}
                        activeOpacity={0.85}
                        style={styles.riskRow}
                        onPress={() =>
                          navigation.navigate("Owner360", { customerId: owner.customer_id })
                        }
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.riskName}>{owner.full_name}</Text>
                          <Text style={styles.tileDef}>
                            {(owner.reasons ?? []).join(" · ") ||
                              (owner.days_since_service != null
                                ? `${owner.days_since_service} days since their last visit`
                                : "No service history")}
                          </Text>
                        </View>
                        <Text style={styles.riskScore}>
                          {Math.round((owner.churn_risk_score ?? 0) * 100)}%
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
                      </TouchableOpacity>
                    ))}
                  </Card>
                ) : null}
              </>
            ) : null}

            {/* ------------------------------------------- the holdout */}
            {headline ? (
              <>
                <Text style={styles.sectionLabel}>ORKION against the silent holdout</Text>
                <Card style={{ gap: spacing.sm }}>
                  <Text style={styles.footnote}>
                    The holdout group gets no messages from ORKION at all. Everything else about
                    them is the same, so the gap between the two groups is the nearest thing to an
                    honest answer about whether ORKION earns its place.
                  </Text>
                  <View style={styles.compareHead}>
                    <Text style={[styles.compareCell, styles.compareKey]}> </Text>
                    <Text style={[styles.compareCell, styles.compareHeadText]}>
                      ORKION{"\n"}
                      {headline.ai?.owners ?? 0} owners
                    </Text>
                    <Text style={[styles.compareCell, styles.compareHeadText]}>
                      Holdout{"\n"}
                      {headline.holdout?.owners ?? 0} owners
                    </Text>
                  </View>

                  <View style={styles.compareRow}>
                    <Text style={[styles.compareCell, styles.compareKey]}>
                      Lapsed owners{"\n"}
                      <Text style={styles.tileDef}>
                        no workshop visit in 18 months, as a share of the group
                      </Text>
                    </Text>
                    <Text style={styles.compareCell}>{fmtPercent(headline.ai?.churn_rate)}</Text>
                    <Text style={styles.compareCell}>
                      {fmtPercent(headline.holdout?.churn_rate)}
                    </Text>
                  </View>

                  <View style={styles.compareRow}>
                    <Text style={[styles.compareCell, styles.compareKey]}>
                      Opted out{"\n"}
                      <Text style={styles.tileDef}>
                        owners who switched messages off, as a share of the group
                      </Text>
                    </Text>
                    <Text style={styles.compareCell}>{fmtPercent(headline.ai?.opt_out_rate)}</Text>
                    <Text style={styles.compareCell}>
                      {fmtPercent(headline.holdout?.opt_out_rate)}
                    </Text>
                  </View>

                  <View style={styles.compareRow}>
                    <Text style={[styles.compareCell, styles.compareKey]}>
                      Worth per owner{"\n"}
                      <Text style={styles.tileDef}>
                        mean of a modelled lifetime-value estimate — a model's guess
                      </Text>
                    </Text>
                    <Text style={styles.compareCell}>{fmtRupees(headline.ai?.lifetime_value)}</Text>
                    <Text style={styles.compareCell}>
                      {fmtRupees(headline.holdout?.lifetime_value)}
                    </Text>
                  </View>

                  <View style={styles.divider} />
                  <Text style={styles.cardTitle}>The difference, ORKION minus holdout</Text>
                  <Text style={styles.muted}>
                    Lapsed owners:{" "}
                    {headline.delta?.churn_rate != null
                      ? `${headline.delta.churn_rate <= 0 ? "" : "+"}${fmtPercent(
                          headline.delta.churn_rate
                        )} of the group`
                      : "—"}
                    {headline.delta?.churn_rate != null
                      ? headline.delta.churn_rate <= 0
                        ? " — fewer with ORKION"
                        : " — more with ORKION"
                      : ""}
                  </Text>
                  <Text style={styles.muted}>
                    Opted out:{" "}
                    {headline.delta?.opt_out_rate != null
                      ? `${headline.delta.opt_out_rate <= 0 ? "" : "+"}${fmtPercent(
                          headline.delta.opt_out_rate
                        )} of the group`
                      : "—"}
                  </Text>
                  <Text style={styles.muted}>
                    Worth per owner:{" "}
                    {headline.delta?.lifetime_value != null
                      ? `${headline.delta.lifetime_value >= 0 ? "+" : "−"}${fmtRupees(
                          Math.abs(headline.delta.lifetime_value)
                        )}`
                      : "—"}{" "}
                    (modelled)
                  </Text>
                  {(headline.ai?.owners ?? 0) < 20 || (headline.holdout?.owners ?? 0) < 20 ? (
                    <Text style={styles.footnote}>
                      Both groups are small in this demo, so treat the gap as a direction of
                      travel rather than a result.
                    </Text>
                  ) : null}
                  {headline.holdout_assigned != null ? (
                    <Text style={styles.footnote}>
                      {headline.holdout_assigned} owners are held out of ORKION's messaging
                      {headline.holdout_share != null
                        ? ` — ${fmtPercent(headline.holdout_share)} of all owners`
                        : ""}
                      .
                    </Text>
                  ) : null}
                </Card>
              </>
            ) : null}

            {/* ------------------------------------------- the months */}
            {months.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>Month by month</Text>
                <Card style={{ gap: spacing.sm }}>
                  <Text style={styles.footnote}>
                    Lapsed owners as a share of ORKION's group, each month. A closed month is read
                    back exactly as it was; an open one still moves.
                  </Text>
                  {months.map((row) => {
                    const rate = row.figures?.ai?.churn_rate;
                    const width = rate != null ? Math.max(2, (rate / worstChurn) * 100) : 0;
                    return (
                      <View key={row.period} style={styles.monthRow}>
                        <Text style={styles.monthLabel}>{monthWord(row.period)}</Text>
                        <View style={styles.bar}>
                          <View style={[styles.barFill, { width: `${width}%` }]} />
                        </View>
                        <Text style={styles.monthValue}>
                          {rate != null ? fmtPercent(rate) : "—"}
                        </Text>
                      </View>
                    );
                  })}
                  <Text style={styles.footnote}>
                    Owners counted each month:{" "}
                    {months
                      .map((m) => `${monthWord(m.period)} ${m.figures?.ai?.owners ?? 0}`)
                      .join(" · ")}
                  </Text>
                </Card>
              </>
            ) : null}

            {/* ------------------------------------------- the workshop */}
            {serviceTotal > 0 ? (
              <>
                <Text style={styles.sectionLabel}>In the workshop</Text>
                <Card style={{ gap: 4 }}>
                  {Object.entries(service)
                    .filter(([, count]) => count > 0)
                    .map(([status, count]) => (
                      <Text key={status} style={styles.muted}>
                        {fmtLabel(status)}: {count} of {serviceTotal} jobs
                      </Text>
                    ))}
                  <Text style={styles.footnote}>
                    Every repair order this dealer has, by where it sits now.
                  </Text>
                </Card>
              </>
            ) : null}

            {/* ------------------------------------------- the outbox */}
            {outbox.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>Waiting to go out · {outbox.length}</Text>
                {outbox.slice(0, 10).map((item) => (
                  <Card key={item.id} style={{ gap: 6 }}>
                    <Text style={styles.cardTitle}>{fmtLabel(item.channel)}</Text>
                    <Text style={styles.muted}>{item.content}</Text>
                    <TouchableOpacity
                      style={styles.pill}
                      disabled={busy === item.id}
                      onPress={() => send(item)}
                    >
                      <Ionicons name="send-outline" size={14} color={colors.teal} />
                      <Text style={styles.pillText}>
                        {busy === item.id ? "Sending…" : "Send it now"}
                      </Text>
                    </TouchableOpacity>
                  </Card>
                ))}
              </>
            ) : null}

            <Text style={styles.footnote}>
              {me?.role_label ?? fmtLabel(me?.role)} view
              {me?.store_name ? ` · ${me.store_name}` : ""}. Nothing on this screen is a target;
              each figure says what it counts and over what window.
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    paddingTop: 56,
    backgroundColor: colors.navBg,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  title: { ...typography.h2 },
  subtitle: { ...typography.caption, marginTop: 2 },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  sectionLabel: {
    ...typography.small,
    color: colors.textMuted,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: spacing.sm,
  },
  cardTitle: { ...typography.body, fontWeight: "600" },
  muted: { ...typography.small, lineHeight: 18 },
  footnote: { ...typography.caption, lineHeight: 16 },
  divider: { height: 1, backgroundColor: colors.cardBorder, marginVertical: 4 },

  tileWrap: { gap: spacing.sm },
  tile: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  tileValue: { fontSize: 24, fontWeight: "800", color: colors.text },
  tileLabel: { ...typography.body, fontWeight: "600", marginTop: 2 },
  tileDef: { ...typography.caption, lineHeight: 15 },
  tileOpen: {
    ...typography.small,
    color: colors.teal,
    fontWeight: "700",
    marginTop: spacing.xs,
  },

  riskHead: { ...typography.body, color: colors.text, fontWeight: "700" },
  riskRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  riskName: { ...typography.small, color: colors.text, fontWeight: "700" },
  riskScore: { ...typography.small, color: colors.red, fontWeight: "800" },

  compareHead: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  compareHeadText: { ...typography.small, color: colors.text, fontWeight: "700", textAlign: "right" },
  compareRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
    paddingTop: 6,
  },
  compareCell: { ...typography.small, color: colors.text, flex: 1, textAlign: "right" },
  compareKey: { flex: 1.6, textAlign: "left", color: colors.textMuted },

  monthRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  monthLabel: { ...typography.small, width: 70 },
  monthValue: { ...typography.small, color: colors.text, width: 48, textAlign: "right" },
  bar: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  barFill: { height: "100%", backgroundColor: colors.teal, borderRadius: 4 },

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
