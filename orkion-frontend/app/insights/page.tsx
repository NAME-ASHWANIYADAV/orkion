"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Gauge, AlertTriangle, CheckCircle, TrendingDown, Cloud } from "lucide-react";
import Link from "next/link";

interface WearItem {
  remaining_pct: number;
  status: "excellent" | "good" | "warning" | "critical";
}

interface WearForecast {
  odometer_km: number;
  wear: {
    tyres: WearItem & { life_km: number };
    brake_pads: WearItem & { life_km: number };
    battery: WearItem & { life_km: number };
    timing_belt: WearItem & { remaining_pct: number; due_km: number };
  };
}

interface WeatherRec {
  type: string;
  title: string;
  detail: string;
}

const STATUS_COLOR: Record<string, string> = {
  excellent: "text-green-400",
  good: "text-teal-400",
  warning: "text-yellow-400",
  critical: "text-red-400",
};

const STATUS_BG: Record<string, string> = {
  excellent: "bg-green-500",
  good: "bg-teal-500",
  warning: "bg-yellow-500",
  critical: "bg-red-500",
};

function WearBar({ pct, status }: { pct: number; status: string }) {
  return (
    <div className="h-2 bg-white/10 rounded-full overflow-hidden mt-2">
      <div
        className={`h-full rounded-full transition-all ${STATUS_BG[status] || "bg-teal-500"}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export default function InsightsPage() {
  const router = useRouter();
  const [forecast, setForecast] = useState<WearForecast | null>(null);
  const [weather, setWeather] = useState<WeatherRec[]>([]);
  const [loading, setLoading] = useState(true);
  const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  useEffect(() => {
    const token = localStorage.getItem("orkion_token");
    if (!token) { router.push("/login"); return; }

    Promise.all([
      fetch(`${API}/api/v1/insights/wear-forecast`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() : null),
      fetch(`${API}/api/v1/insights/weather-tips`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() : null),
    ])
      .then(([w, wt]) => { setForecast(w); setWeather(wt?.recommendations || []); })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [router, API]);

  if (loading) return (
    <div className="min-h-screen bg-midnight flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  const wearItems = forecast?.wear ? [
    { label: "Tyres", key: "tyres", icon: Gauge },
    { label: "Brake Pads", key: "brake_pads", icon: TrendingDown },
    { label: "Battery", key: "battery", icon: AlertTriangle },
    { label: "Timing Belt", key: "timing_belt", icon: CheckCircle },
  ] : [];

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">Driving Insights</span>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        {/* Odometer */}
        {forecast?.odometer_km && (
          <div className="orkion-card rounded-xl p-5 text-center">
            <p className="text-xs text-white/40 mb-1">Estimated Odometer</p>
            <p className="text-4xl font-bold text-teal-400">
              {forecast.odometer_km.toLocaleString("en-IN")}
              <span className="text-lg font-normal text-white/40 ml-1">km</span>
            </p>
          </div>
        )}

        {/* Wear forecast */}
        {forecast?.wear ? (
          <section>
            <h2 className="text-base font-semibold mb-4 flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-teal-400" />
              Wear Forecast
            </h2>
            <div className="grid grid-cols-2 gap-4">
              {wearItems.map(({ label, key }) => {
                const item = (forecast.wear as Record<string, WearItem & Record<string, unknown>>)[key];
                return (
                  <div key={key} className="orkion-card rounded-xl p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">{label}</p>
                      <span className={`text-xs font-semibold capitalize ${STATUS_COLOR[item.status]}`}>
                        {item.status}
                      </span>
                    </div>
                    <p className={`text-2xl font-bold mt-2 ${STATUS_COLOR[item.status]}`}>
                      {item.remaining_pct}%
                    </p>
                    <WearBar pct={item.remaining_pct} status={item.status} />
                    <p className="text-xs text-white/30 mt-1">remaining</p>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="orkion-card rounded-xl p-6 text-center text-white/40 text-sm">
            Wear data not available yet. The system needs to compute your Owner Twin first.
          </div>
        )}

        {/* Weather recommendations */}
        {weather.length > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-4 flex items-center gap-2">
              <Cloud className="w-4 h-4 text-blue-400" />
              Seasonal Tips
            </h2>
            <div className="space-y-3">
              {weather.map((rec, i) => (
                <div key={i} className="orkion-card rounded-xl p-4">
                  <p className="font-medium text-sm">{rec.title}</p>
                  <p className="text-xs text-white/50 mt-1">{rec.detail}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
