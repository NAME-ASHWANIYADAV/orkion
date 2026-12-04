"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Users, Car, AlertTriangle, MessageSquare, TrendingDown, Send, Loader2, ChevronRight } from "lucide-react";
import Link from "next/link";

interface KPIs {
  total_customers: number;
  total_vehicles: number;
  high_churn_risk: number;
  open_cases: number;
  outbox_queued: number;
  avg_response_rate: number;
}

interface ChurnCustomer {
  customer_id: string;
  full_name: string;
  churn_risk_score: number;
  loyalty_tier: string;
  last_service_date: string | null;
  days_since_service: number | null;
  has_open_complaint: boolean;
  in_workshop: boolean;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

function staffFetch<T>(path: string): Promise<T> {
  const token = typeof window !== "undefined" ? localStorage.getItem("orkion_staff_token") : null;
  return fetch(`${API_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  }).then((r) => r.json());
}

function KpiTile({
  icon: Icon,
  label,
  value,
  color,
  sub,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
  color: string;
  sub?: string;
}) {
  return (
    <div className="orkion-card rounded-xl p-5">
      <div className={`w-9 h-9 rounded-lg ${color} flex items-center justify-center mb-3`}>
        <Icon className="w-4 h-4" />
      </div>
      <p className="text-2xl font-bold text-white">{value}</p>
      <p className="text-xs text-white/50 mt-0.5">{label}</p>
      {sub && <p className="text-xs text-white/30 mt-1">{sub}</p>}
    </div>
  );
}

function ChurnBar({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const color = pct >= 80 ? "bg-red-500" : pct >= 60 ? "bg-orange-500" : "bg-yellow-500";
  return (
    <div className="flex items-center gap-2 mt-1">
      <div className="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-white/50 w-8 text-right">{pct}%</span>
    </div>
  );
}

export default function AnalyticsPage() {
  const router = useRouter();
  const [kpis, setKpis] = useState<KPIs | null>(null);
  const [churnList, setChurnList] = useState<ChurnCustomer[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("orkion_staff_token")) {
      router.push("/login");
      return;
    }
    Promise.all([
      staffFetch<KPIs>("/api/v1/analytics/kpis"),
      staffFetch<ChurnCustomer[]>("/api/v1/analytics/churn-list"),
    ]).then(([k, c]) => {
      setKpis(k && typeof k === "object" && "total_customers" in k ? k : null);
      setChurnList(Array.isArray(c) ? c : []);
    }).finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-midnight flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/staff/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">Analytics Dashboard</span>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8 space-y-8">

        {/* KPI tiles */}
        {kpis && (
          <section>
            <h2 className="text-sm font-semibold text-white/50 uppercase tracking-wide mb-4">Overview</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <KpiTile icon={Users} label="Total Customers" value={kpis.total_customers} color="bg-blue-500/20 text-blue-400" />
              <KpiTile icon={Car} label="Vehicles Registered" value={kpis.total_vehicles} color="bg-teal-500/20 text-teal-400" />
              <KpiTile
                icon={TrendingDown}
                label="High Churn Risk"
                value={kpis.high_churn_risk}
                color="bg-red-500/20 text-red-400"
                sub={kpis.total_customers > 0 ? `${Math.round((kpis.high_churn_risk / kpis.total_customers) * 100)}% of base` : undefined}
              />
              <KpiTile icon={MessageSquare} label="Open Cases" value={kpis.open_cases} color="bg-orange-500/20 text-orange-400" />
              <KpiTile icon={Send} label="Outbox Queued" value={kpis.outbox_queued} color="bg-purple-500/20 text-purple-400" />
              <KpiTile
                icon={AlertTriangle}
                label="Avg Response Rate"
                value={`${Math.round(kpis.avg_response_rate * 100)}%`}
                color="bg-yellow-500/20 text-yellow-400"
              />
            </div>
          </section>
        )}

        {/* Churn Risk List */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-white/50 uppercase tracking-wide">Top Churn Risk Customers</h2>
            <Link href="/staff/tasks" className="text-xs text-teal-400 hover:text-teal-300 flex items-center gap-1">
              View Tasks <ChevronRight className="w-3 h-3" />
            </Link>
          </div>

          {churnList.length === 0 ? (
            <div className="orkion-card rounded-xl p-6 text-center">
              <p className="text-white/40 text-sm">No high-risk customers at the moment.</p>
            </div>
          ) : (
            <div className="orkion-card rounded-xl divide-y divide-white/5">
              {churnList.map((c) => (
                <Link
                  key={c.customer_id}
                  href={`/staff/owner360/${c.customer_id}`}
                  className="flex items-center gap-4 p-4 hover:bg-white/3 transition-colors"
                >
                  <div className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center shrink-0">
                    <span className="text-sm font-medium text-white/60">{c.full_name.charAt(0)}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium truncate">{c.full_name}</p>
                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        {c.has_open_complaint && (
                          <span className="text-xs bg-red-500/20 text-red-400 px-1.5 py-0.5 rounded">Case</span>
                        )}
                        <span className={`text-xs capitalize px-2 py-0.5 rounded-full ${
                          c.loyalty_tier === "gold" ? "bg-yellow-500/20 text-yellow-400" :
                          c.loyalty_tier === "silver" ? "bg-slate-400/20 text-slate-300" :
                          "bg-orange-500/20 text-orange-400"
                        }`}>
                          {c.loyalty_tier ?? "bronze"}
                        </span>
                      </div>
                    </div>
                    <ChurnBar score={c.churn_risk_score} />
                    <p className="text-xs text-white/30 mt-1">
                      {c.days_since_service !== null
                        ? `Last service: ${c.days_since_service} days ago`
                        : "No service history"}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-white/20 shrink-0" />
                </Link>
              ))}
            </div>
          )}
        </section>

      </main>
    </div>
  );
}
