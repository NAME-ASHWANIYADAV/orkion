"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { Vehicle } from "@/lib/api";
import { Car, Wrench, FileText, MessageCircle, Gift, Shield, TrendingUp, BarChart2 } from "lucide-react";
import Link from "next/link";

const NAV_TILES = [
  { label: "My Car", icon: Car, href: "/my-car", color: "text-teal-400" },
  { label: "Service", icon: Wrench, href: "/service", color: "text-blue-400" },
  { label: "Documents", icon: FileText, href: "/documents", color: "text-purple-400" },
  { label: "AI Chat", icon: MessageCircle, href: "/chat", color: "text-teal-400" },
  { label: "Loyalty", icon: Gift, href: "/loyalty", color: "text-yellow-400" },
  { label: "Cases", icon: Shield, href: "/cases", color: "text-red-400" },
  { label: "Insights", icon: BarChart2, href: "/insights", color: "text-cyan-400" },
  { label: "Settings", icon: TrendingUp, href: "/preferences", color: "text-white/60" },
];

const STAGE_COLORS: Record<string, string> = {
  delivered: "bg-blue-500/20 text-blue-300",
  service_due: "bg-yellow-500/20 text-yellow-300",
  in_service: "bg-orange-500/20 text-orange-300",
  warranty_active: "bg-green-500/20 text-green-300",
  warranty_expiring: "bg-red-500/20 text-red-300",
  trade_in_candidate: "bg-purple-500/20 text-purple-300",
};

export default function DashboardPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<{ full_name: string } | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [openCasesCount, setOpenCasesCount] = useState(0);

  useEffect(() => {
    const token = localStorage.getItem("orkion_token");
    if (!token) { router.push("/login"); return; }

    Promise.all([
      api.owner.getProfile(),
      api.vehicles.list(),
      api.cases.myCases().catch(() => []),
    ])
      .then(([p, v, cases]) => {
        setProfile(p);
        setVehicles(v);
        const openCount = Array.isArray(cases)
          ? cases.filter((c: { status: string }) => c.status === "open" || c.status === "in_progress").length
          : 0;
        setOpenCasesCount(openCount);
      })
      .catch(() => router.push("/login"))
      .finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-midnight flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";

  return (
    <div className="min-h-screen bg-midnight text-white">
      {/* Top Nav */}
      <header className="orkion-nav-bg px-6 py-4 flex items-center justify-between border-b border-white/5">
        <span className="text-xl font-bold tracking-tight">
          <span className="text-teal-400">ORK</span>ION
        </span>
        <div className="flex items-center gap-3">
          {openCasesCount > 0 && (
            <Link href="/cases" className="flex items-center gap-1.5 bg-red-500/20 text-red-400 text-xs px-2.5 py-1 rounded-full hover:bg-red-500/30 transition-colors">
              <Shield className="w-3 h-3" />
              {openCasesCount} open {openCasesCount === 1 ? "case" : "cases"}
            </Link>
          )}
          <span className="text-sm text-white/60">Hello, {firstName}</span>
          <button
            onClick={() => { localStorage.clear(); router.push("/login"); }}
            className="text-xs text-white/40 hover:text-white/70 transition-colors"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        {/* Greeting */}
        <div>
          <h1 className="text-2xl font-semibold">Your Ownership Journey</h1>
          <p className="text-white/50 text-sm mt-1">Everything about your vehicle, in one place.</p>
        </div>

        {/* Quick nav grid */}
        <section>
          <div className="grid grid-cols-4 gap-3">
            {NAV_TILES.map((tile) => {
              const badge = tile.href === "/cases" && openCasesCount > 0 ? openCasesCount : 0;
              return (
                <Link
                  key={tile.href}
                  href={tile.href}
                  className="orkion-card flex flex-col items-center gap-2 py-4 rounded-xl hover:border-teal-400/40 transition-colors group relative"
                >
                  <div className="relative">
                    <tile.icon className={`w-6 h-6 ${tile.color} group-hover:scale-110 transition-transform`} />
                    {badge > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                        {badge > 9 ? "9+" : badge}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-white/70 group-hover:text-white transition-colors text-center leading-tight">
                    {tile.label}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Vehicles */}
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-white/80">Your Vehicles</h2>
          {vehicles.length === 0 ? (
            <div className="orkion-card rounded-xl p-6 text-center text-white/40">
              No vehicles registered yet.
            </div>
          ) : (
            vehicles.map((v) => (
              <Link key={v.id} href={`/my-car/${v.id}`}>
                <div className="orkion-card rounded-xl p-5 hover:border-teal-400/40 transition-colors cursor-pointer">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-semibold text-white">
                        {v.vehicle_model?.make} {v.vehicle_model?.model} {v.vehicle_model?.year}
                      </p>
                      <p className="text-sm text-white/50 mt-0.5">{v.reg_number || v.vin}</p>
                    </div>
                    {v.ownership_stage && (
                      <span className={`text-xs px-2 py-1 rounded-full font-medium ${STAGE_COLORS[v.ownership_stage] ?? "bg-white/10 text-white/60"}`}>
                        {v.ownership_stage.replace(/_/g, " ")}
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex gap-4 text-xs text-white/40">
                    {v.delivery_date && (
                      <span>Delivered {new Date(v.delivery_date).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</span>
                    )}
                    {v.warranty_expiry_date && (
                      <span>Warranty until {new Date(v.warranty_expiry_date).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</span>
                    )}
                  </div>
                </div>
              </Link>
            ))
          )}
        </section>
      </main>
    </div>
  );
}
