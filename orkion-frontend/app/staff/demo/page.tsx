"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, RefreshCw, Database, Zap, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";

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
  }).then((r) => {
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
  });
}

interface DemoStatus {
  tenant_id: string;
  customers: number;
  vehicles: number;
  events: number;
  seed_enabled: boolean;
}

interface SeedResult {
  status: "ok" | "error";
  stdout: string;
  stderr: string;
}

type ActionState = "idle" | "running" | "success" | "error";

export default function DemoControlPage() {
  const router = useRouter();
  const [status, setStatus] = useState<DemoStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [seedState, setSeedState] = useState<ActionState>("idle");
  const [seedResult, setSeedResult] = useState<SeedResult | null>(null);
  const [supervisorState, setSupervisorState] = useState<ActionState>("idle");
  const [log, setLog] = useState<string[]>([]);

  const addLog = (msg: string) => setLog((l) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...l.slice(0, 19)]);

  useEffect(() => {
    const token = localStorage.getItem("orkion_staff_token");
    if (!token) { router.push("/login"); return; }
    loadStatus();
  }, [router]);

  const loadStatus = () => {
    setLoading(true);
    staffFetch<DemoStatus>("/api/v1/admin/demo-status")
      .then(setStatus)
      .catch((e) => addLog(`Status check failed: ${e.message}`))
      .finally(() => setLoading(false));
  };

  const runSeed = async () => {
    setSeedState("running");
    addLog("Running seed script…");
    try {
      const r = await staffFetch<SeedResult>("/api/v1/admin/seed", { method: "POST" });
      setSeedResult(r);
      setSeedState(r.status === "ok" ? "success" : "error");
      addLog(`Seed ${r.status === "ok" ? "completed ✓" : "FAILED ✗"}`);
      loadStatus();
    } catch (e: unknown) {
      setSeedState("error");
      const msg = e instanceof Error ? e.message : "Unknown error";
      addLog(`Seed error: ${msg}`);
    }
  };

  const runSupervisor = async () => {
    setSupervisorState("running");
    addLog("Triggering AI supervisor for all customers…");
    try {
      const r = await staffFetch<{ triggered: number; decisions: unknown[] }>("/api/v1/ai/supervisor/run-all", {
        method: "POST",
      });
      setSupervisorState("success");
      addLog(`Supervisor done — ${(r as { triggered?: number }).triggered ?? 0} customers processed`);
    } catch (e: unknown) {
      setSupervisorState("error");
      const msg = e instanceof Error ? e.message : "Unknown error";
      addLog(`Supervisor error: ${msg}`);
    }
  };

  const StateIcon = ({ s }: { s: ActionState }) => {
    if (s === "running") return <Loader2 className="w-4 h-4 animate-spin text-teal-400" />;
    if (s === "success") return <CheckCircle2 className="w-4 h-4 text-green-400" />;
    if (s === "error") return <AlertTriangle className="w-4 h-4 text-red-400" />;
    return null;
  };

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/staff/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <p className="font-semibold">Demo Control Panel</p>
          <p className="text-xs text-white/40">Staff-only · admin access required</p>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">

        {/* Tenant status */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-white/40 uppercase tracking-wide">Tenant Status</p>
            <button onClick={loadStatus} className="text-xs text-teal-400 hover:text-teal-300 flex items-center gap-1">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          {loading ? (
            <div className="orkion-card rounded-xl p-6 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-teal-400" />
            </div>
          ) : status ? (
            <div className="orkion-card rounded-xl p-5">
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <p className="text-2xl font-bold text-teal-400">{status.customers}</p>
                  <p className="text-xs text-white/40 mt-1">Customers</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-blue-400">{status.vehicles}</p>
                  <p className="text-xs text-white/40 mt-1">Vehicles</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-purple-400">{status.events}</p>
                  <p className="text-xs text-white/40 mt-1">Events</p>
                </div>
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs">
                <span className={`w-2 h-2 rounded-full ${status.seed_enabled ? "bg-green-400" : "bg-red-400"}`} />
                <span className="text-white/40">Seed {status.seed_enabled ? "enabled" : "disabled"}</span>
                <span className="text-white/20 ml-auto font-mono">{status.tenant_id.slice(0, 8)}…</span>
              </div>
            </div>
          ) : (
            <div className="orkion-card rounded-xl p-5 text-center text-white/40 text-sm">
              Could not load status
            </div>
          )}
        </section>

        {/* Actions */}
        <section>
          <p className="text-xs text-white/40 uppercase tracking-wide mb-3">Actions</p>
          <div className="space-y-3">

            {/* Seed */}
            <div className="orkion-card rounded-xl p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <Database className="w-5 h-5 text-teal-400 shrink-0" />
                  <div>
                    <p className="text-sm font-medium">Reset &amp; Re-seed Demo Data</p>
                    <p className="text-xs text-white/40 mt-0.5">Runs seed.py — creates demo customers, vehicles, events</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StateIcon s={seedState} />
                  <button
                    onClick={runSeed}
                    disabled={seedState === "running" || !status?.seed_enabled}
                    className="text-xs bg-teal-500 hover:bg-teal-400 disabled:opacity-40 px-3 py-1.5 rounded-lg font-medium transition-colors"
                  >
                    Run
                  </button>
                </div>
              </div>
              {seedResult && (
                <div className="mt-3 bg-black/30 rounded-lg p-3 text-xs font-mono text-white/50 max-h-32 overflow-y-auto">
                  {seedResult.stdout || seedResult.stderr || "No output"}
                </div>
              )}
              {!status?.seed_enabled && (
                <p className="text-xs text-orange-400 mt-2">⚠ SEED_ENABLED=false — set it in .env to enable this action</p>
              )}
            </div>

            {/* AI Supervisor bulk run */}
            <div className="orkion-card rounded-xl p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <Zap className="w-5 h-5 text-purple-400 shrink-0" />
                  <div>
                    <p className="text-sm font-medium">Run AI Supervisor (All Customers)</p>
                    <p className="text-xs text-white/40 mt-0.5">Processes every customer through the 6-agent pipeline</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StateIcon s={supervisorState} />
                  <button
                    onClick={runSupervisor}
                    disabled={supervisorState === "running"}
                    className="text-xs bg-purple-500 hover:bg-purple-400 disabled:opacity-40 px-3 py-1.5 rounded-lg font-medium transition-colors"
                  >
                    Run
                  </button>
                </div>
              </div>
            </div>

          </div>
        </section>

        {/* Activity log */}
        {log.length > 0 && (
          <section>
            <p className="text-xs text-white/40 uppercase tracking-wide mb-3">Activity Log</p>
            <div className="orkion-card rounded-xl p-4 space-y-1 max-h-48 overflow-y-auto">
              {log.map((entry, i) => (
                <p key={i} className="text-xs font-mono text-white/50">{entry}</p>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
