"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessageSquare, CheckCircle, Clock } from "lucide-react";
import Link from "next/link";

interface OutboxItem {
  id: string;
  customer_id: string;
  channel: string;
  content: string;
  status: string;
  created_at: string;
}

const CHANNEL_EMOJI: Record<string, string> = {
  whatsapp: "💬",
  email: "📧",
  sms: "📱",
  app: "🔔",
};

export default function OutboxPage() {
  const router = useRouter();
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState<string | null>(null);
  const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  const token = typeof window !== "undefined" ? localStorage.getItem("orkion_staff_token") : null;

  useEffect(() => {
    if (!token) { router.push("/login"); return; }
    fetch(`${API}/api/v1/ai/outbox?status=queued`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => r.ok ? r.json() : [])
      .then(setItems)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [router, API, token]);

  const markSent = async (id: string) => {
    setMarking(id);
    try {
      await fetch(`${API}/api/v1/ai/outbox/${id}/mark-sent`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      setItems((prev) => prev.filter((i) => i.id !== id));
    } catch (e) {
      console.error(e);
    } finally {
      setMarking(null);
    }
  };

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/staff/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">AI Message Outbox</span>
        {items.length > 0 && (
          <span className="ml-auto text-xs bg-teal-500/20 text-teal-400 px-2 py-0.5 rounded-full">
            {items.length} queued
          </span>
        )}
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-4">
        {loading ? (
          <div className="text-center py-16 text-white/40">Loading…</div>
        ) : items.length === 0 ? (
          <div className="orkion-card rounded-xl p-8 text-center">
            <CheckCircle className="w-12 h-12 text-green-400 mx-auto mb-3" />
            <p className="text-white/50">All messages sent. Outbox is empty.</p>
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="orkion-card rounded-xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-lg">{CHANNEL_EMOJI[item.channel] || "📨"}</span>
                    <span className="text-xs bg-white/10 px-2 py-0.5 rounded capitalize">{item.channel}</span>
                    <span className="text-xs text-white/30 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(item.created_at).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <p className="text-sm text-white/80 leading-relaxed">{item.content}</p>
                  <p className="text-xs text-white/30 mt-2">Customer: {item.customer_id.slice(0, 8)}…</p>
                </div>
                <button
                  onClick={() => markSent(item.id)}
                  disabled={marking === item.id}
                  className="shrink-0 flex items-center gap-1.5 bg-green-500/20 hover:bg-green-500/30 text-green-400 px-3 py-2 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  {marking === item.id ? "…" : "Mark Sent"}
                </button>
              </div>
            </div>
          ))
        )}
      </main>
    </div>
  );
}
