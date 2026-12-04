"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Gift, Star, Loader2 } from "lucide-react";
import Link from "next/link";
import { loyalty as loyaltyApi, LoyaltyData } from "@/lib/api";

const TIER_CONFIG: Record<string, { color: string; bg: string; border: string }> = {
  bronze: { color: "text-orange-400", bg: "bg-orange-500/10", border: "border-orange-500/30" },
  silver: { color: "text-slate-300", bg: "bg-slate-500/10", border: "border-slate-400/30" },
  gold: { color: "text-yellow-400", bg: "bg-yellow-500/10", border: "border-yellow-500/30" },
};

export default function LoyaltyPage() {
  const router = useRouter();
  const [data, setData] = useState<LoyaltyData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) {
      router.push("/login");
      return;
    }
    loyaltyApi.getMe()
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-midnight flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
      </div>
    );
  }

  const tier = data?.tier ?? "bronze";
  const cfg = TIER_CONFIG[tier] ?? TIER_CONFIG.bronze;
  const points = data?.points_balance ?? 0;
  const threshold = data?.next_tier_threshold ?? 1000;
  const ptsToNext = data?.points_to_next_tier ?? threshold;
  const progress = threshold > 0 ? Math.min(100, ((threshold - ptsToNext) / threshold) * 100) : 0;

  // Animated ring
  const [animProgress, setAnimProgress] = useState(0);
  const hasAnimated = useRef(false);
  useEffect(() => {
    if (!hasAnimated.current && data) {
      hasAnimated.current = true;
      let start: number | null = null;
      const duration = 1200;
      const target = progress;
      const step = (ts: number) => {
        if (!start) start = ts;
        const elapsed = ts - start;
        const frac = Math.min(elapsed / duration, 1);
        // ease-out cubic
        const eased = 1 - Math.pow(1 - frac, 3);
        setAnimProgress(eased * target);
        if (frac < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }, [data, progress]);

  const R = 80;
  const circumference = 2 * Math.PI * R;
  const tierStrokeColor = tier === "gold" ? "#facc15" : tier === "silver" ? "#cbd5e1" : "#fb923c";
  const dash = (animProgress / 100) * circumference;

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">Loyalty Rewards</span>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        {/* Points card */}
        <div className={`orkion-card rounded-2xl p-6 ${cfg.border} border`}>
          <div className="flex items-center gap-3 mb-4">
            <div className={`w-10 h-10 rounded-full ${cfg.bg} flex items-center justify-center`}>
              <Star className={`w-5 h-5 ${cfg.color}`} />
            </div>
            <div>
              <p className="text-sm text-white/50">Current Tier</p>
              <p className={`font-bold text-lg ${cfg.color} capitalize`}>{tier}</p>
            </div>
          </div>

          {/* Animated loyalty ring */}
          <div className="flex flex-col items-center py-4">
            <div className="relative" style={{ width: 200, height: 200 }}>
              <svg width="200" height="200" viewBox="0 0 200 200" className="transform -rotate-90">
                {/* Background track */}
                <circle
                  cx="100" cy="100" r={R}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="12"
                  strokeLinecap="round"
                />
                {/* Teal glow fill for overall progress */}
                <circle
                  cx="100" cy="100" r={R}
                  fill="none"
                  stroke="rgba(0,191,165,0.15)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${(points / Math.max(points, threshold)) * circumference} ${circumference}`}
                />
                {/* Animated tier progress */}
                {data?.next_tier && (
                  <circle
                    cx="100" cy="100" r={R}
                    fill="none"
                    stroke={tierStrokeColor}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={`${dash} ${circumference}`}
                    style={{ filter: `drop-shadow(0 0 6px ${tierStrokeColor}80)` }}
                  />
                )}
              </svg>
              {/* Center label */}
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <p className="text-3xl font-bold text-white">{points.toLocaleString()}</p>
                <p className="text-xs text-white/40 mt-0.5">points</p>
                {data?.next_tier && (
                  <p className={`text-xs font-semibold mt-1 ${cfg.color}`}>
                    {Math.round(animProgress)}%
                  </p>
                )}
              </div>
            </div>

            {data?.next_tier && (
              <p className="text-xs text-white/40 mt-3 text-center">
                <span className={cfg.color}>{ptsToNext.toLocaleString()} pts</span> to unlock{" "}
                <span className="text-white capitalize">{data.next_tier}</span>
              </p>
            )}
          </div>
        </div>

        {/* How to earn */}
        <section>
          <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
            <Gift className="w-4 h-4 text-teal-400" />
            Earn Points
          </h2>
          <div className="space-y-2">
            {[
              { action: "Book a service", pts: "+100" },
              { action: "Complete a service visit", pts: "+150" },
              { action: "Refer a friend", pts: "+500" },
              { action: "Annual service package", pts: "+300" },
            ].map((item) => (
              <div key={item.action} className="orkion-card rounded-xl p-4 flex items-center justify-between">
                <span className="text-sm text-white/80">{item.action}</span>
                <span className="text-sm font-semibold text-teal-400">{item.pts} pts</span>
              </div>
            ))}
          </div>
        </section>

        {/* History */}
        <section>
          <h2 className="text-base font-semibold mb-3">Points History</h2>
          {!data?.ledger?.length ? (
            <div className="orkion-card rounded-xl p-6 text-center">
              <p className="text-white/40 text-sm">No points activity yet.</p>
              <p className="text-white/20 text-xs mt-1">Complete a service visit to earn your first points.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {data.ledger.map((entry) => (
                <div key={entry.id} className="orkion-card rounded-xl p-4 flex items-center justify-between">
                  <div>
                    <p className="text-sm text-white/80">{entry.description ?? entry.event_type}</p>
                    <p className="text-xs text-white/40 mt-0.5">
                      {new Date(entry.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                    </p>
                  </div>
                  <span className={`text-sm font-semibold ${entry.points >= 0 ? "text-green-400" : "text-red-400"}`}>
                    {entry.points >= 0 ? "+" : ""}{entry.points}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
