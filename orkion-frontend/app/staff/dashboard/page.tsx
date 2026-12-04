"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken } from "@/lib/api";
import type { Customer } from "@/lib/api";
import { Users, MessageSquare, Zap, Search } from "lucide-react";
import Link from "next/link";

export default function StaffDashboardPage() {
  const router = useRouter();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filtered, setFiltered] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const token = localStorage.getItem("orkion_staff_token");
    if (!token) { router.replace("/login"); return; }

    api.staff.listCustomers(0, 100)
      .then((cs) => { setCustomers(cs); setFiltered(cs); })
      .catch(() => setError("Failed to load customers."))
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    const q = search.toLowerCase();
    setFiltered(q ? customers.filter(c =>
      c.full_name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)
    ) : customers);
  }, [search, customers]);

  const CHANNEL_EMOJI: Record<string, string> = {
    whatsapp: "💬", email: "📧", sms: "📱", push: "🔔",
  };

  return (
    <div className="min-h-screen bg-midnight text-white">
      <nav className="orkion-nav-bg px-6 py-4 flex items-center justify-between border-b border-white/5">
        <h1 className="text-xl font-bold">
          <span className="text-teal-400">ORK</span>ION
          <span className="text-white/40 text-sm font-normal ml-2">Staff Console</span>
        </h1>
        <div className="flex items-center gap-4">
          <Link href="/staff/analytics" className="flex items-center gap-1.5 text-sm text-white/60 hover:text-teal-400 transition-colors">
            Analytics
          </Link>
          <Link href="/staff/tasks" className="flex items-center gap-1.5 text-sm text-white/60 hover:text-teal-400 transition-colors">
            Tasks
          </Link>
          <Link href="/staff/demo" className="flex items-center gap-1.5 text-sm text-white/60 hover:text-orange-400 transition-colors">
            Demo
          </Link>
          <Link href="/staff/outbox" className="flex items-center gap-1.5 text-sm text-white/60 hover:text-teal-400 transition-colors">
            <MessageSquare className="w-4 h-4" />
            Outbox
          </Link>
          <button
            onClick={() => { clearToken(); localStorage.removeItem("orkion_staff_token"); router.push("/login"); }}
            className="text-xs text-white/40 hover:text-white transition-colors"
          >
            Sign out
          </button>
        </div>
      </nav>

      <main className="max-w-5xl mx-auto px-4 py-8">
        {/* Stats bar */}
        <div className="grid grid-cols-3 gap-4 mb-8">
          <div className="orkion-card rounded-xl p-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-teal-400" />
              <span className="text-xs text-white/50">Customers</span>
            </div>
            <p className="text-2xl font-bold mt-2">{customers.length}</p>
          </div>
          <div className="orkion-card rounded-xl p-4">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-yellow-400" />
              <span className="text-xs text-white/50">AI Supervisor</span>
            </div>
            <p className="text-sm text-white/60 mt-2">Select a customer → Run AI</p>
          </div>
          <div className="orkion-card rounded-xl p-4">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-purple-400" />
              <span className="text-xs text-white/50">Message Outbox</span>
            </div>
            <Link href="/staff/outbox" className="text-sm text-teal-400 hover:underline mt-2 block">
              View queued →
            </Link>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-6">
          <Search className="w-4 h-4 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search customers…"
            className="w-full bg-white/5 border border-white/10 rounded-xl pl-9 pr-4 py-3 text-sm text-white placeholder-white/30 focus:outline-none focus:border-teal-400/50"
          />
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 px-4 py-3 rounded-xl mb-4 text-sm">
            {error}
          </div>
        )}

        {/* Customer table */}
        {loading ? (
          <div className="text-center py-16 text-white/40">Loading…</div>
        ) : (
          <div className="orkion-card rounded-2xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="text-left px-5 py-3 text-white/40 font-medium">Customer</th>
                  <th className="text-left px-5 py-3 text-white/40 font-medium">Email</th>
                  <th className="text-left px-5 py-3 text-white/40 font-medium">Channel</th>
                  <th className="text-left px-5 py-3 text-white/40 font-medium">Vehicles</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id} className="border-t border-white/5 hover:bg-white/3 transition-colors">
                    <td className="px-5 py-4 font-medium">{c.full_name}</td>
                    <td className="px-5 py-4 text-white/50">{c.email}</td>
                    <td className="px-5 py-4">
                      <span className="flex items-center gap-1 text-white/60">
                        {CHANNEL_EMOJI[c.preferred_channel] ?? "📧"}
                        <span className="capitalize">{c.preferred_channel}</span>
                      </span>
                    </td>
                    <td className="px-5 py-4 text-white/50">{c.vehicle_count}</td>
                    <td className="px-5 py-4 text-right">
                      <Link
                        href={`/staff/owner360/${c.id}`}
                        className="text-xs font-medium text-teal-400 hover:text-teal-300 transition-colors"
                      >
                        Owner 360 →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <div className="py-10 text-center text-white/30 text-sm">No customers match your search.</div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
