"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Wrench, Calendar, Clock, CheckCircle, Loader2 } from "lucide-react";
import Link from "next/link";
import { service as serviceApi, vehicles } from "@/lib/api";

const SERVICE_TYPES = [
  { id: "routine", label: "Regular Service", description: "Oil change, filter, 25-point check", duration: "3–4 hrs" },
  { id: "repair", label: "Repair / Diagnosis", description: "Specific issue diagnosis & fix", duration: "Varies" },
  { id: "inspection", label: "Full Inspection", description: "Full inspection, all fluids, tyres", duration: "5–6 hrs" },
];

type Step = "type" | "date" | "confirm" | "done";

// Generate next 7 available dates starting tomorrow
function getAvailableDates(): { value: string; label: string }[] {
  const result = [];
  const d = new Date();
  d.setDate(d.getDate() + 1);
  for (let i = 0; i < 7; i++) {
    const copy = new Date(d);
    copy.setDate(d.getDate() + i);
    if (copy.getDay() === 0) continue; // skip Sundays
    result.push({
      value: copy.toISOString().split("T")[0],
      label: copy.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" }),
    });
  }
  return result;
}

export default function ServicePage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("type");
  const [serviceType, setServiceType] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ id: string; appointment_date: string; slot_time: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dates = getAvailableDates();

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) {
      router.push("/login");
      return;
    }
    vehicles.list().then((list) => setVehicleId(list[0]?.id ?? null));
  }, [router]);

  const selectedServiceObj = SERVICE_TYPES.find((s) => s.id === serviceType);
  const selectedDateObj = dates.find((d) => d.value === selectedDate);

  async function handleConfirm() {
    if (!vehicleId || !selectedDate || !serviceType) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await serviceApi.book({
        vehicle_id: vehicleId,
        service_type: serviceType,
        preferred_date: selectedDate,
      });
      setBooking(result);
      setStep("done");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Booking failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (step === "done") {
    return (
      <div className="min-h-screen bg-midnight text-white flex flex-col items-center justify-center px-6">
        <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center mb-6">
          <CheckCircle className="w-8 h-8 text-green-400" />
        </div>
        <h1 className="text-2xl font-bold text-center mb-2">Service Booked!</h1>
        <p className="text-white/50 text-center text-sm mb-2">
          {selectedServiceObj?.label} on {selectedDateObj?.label}
          {booking?.slot_time ? ` at ${booking.slot_time.slice(0, 5)}` : ""}
        </p>
        <p className="text-white/30 text-sm text-center mb-8">
          Booking ID: {booking?.id.slice(0, 8).toUpperCase()}
        </p>
        <Link href="/dashboard" className="bg-teal-500 hover:bg-teal-400 text-white px-6 py-3 rounded-xl text-sm font-medium transition-colors">
          Back to Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <button
          onClick={() => step === "type" ? router.push("/dashboard") : setStep(step === "confirm" ? "date" : "type")}
          className="text-white/60 hover:text-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <span className="font-semibold">Book a Service</span>
      </header>

      {/* Progress bar */}
      <div className="max-w-2xl mx-auto px-4 pt-6">
        <div className="flex gap-2 mb-8">
          {["type", "date", "confirm"].map((s, i) => (
            <div key={s} className={`flex-1 h-1 rounded-full transition-colors ${
              ["type", "date", "confirm"].indexOf(step) >= i ? "bg-teal-500" : "bg-white/10"
            }`} />
          ))}
        </div>
      </div>

      <main className="max-w-2xl mx-auto px-4 pb-8 space-y-6">
        {step === "type" && (
          <>
            <div>
              <h2 className="text-xl font-semibold">What type of service?</h2>
              <p className="text-white/40 text-sm mt-1">Select the service you need.</p>
            </div>
            <div className="space-y-3">
              {SERVICE_TYPES.map((s) => (
                <button
                  key={s.id}
                  onClick={() => { setServiceType(s.id); setStep("date"); }}
                  className="w-full orkion-card rounded-xl p-5 text-left hover:border-teal-400/40 transition-colors"
                >
                  <div className="flex items-start gap-4">
                    <Wrench className="w-5 h-5 text-teal-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">{s.label}</p>
                      <p className="text-sm text-white/50 mt-0.5">{s.description}</p>
                      <p className="text-xs text-white/30 mt-1">Estimated time: {s.duration}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        {step === "date" && (
          <>
            <div>
              <h2 className="text-xl font-semibold">Choose a date</h2>
              <p className="text-white/40 text-sm mt-1">We'll confirm the best available slot for you.</p>
            </div>
            <div className="space-y-2">
              {dates.map((d) => (
                <button
                  key={d.value}
                  onClick={() => setSelectedDate(d.value)}
                  className={`w-full orkion-card rounded-xl p-4 text-left transition-colors ${
                    selectedDate === d.value ? "border-teal-400 bg-teal-500/5" : "hover:border-teal-400/30"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Calendar className="w-4 h-4 text-teal-400 shrink-0" />
                    <span className="text-sm">{d.label}</span>
                  </div>
                </button>
              ))}
            </div>
            <button
              disabled={!selectedDate}
              onClick={() => setStep("confirm")}
              className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-40 disabled:cursor-not-allowed text-white py-3 rounded-xl font-medium transition-colors"
            >
              Continue
            </button>
          </>
        )}

        {step === "confirm" && (
          <>
            <div>
              <h2 className="text-xl font-semibold">Confirm Booking</h2>
              <p className="text-white/40 text-sm mt-1">Review the details before confirming.</p>
            </div>
            <div className="orkion-card rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-3">
                <Wrench className="w-5 h-5 text-teal-400" />
                <div>
                  <p className="text-xs text-white/40">Service Type</p>
                  <p className="font-medium text-sm mt-0.5">{selectedServiceObj?.label}</p>
                </div>
              </div>
              <div className="border-t border-white/5" />
              <div className="flex items-center gap-3">
                <Calendar className="w-5 h-5 text-blue-400" />
                <div>
                  <p className="text-xs text-white/40">Preferred Date</p>
                  <p className="font-medium text-sm mt-0.5">{selectedDateObj?.label}</p>
                </div>
              </div>
              <div className="border-t border-white/5" />
              <div className="flex items-center gap-3">
                <Clock className="w-5 h-5 text-purple-400" />
                <div>
                  <p className="text-xs text-white/40">Estimated Duration</p>
                  <p className="font-medium text-sm mt-0.5">{selectedServiceObj?.duration}</p>
                </div>
              </div>
            </div>
            {error && <p className="text-red-400 text-sm text-center">{error}</p>}
            <button
              onClick={handleConfirm}
              disabled={submitting}
              className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-white py-3 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Confirm Booking
            </button>
          </>
        )}
      </main>
    </div>
  );
}
