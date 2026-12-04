"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessageSquare, FileText, CheckSquare, Loader2, ChevronRight } from "lucide-react";
import Link from "next/link";

interface StaffCase {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  created_at: string;
}

interface OutboxItem {
  id: string;
  customer_id: string;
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
  }).then((r) => r.json());
}

type Tab = "cases" | "outbox";

export default function StaffTasksPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("cases");
  const [cases, setCases] = useState<StaffCase[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);

  useEffect(() => {
    if (!localStorage.getItem("orkion_staff_token")) {
      router.push("/login");
      return;
    }
    loadAll();
  }, [router]);

  async function loadAll() {
    setLoading(true);
    const [c, o] = await Promise.all([
      staffFetch<StaffCase[]>("/api/v1/cases/staff?status=open&limit=50"),
      staffFetch<OutboxItem[]>("/api/v1/ai/outbox?status=queued&limit=50"),
    ]);
    setCases(Array.isArray(c) ? c : []);
    setOutbox(Array.isArray(o) ? o : []);
    setLoading(false);
  }

  async function updateCaseStatus(caseId: string, status: string) {
    setUpdating(caseId);
    await staffFetch(`/api/v1/cases/staff/${caseId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    setCases((prev) => prev.filter((c) => c.id !== caseId || status === "open"));
    await loadAll();
    setUpdating(null);
  }

  async function markOutboxSent(id: string) {
    setUpdating(id);
    await staffFetch(`/api/v1/ai/outbox/${id}/mark-sent`, { method: "POST" });
    setOutbox((prev) => prev.filter((o) => o.id !== id));
    setUpdating(null);
  }

  const openCases = cases.filter((c) => c.status === "open");
  const priorityOrder: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/staff/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">Task Queue</span>
      </header>

      {/* Tab bar */}
      <div className="max-w-3xl mx-auto px-4 pt-6">
        <div className="flex gap-1 bg-white/5 p-1 rounded-xl mb-6">
          {(["cases", "outbox"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                tab === t ? "bg-white/10 text-white" : "text-white/40 hover:text-white/60"
              }`}
            >
              {t === "cases" ? <MessageSquare className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
              {t === "cases" ? `Cases (${openCases.length})` : `Outbox (${outbox.length})`}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-3xl mx-auto px-4 pb-8 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
          </div>
        ) : tab === "cases" ? (
          openCases.length === 0 ? (
            <div className="orkion-card rounded-xl p-8 text-center">
              <CheckSquare className="w-10 h-10 text-green-400 mx-auto mb-3" />
              <p className="text-white/60 font-medium">All caught up!</p>
              <p className="text-white/30 text-sm mt-1">No open cases at the moment.</p>
            </div>
          ) : (
            [...openCases]
              .sort((a, b) => (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2))
              .map((c) => (
                <div key={c.id} className="orkion-card rounded-xl p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        {c.priority === "urgent" && (
                          <span className="text-xs bg-red-500/20 text-red-400 px-2 py-0.5 rounded-full font-medium">URGENT</span>
                        )}
                        {c.priority === "high" && (
                          <span className="text-xs bg-orange-500/20 text-orange-400 px-2 py-0.5 rounded-full font-medium">HIGH</span>
                        )}
                      </div>
                      <p className="font-medium text-sm">{c.title}</p>
                      {c.description && (
                        <p className="text-xs text-white/40 mt-1 line-clamp-2">{c.description}</p>
                      )}
                      <p className="text-xs text-white/30 mt-2">
                        {new Date(c.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2 shrink-0">
                      <button
                        onClick={() => updateCaseStatus(c.id, "in_progress")}
                        disabled={updating === c.id}
                        className="text-xs bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                      >
                        {updating === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Pick Up"}
                      </button>
                      <button
                        onClick={() => updateCaseStatus(c.id, "resolved")}
                        disabled={updating === c.id}
                        className="text-xs bg-green-500/20 text-green-400 hover:bg-green-500/30 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                      >
                        Resolve
                      </button>
                    </div>
                  </div>
                </div>
              ))
          )
        ) : (
          outbox.length === 0 ? (
            <div className="orkion-card rounded-xl p-8 text-center">
              <CheckSquare className="w-10 h-10 text-green-400 mx-auto mb-3" />
              <p className="text-white/60 font-medium">Outbox empty!</p>
              <p className="text-white/30 text-sm mt-1">No messages queued to send.</p>
            </div>
          ) : (
            outbox.map((item) => (
              <div key={item.id} className="orkion-card rounded-xl p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${
                        item.channel === "whatsapp" ? "bg-green-500/20 text-green-400" :
                        item.channel === "email" ? "bg-blue-500/20 text-blue-400" :
                        "bg-white/10 text-white/60"
                      }`}>
                        {item.channel}
                      </span>
                      <span className="text-xs text-white/30">{item.customer_id.slice(0, 8)}</span>
                    </div>
                    <p className="text-sm text-white/80 line-clamp-2">{item.content}</p>
                    <p className="text-xs text-white/30 mt-2">
                      {new Date(item.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                  <button
                    onClick={() => markOutboxSent(item.id)}
                    disabled={updating === item.id}
                    className="text-xs bg-teal-500/20 text-teal-400 hover:bg-teal-500/30 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 shrink-0"
                  >
                    {updating === item.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Mark Sent"}
                  </button>
                </div>
              </div>
            ))
          )
        )}
      </main>
    </div>
  );
}
