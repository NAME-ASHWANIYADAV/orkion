"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { VehicleDetail } from "@/lib/api";
import { ArrowLeft, Gauge, Calendar, Shield, Wrench } from "lucide-react";
import Link from "next/link";

export default function MyCarDetailPage() {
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

  const fmtDate = (d: string | null) =>
    d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">My Car</span>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        {/* 3D View CTA */}
        <Link
          href={`/my-car/${id}/3d`}
          className="orkion-card rounded-xl p-4 flex items-center gap-3 hover:border-teal-400/40 transition-colors group"
        >
          <div className="w-10 h-10 rounded-lg bg-teal-500/10 flex items-center justify-center shrink-0">
            <span className="text-teal-400 text-lg">⬡</span>
          </div>
          <div>
            <p className="text-sm font-medium group-hover:text-teal-400 transition-colors">3D Vehicle View</p>
            <p className="text-xs text-white/40">Interactive model · tap hotspots for service details</p>
          </div>
          <span className="ml-auto text-white/30 text-xs">→</span>
        </Link>

        {/* Timeline CTA */}
        <Link
          href={`/my-car/${id}/timeline`}
          className="orkion-card rounded-xl p-4 flex items-center gap-3 hover:border-teal-400/40 transition-colors group"
        >
          <div className="w-10 h-10 rounded-lg bg-purple-500/10 flex items-center justify-center shrink-0">
            <span className="text-purple-400 text-lg">◎</span>
          </div>
          <div>
            <p className="text-sm font-medium group-hover:text-purple-400 transition-colors">Ownership Timeline</p>
            <p className="text-xs text-white/40">12-month journey · deliveries, services, milestones</p>
          </div>
          <span className="ml-auto text-white/30 text-xs">→</span>
        </Link>

        {/* Hero card */}
        <div className="orkion-card rounded-2xl p-6">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-xl font-bold">
                {vehicle.vehicle_model?.make} {vehicle.vehicle_model?.model}
              </h1>
              <p className="text-white/50 text-sm">{vehicle.vehicle_model?.year} • {vehicle.color}</p>
            </div>
            <span className="text-xs bg-teal-500/20 text-teal-300 px-3 py-1 rounded-full font-medium">
              {vehicle.fuel_type}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="bg-white/5 rounded-lg p-3">
              <p className="text-white/40 text-xs">Registration</p>
              <p className="font-medium mt-1">{vehicle.reg_number || "Not registered"}</p>
            </div>
            <div className="bg-white/5 rounded-lg p-3">
              <p className="text-white/40 text-xs">VIN</p>
              <p className="font-medium mt-1 font-mono text-xs">{vehicle.vin || "—"}</p>
            </div>
          </div>
        </div>

        {/* Key dates */}
        <div className="grid grid-cols-2 gap-4">
          <div className="orkion-card rounded-xl p-4 flex gap-3 items-start">
            <Calendar className="w-5 h-5 text-blue-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs text-white/40">Delivered</p>
              <p className="font-medium text-sm mt-0.5">{fmtDate(vehicle.delivery_date)}</p>
            </div>
          </div>
          <div className="orkion-card rounded-xl p-4 flex gap-3 items-start">
            <Shield className="w-5 h-5 text-green-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs text-white/40">Warranty Until</p>
              <p className="font-medium text-sm mt-0.5">{fmtDate(vehicle.warranty_expiry_date)}</p>
            </div>
          </div>
        </div>

        {/* Service history */}
        <section>
          <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-teal-400" />
            Service History
          </h2>
          {!vehicle.repair_orders?.length ? (
            <div className="orkion-card rounded-xl p-5 text-center text-white/40 text-sm">
              No service records yet.
            </div>
          ) : (
            <div className="space-y-3">
              {vehicle.repair_orders.slice(0, 10).map((ro) => (
                <div key={ro.id} className="orkion-card rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-sm">{ro.ro_number}</p>
                      <p className="text-xs text-white/40 mt-0.5">{ro.service_type} • {fmtDate(ro.open_date)}</p>
                    </div>
                    <div className="text-right">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${ro.status === "closed" ? "bg-green-500/20 text-green-300" : "bg-yellow-500/20 text-yellow-300"}`}>
                        {ro.status}
                      </span>
                      {ro.total_amount && (
                        <p className="text-xs text-white/50 mt-1">₹{Number(ro.total_amount).toLocaleString("en-IN")}</p>
                      )}
                    </div>
                  </div>
                  {ro.notes && (
                    <p className="text-xs text-white/40 mt-2 line-clamp-2">{ro.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
