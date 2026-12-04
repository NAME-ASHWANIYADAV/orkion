"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessageSquare, Plus, Loader2, CheckCircle, Clock, AlertCircle, X } from "lucide-react";
import Link from "next/link";
import { request } from "@/lib/api";

interface Case {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  created_at: string;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ComponentType<{ className?: string }> }> = {
  open: { label: "Open", color: "text-yellow-400", icon: Clock },
  in_progress: { label: "In Progress", color: "text-blue-400", icon: Clock },
  resolved: { label: "Resolved", color: "text-green-400", icon: CheckCircle },
  closed: { label: "Closed", color: "text-white/40", icon: CheckCircle },
};

const PRIORITY_CONFIG: Record<string, string> = {
  low: "text-white/40",
  normal: "text-white/60",
  high: "text-orange-400",
  urgent: "text-red-400",
};

const CASE_TEMPLATES = [
  "My vehicle is making an unusual noise",
  "Service quality concern from recent visit",
  "Billing discrepancy on repair order",
  "Parts still pending after repair",
  "Request for service records",
];

export default function CasesPage() {
  const router = useRouter();
  const [cases, setCases] = useState<Case[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("normal");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) {
      router.push("/login");
      return;
    }
    loadCases();
  }, [router]);

  async function loadCases() {
    setLoading(true);
    try {
      const data = await request<Case[]>("/api/v1/cases/my");
      setCases(data);
    } catch {
      setCases([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await request<Case>("/api/v1/cases/", {
        method: "POST",
        body: JSON.stringify({ title, description, priority }),
      });
      setTitle("");
      setDescription("");
      setPriority("normal");
      setShowForm(false);
      await loadCases();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to submit case");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center justify-between border-b border-white/5">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-white/60 hover:text-white">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <span className="font-semibold">My Cases</span>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="flex items-center gap-2 text-sm bg-teal-500/20 text-teal-400 hover:bg-teal-500/30 px-3 py-2 rounded-lg transition-colors"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? "Cancel" : "New Case"}
        </button>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-4">

        {/* New case form */}
        {showForm && (
          <form onSubmit={handleSubmit} className="orkion-card rounded-xl p-5 space-y-4 border border-teal-400/20">
            <h3 className="font-semibold text-sm">Submit a New Case</h3>

            {/* Quick templates */}
            <div>
              <p className="text-xs text-white/40 mb-2">Quick select:</p>
              <div className="flex flex-wrap gap-2">
                {CASE_TEMPLATES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTitle(t)}
                    className="text-xs bg-white/5 hover:bg-teal-500/10 border border-white/10 hover:border-teal-400/30 text-white/60 hover:text-teal-300 px-2 py-1 rounded-full transition-colors"
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs text-white/40 mb-1 block">Subject *</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Brief description of the issue"
                required
                className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-teal-400/50"
              />
            </div>

            <div>
              <label className="text-xs text-white/40 mb-1 block">Details (optional)</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide more context..."
                rows={3}
                className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white placeholder-white/30 resize-none focus:outline-none focus:border-teal-400/50"
              />
            </div>

            <div>
              <label className="text-xs text-white/40 mb-1 block">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="bg-white/5 border border-white/10 text-white rounded-lg px-3 py-2 text-sm"
              >
                <option value="low" className="bg-midnight">Low</option>
                <option value="normal" className="bg-midnight">Normal</option>
                <option value="high" className="bg-midnight">High</option>
                <option value="urgent" className="bg-midnight">Urgent</option>
              </select>
            </div>

            {error && <p className="text-red-400 text-sm">{error}</p>}

            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-white py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Submit Case
            </button>
          </form>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
          </div>
        ) : cases.length === 0 ? (
          <div className="orkion-card rounded-xl p-8 text-center">
            <MessageSquare className="w-10 h-10 text-white/20 mx-auto mb-3" />
            <p className="text-white/40 text-sm">No cases yet.</p>
            <p className="text-white/20 text-xs mt-1">Use "New Case" to report an issue or raise a concern.</p>
          </div>
        ) : (
          cases.map((c) => {
            const statusCfg = STATUS_CONFIG[c.status] ?? STATUS_CONFIG.open;
            const StatusIcon = statusCfg.icon;
            return (
              <div key={c.id} className="orkion-card rounded-xl p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm">{c.title}</p>
                    {c.description && (
                      <p className="text-xs text-white/40 mt-1 line-clamp-2">{c.description}</p>
                    )}
                    <div className="flex items-center gap-3 mt-2">
                      <span className={`text-xs font-medium flex items-center gap-1 ${statusCfg.color}`}>
                        <StatusIcon className="w-3 h-3" />
                        {statusCfg.label}
                      </span>
                      <span className={`text-xs capitalize ${PRIORITY_CONFIG[c.priority] ?? "text-white/40"}`}>
                        {c.priority} priority
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-white/30 shrink-0">
                    {new Date(c.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
}
