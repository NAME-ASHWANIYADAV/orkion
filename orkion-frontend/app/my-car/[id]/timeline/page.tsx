"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { VehicleDetail } from "@/lib/api";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

interface Milestone {
  date: Date;
  label: string;
  type: "delivery" | "service" | "warranty_expiry" | "upcoming" | "today";
  detail?: string;
}

function buildMilestones(vehicle: VehicleDetail): Milestone[] {
  const milestones: Milestone[] = [];

  if (vehicle.delivery_date) {
    milestones.push({
      date: new Date(vehicle.delivery_date),
      label: "Vehicle Delivered",
      type: "delivery",
      detail: `${vehicle.vehicle_model?.make} ${vehicle.vehicle_model?.model}`,
    });
  }

  // Service history from repair orders
  vehicle.repair_orders?.forEach((ro, i) => {
    if (ro.close_date) {
      milestones.push({
        date: new Date(ro.close_date),
        label: `Service: ${ro.service_type?.replace(/_/g, " ") || "Routine"}`,
        type: "service",
        detail: ro.notes || undefined,
      });
    }
  });

  // Today
  milestones.push({
    date: new Date(),
    label: "Today",
    type: "today",
  });

  if (vehicle.warranty_expiry_date) {
    milestones.push({
      date: new Date(vehicle.warranty_expiry_date),
      label: "Warranty Expires",
      type: "warranty_expiry",
    });
  }

  // Sort by date
  milestones.sort((a, b) => a.date.getTime() - b.date.getTime());
  return milestones;
}

const TYPE_COLORS: Record<string, { dot: string; line: string; text: string }> = {
  delivery: { dot: "bg-teal-400", line: "border-teal-400/40", text: "text-teal-400" },
  service: { dot: "bg-blue-400", line: "border-blue-400/30", text: "text-blue-300" },
  warranty_expiry: { dot: "bg-orange-400", line: "border-orange-400/30", text: "text-orange-400" },
  upcoming: { dot: "bg-purple-400", line: "border-purple-400/30", text: "text-purple-400" },
  today: { dot: "bg-white", line: "border-white/20", text: "text-white" },
};

function fmtDate(d: Date) {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function monthsAgo(d: Date) {
  const diff = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 30);
  if (diff < 0) return `in ${Math.abs(Math.round(diff))} months`;
  if (diff < 1) return "this month";
  return `${Math.round(diff)}m ago`;
}

export default function TimelinePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) { router.push("/login"); return; }
    api.vehicles.get(id)
      .then(setVehicle)
      .catch(() => router.push("/dashboard"))
      .finally(() => setLoading(false));
  }, [id, router]);

  if (loading) return (
    <div className="min-h-screen bg-midnight flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  if (!vehicle) return null;

  const milestones = buildMilestones(vehicle);
  const todayIdx = milestones.findIndex((m) => m.type === "today");

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href={`/my-car/${id}`} className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <p className="font-semibold">Ownership Timeline</p>
          <p className="text-xs text-white/40">
            {vehicle.vehicle_model?.make} {vehicle.vehicle_model?.model} {vehicle.vehicle_model?.year}
          </p>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 py-10">
        <div className="relative">
          {/* Vertical spine */}
          <div className="absolute left-5 top-0 bottom-0 w-px bg-gradient-to-b from-teal-400/40 via-white/10 to-orange-400/20" />

          <div className="space-y-0">
            {milestones.map((m, i) => {
              const c = TYPE_COLORS[m.type] ?? TYPE_COLORS.upcoming;
              const isPast = m.date.getTime() < Date.now();
              return (
                <div
                  key={i}
                  className={`relative pl-14 pb-8 transition-opacity ${
                    m.type === "today" ? "" : isPast ? "opacity-80" : "opacity-50"
                  }`}
                  style={{
                    animationDelay: `${i * 80}ms`,
                  }}
                >
                  {/* Dot */}
                  <div
                    className={`absolute left-3.5 w-3 h-3 rounded-full ${c.dot} border-2 border-midnight`}
                    style={{ top: "4px" }}
                  />

                  {/* Content */}
                  <div className={`${m.type === "today" ? "orkion-card rounded-xl p-4 border border-white/20" : ""}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <p className={`text-sm font-semibold ${c.text}`}>{m.label}</p>
                      <span className="text-xs text-white/30 shrink-0">{monthsAgo(m.date)}</span>
                    </div>
                    <p className="text-xs text-white/40 mt-0.5">{fmtDate(m.date)}</p>
                    {m.detail && <p className="text-xs text-white/50 mt-1 italic">{m.detail}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
