"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { Customer } from "@/lib/api";
import { ArrowLeft, Zap, Wrench, AlertTriangle, TrendingUp, MessageSquare, Shield, Car } from "lucide-react";
import Link from "next/link";

interface OwnerTwin {
  avg_daily_km: number | null;
  estimated_odometer_km: number | null;
  next_service_due_date: string | null;
  service_trigger: string | null;
  warranty_stage: string | null;
  warranty_days_remaining: number | null;
  churn_risk_score: number;
  loyalty_tier: string;
  loyalty_points: number;
  has_open_complaint: boolean;
  in_workshop: boolean;
  updated_at: string | null;
}

interface Case {
  id: string;
  title: string;
  status: string;
  priority: string;
  created_at: string;
}

interface OutboxItem {
  id: string;
  channel: string;
  content: string;
  status: string;
  created_at: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

function staffFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = typeof window !== "undefined" ? localStorage.getItem("orkion_staff_token") : null;
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string>),
    },
  }).then((r) => (r.ok ? r.json() : null));
}

export default function Owner360Page() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [twin, setTwin] = useState<OwnerTwin | null>(null);
  const [cases, setCases] = useState<Case[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiResult, setAiResult] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!localStorage.getItem("orkion_staff_token")) { router.push("/login"); return; }
    Promise.all([
      api.staff.getCustomer(id),
      staffFetch<OwnerTwin>(`/api/v1/ai/owner-twin/${id}`),
      staffFetch<Case[]>(`/api/v1/cases/staff?status=open&limit=10`),
      staffFetch<OutboxItem[]>(`/api/v1/ai/outbox?status=queued&limit=5`),
    ])
      .then(([c, t, cs, ob]) => {
        setCustomer(c);
        setTwin(t);
        // Filter cases/outbox to this customer
        const cArr = Array.isArray(cs) ? cs : [];
        const oArr = Array.isArray(ob) ? ob : [];
        // Cases are already tenant-scoped — show all open ones for now
        // (a customer_id filter would need backend support)
        setCases(cArr.slice(0, 3));
        setOutbox(oArr.slice(0, 3));
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id, router]);

  const runSupervisor = async () => {
    setAiRunning(true);
    try {
      const data = await staffFetch<Record<string, unknown>>("/api/v1/ai/supervisor/run", {
        method: "POST",
        body: JSON.stringify({ customer_id: id }),
      });
      setAiResult(data ?? { error: "No response" });
    } catch {
      setAiResult({ error: "Failed to run supervisor" });
    } finally {
      setAiRunning(false);
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-midnight flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  const churnRisk = twin ? Math.round(twin.churn_risk_score * 100) : 0;
  const riskColor = churnRisk > 60 ? "text-red-400" : churnRisk > 30 ? "text-yellow-400" : "text-green-400";
  const tierColor: Record<string, string> = {
    gold: "text-yellow-400", silver: "text-slate-300", bronze: "text-orange-400"
  };

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/staff/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <p className="font-semibold">Owner 360</p>
          <p className="text-xs text-white/40">{customer?.full_name}</p>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">

        {/* Customer header */}
        <div className="orkion-card rounded-xl p-5 flex items-start justify-between">
          <div>
            <h1 className="text-xl font-bold">{customer?.full_name}</h1>
            <p className="text-sm text-white/50 mt-0.5">{customer?.email}</p>
            <div className="flex gap-2 mt-3 flex-wrap">
              <span className="text-xs bg-white/10 text-white/60 px-2 py-1 rounded capitalize">
                {customer?.preferred_channel}
              </span>
              <span className="text-xs bg-white/10 text-white/60 px-2 py-1 rounded">
                {customer?.preferred_language?.toUpperCase() || "EN"}
              </span>
              <span className="text-xs bg-white/10 text-white/60 px-2 py-1 rounded">
                <Car className="w-3 h-3 inline mr-1" />{customer?.vehicle_count} vehicle{customer?.vehicle_count !== 1 ? "s" : ""}
              </span>
              {twin?.in_workshop && (
                <span className="text-xs bg-orange-500/20 text-orange-400 px-2 py-1 rounded">In Workshop</span>
              )}
            </div>
          </div>
          <button
            onClick={runSupervisor}
            disabled={aiRunning}
            className="flex items-center gap-2 bg-teal-500 hover:bg-teal-400 disabled:opacity-50 px-4 py-2 rounded-xl text-sm font-medium transition-colors shrink-0"
          >
            <Zap className="w-4 h-4" />
            {aiRunning ? "Running…" : "Run AI"}
          </button>
        </div>

        {/* AI result */}
        {aiResult && (
          <div className={`orkion-card rounded-xl p-5 border ${
            aiResult.decision === "send" ? "border-teal-400/40 bg-teal-500/5" : "border-white/10"
          }`}>
            <p className="text-sm font-semibold mb-3 flex items-center gap-2">
              <Zap className="w-4 h-4 text-teal-400" /> AI Supervisor Result
            </p>
            {aiResult.decision === "send" ? (
              <div className="space-y-2 text-sm">
                <div className="flex gap-2"><span className="text-white/40 w-24">Agent:</span><span className="text-teal-300 capitalize">{String(aiResult.agent)}</span></div>
                <div className="flex gap-2"><span className="text-white/40 w-24">Channel:</span><span className="capitalize">{String(aiResult.channel)}</span></div>
                <div className="flex gap-2"><span className="text-white/40 w-24">Score:</span><span>{(aiResult.score as number)?.toFixed(2)}</span></div>
                <div className="mt-3 bg-white/5 rounded-lg p-3 text-xs text-white/70 italic">{String(aiResult.message_preview)}…</div>
              </div>
            ) : (
              <p className="text-sm text-white/50">Decision: <span className="text-white capitalize">{String(aiResult.decision)}</span></p>
            )}
          </div>
        )}

        {/* Owner Twin */}
        {twin ? (
          <section>
            <p className="text-xs text-white/40 uppercase tracking-wide mb-3">Owner Twin</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="orkion-card rounded-xl p-4 col-span-2">
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div>
                    <p className="text-white/40 text-xs">Daily KM</p>
                    <p className="font-semibold mt-1">{twin.avg_daily_km?.toFixed(0) ?? "—"} km</p>
                  </div>
                  <div>
                    <p className="text-white/40 text-xs">Odometer</p>
                    <p className="font-semibold mt-1">{twin.estimated_odometer_km?.toLocaleString("en-IN") ?? "—"} km</p>
                  </div>
                  <div>
                    <p className="text-white/40 text-xs">Loyalty</p>
                    <p className={`font-semibold mt-1 capitalize ${tierColor[twin.loyalty_tier] ?? "text-orange-400"}`}>
                      {twin.loyalty_tier} · {twin.loyalty_points} pts
                    </p>
                  </div>
                </div>
              </div>

              <div className="orkion-card rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Wrench className="w-4 h-4 text-teal-400" />
                  <span className="text-xs text-white/40">Next Service</span>
                </div>
                <p className="font-medium text-sm">{twin.next_service_due_date || "—"}</p>
                {twin.service_trigger && (
                  <span className="text-xs bg-yellow-500/20 text-yellow-300 px-2 py-0.5 rounded mt-1 inline-block capitalize">
                    {twin.service_trigger}
                  </span>
                )}
              </div>

              <div className="orkion-card rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <TrendingUp className="w-4 h-4 text-orange-400" />
                  <span className="text-xs text-white/40">Churn Risk</span>
                </div>
                <p className={`font-semibold text-2xl ${riskColor}`}>{churnRisk}%</p>
                <div className="mt-2 h-1.5 bg-white/10 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${churnRisk > 60 ? "bg-red-500" : churnRisk > 30 ? "bg-yellow-500" : "bg-green-500"}`}
                    style={{ width: `${churnRisk}%` }} />
                </div>
              </div>

              {twin.has_open_complaint && (
                <div className="orkion-card rounded-xl p-4 col-span-2 border border-red-500/30 bg-red-500/5">
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertTriangle className="w-4 h-4" />
                    <span className="text-sm font-medium">Open Complaint</span>
                  </div>
                  <p className="text-xs text-white/40 mt-1">Customer has an unresolved case. Check the Tasks queue.</p>
                </div>
              )}
            </div>
          </section>
        ) : (
          <div className="orkion-card rounded-xl p-6 text-center text-white/40 text-sm">
            Owner Twin not yet computed. Click Run AI to generate.
          </div>
        )}

        {/* Open Cases */}
        {cases.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Shield className="w-4 h-4 text-red-400" />
              <p className="text-xs text-white/40 uppercase tracking-wide">Open Cases (Tenant)</p>
            </div>
            <div className="space-y-2">
              {cases.map((c) => (
                <div key={c.id} className="orkion-card rounded-xl p-4">
                  <div className="flex items-start justify-between">
                    <p className="text-sm font-medium">{c.title}</p>
                    <span className={`text-xs px-2 py-0.5 rounded-full ml-2 shrink-0 ${
                      c.priority === "urgent" ? "bg-red-500/20 text-red-400" :
                      c.priority === "high" ? "bg-orange-500/20 text-orange-400" :
                      "bg-white/10 text-white/50"
                    } capitalize`}>{c.priority}</span>
                  </div>
                  <p className="text-xs text-white/30 mt-1">
                    {new Date(c.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Outbox preview */}
        {outbox.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <MessageSquare className="w-4 h-4 text-teal-400" />
              <p className="text-xs text-white/40 uppercase tracking-wide">Queued Messages</p>
            </div>
            <div className="space-y-2">
              {outbox.map((item) => (
                <div key={item.id} className="orkion-card rounded-xl p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${
                      item.channel === "whatsapp" ? "bg-green-500/20 text-green-400" :
                      item.channel === "email" ? "bg-blue-500/20 text-blue-400" :
                      "bg-white/10 text-white/60"
                    }`}>{item.channel}</span>
                  </div>
                  <p className="text-sm text-white/70 line-clamp-2">{item.content}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
