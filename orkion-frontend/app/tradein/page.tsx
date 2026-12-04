"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, TrendingUp, ChevronRight } from "lucide-react";
import Link from "next/link";

export default function TradeinPage() {
  const router = useRouter();
  const [step, setStep] = useState<"intro" | "estimate" | "contact">("intro");
  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) router.push("/login");
  }, [router]);

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white"><ArrowLeft className="w-5 h-5" /></Link>
        <span className="font-semibold">Trade-In</span>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-8">
        {step === "intro" && (
          <div className="space-y-6">
            <div className="orkion-card rounded-2xl p-6 text-center">
              <div className="w-16 h-16 rounded-full bg-orange-500/20 flex items-center justify-center mx-auto mb-4">
                <TrendingUp className="w-8 h-8 text-orange-400" />
              </div>
              <h1 className="text-xl font-bold">Get Your Car Valued</h1>
              <p className="text-white/50 text-sm mt-2">
                Find out what your current vehicle is worth and explore upgrade options.
              </p>
              <div className="mt-6 p-4 bg-white/5 rounded-xl">
                <p className="text-xs text-white/40">Estimated Value Range</p>
                <p className="text-3xl font-bold text-orange-400 mt-1">₹8.2L – ₹9.4L</p>
                <p className="text-xs text-white/30 mt-1">Based on age, mileage & market data</p>
              </div>
            </div>
            <button onClick={() => setStep("estimate")} className="w-full bg-orange-500 hover:bg-orange-400 text-white py-3 rounded-xl font-medium transition-colors flex items-center justify-center gap-2">
              Get Detailed Estimate <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
        {step === "estimate" && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold">Detailed Valuation</h2>
            {[
              { label: "Market value (fair condition)", value: "₹8,20,000" },
              { label: "Market value (good condition)", value: "₹8,80,000" },
              { label: "Dealer exchange bonus", value: "+₹60,000" },
              { label: "Total exchange value", value: "₹9,40,000" },
            ].map((row) => (
              <div key={row.label} className="orkion-card rounded-xl p-4 flex justify-between">
                <span className="text-sm text-white/60">{row.label}</span>
                <span className="font-semibold text-sm text-orange-400">{row.value}</span>
              </div>
            ))}
            <button onClick={() => setStep("contact")} className="w-full bg-orange-500 hover:bg-orange-400 text-white py-3 rounded-xl font-medium mt-4 transition-colors">
              Connect with Sales Team
            </button>
          </div>
        )}
        {step === "contact" && (
          <div className="text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center mx-auto">
              <TrendingUp className="w-8 h-8 text-green-400" />
            </div>
            <h2 className="text-xl font-bold">Request Received!</h2>
            <p className="text-white/50 text-sm">Our sales team will contact you within 24 hours to discuss your trade-in options.</p>
            <Link href="/dashboard" className="inline-block bg-teal-500 hover:bg-teal-400 text-white px-6 py-3 rounded-xl text-sm font-medium transition-colors">
              Back to Dashboard
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}
