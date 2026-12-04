"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Shield, CheckCircle, XCircle, Info } from "lucide-react";
import Link from "next/link";

const WARRANTY_ITEMS = [
  { covered: true, item: "Engine & Transmission" },
  { covered: true, item: "Electrical System" },
  { covered: true, item: "Air Conditioning" },
  { covered: true, item: "Suspension & Steering" },
  { covered: false, item: "Tyres & Tubes" },
  { covered: false, item: "Battery (after 1 year)" },
  { covered: false, item: "Consumables (oil, fluids)" },
  { covered: false, item: "Accident damage" },
];

export default function WarrantyPage() {
  const router = useRouter();
  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) router.push("/login");
  }, [router]);

  const warrantyEnd = new Date("2027-03-15");
  const daysLeft = Math.ceil((warrantyEnd.getTime() - Date.now()) / 86400000);

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <span className="font-semibold">Warranty</span>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        {/* Status card */}
        <div className="orkion-card rounded-2xl p-6 border-green-500/30 border">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-green-500/20 flex items-center justify-center">
              <Shield className="w-5 h-5 text-green-400" />
            </div>
            <div>
              <p className="text-sm text-white/50">Warranty Status</p>
              <p className="font-bold text-green-400">Active</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-white/5 rounded-xl p-4">
              <p className="text-xs text-white/40">Expires</p>
              <p className="font-semibold text-sm mt-1">
                {warrantyEnd.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
              </p>
            </div>
            <div className="bg-white/5 rounded-xl p-4">
              <p className="text-xs text-white/40">Days Remaining</p>
              <p className="font-semibold text-sm mt-1 text-green-400">{daysLeft} days</p>
            </div>
          </div>

          <div className="mt-4">
            <div className="h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-green-500 to-teal-400"
                style={{ width: `${Math.min(100, (daysLeft / 1095) * 100)}%` }}
              />
            </div>
            <p className="text-xs text-white/30 mt-1 text-center">
              3-year standard warranty
            </p>
          </div>
        </div>

        {/* Coverage */}
        <section>
          <h2 className="text-base font-semibold mb-3">What's Covered</h2>
          <div className="space-y-2">
            {WARRANTY_ITEMS.map((item) => (
              <div key={item.item} className="orkion-card rounded-xl p-4 flex items-center gap-3">
                {item.covered
                  ? <CheckCircle className="w-5 h-5 text-green-400 shrink-0" />
                  : <XCircle className="w-5 h-5 text-white/20 shrink-0" />}
                <span className={`text-sm ${item.covered ? "text-white" : "text-white/40"}`}>
                  {item.item}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Extended warranty CTA */}
        <div className="orkion-card rounded-xl p-5 border-teal-400/20 border bg-teal-500/5">
          <div className="flex gap-3 items-start">
            <Info className="w-5 h-5 text-teal-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-teal-300">Extend your warranty?</p>
              <p className="text-xs text-white/50 mt-1">
                Get an additional 2 years of coverage. Available until 3 months before expiry.
              </p>
              <button className="mt-3 text-sm bg-teal-500/20 text-teal-400 hover:bg-teal-500/30 px-4 py-2 rounded-lg transition-colors">
                Learn more
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
