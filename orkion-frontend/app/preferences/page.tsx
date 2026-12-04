"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Shield, Bell, Car, ChevronRight, Loader2, Check } from "lucide-react";
import Link from "next/link";
import { request } from "@/lib/api";

interface Preferences {
  marketing_consent: boolean;
  service_consent: boolean;
  driving_insights_consent: boolean;
  preferred_channel: string;
  preferred_language: string;
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors focus:outline-none ${
        checked ? "bg-teal-500" : "bg-white/15"
      }`}
    >
      <span
        className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export default function PreferencesPage() {
  const router = useRouter();
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) {
      router.push("/login");
      return;
    }
    request<Preferences>("/api/v1/preferences/")
      .then(setPrefs)
      .catch(() => setPrefs({
        marketing_consent: false,
        service_consent: true,
        driving_insights_consent: false,
        preferred_channel: "email",
        preferred_language: "en",
      }))
      .finally(() => setLoading(false));
  }, [router]);

  async function handleSave() {
    if (!prefs) return;
    setSaving(true);
    setSaved(false);
    try {
      const updated = await request<Preferences>("/api/v1/preferences/", {
        method: "PUT",
        body: JSON.stringify(prefs),
      });
      setPrefs(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-midnight flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
      </div>
    );
  }

  if (!prefs) return null;

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center justify-between border-b border-white/5">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-white/60 hover:text-white">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <span className="font-semibold">Privacy & Preferences</span>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">

        {/* Privacy Consents */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Shield className="w-4 h-4 text-teal-400" />
            <h2 className="text-sm font-semibold">Data & Privacy Consents</h2>
          </div>

          <div className="orkion-card rounded-xl divide-y divide-white/5">
            <div className="p-4 flex items-center justify-between">
              <div className="flex-1 mr-4">
                <p className="text-sm font-medium">Marketing Communications</p>
                <p className="text-xs text-white/40 mt-0.5">Personalised offers, promotions, and new car announcements</p>
              </div>
              <Toggle
                checked={prefs.marketing_consent}
                onChange={(v) => setPrefs({ ...prefs, marketing_consent: v })}
              />
            </div>

            <div className="p-4 flex items-center justify-between">
              <div className="flex-1 mr-4">
                <p className="text-sm font-medium">Service Reminders</p>
                <p className="text-xs text-white/40 mt-0.5">Service due alerts, warranty expiry, document reminders</p>
              </div>
              <Toggle
                checked={prefs.service_consent}
                onChange={(v) => setPrefs({ ...prefs, service_consent: v })}
              />
            </div>

            <div className="p-4 flex items-center justify-between">
              <div className="flex-1 mr-4">
                <p className="text-sm font-medium">Driving Insights</p>
                <p className="text-xs text-white/40 mt-0.5">Use your driving patterns to personalise recommendations</p>
              </div>
              <Toggle
                checked={prefs.driving_insights_consent}
                onChange={(v) => setPrefs({ ...prefs, driving_insights_consent: v })}
              />
            </div>
          </div>
        </section>

        {/* Communication Preferences */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Bell className="w-4 h-4 text-teal-400" />
            <h2 className="text-sm font-semibold">Communication Preferences</h2>
          </div>

          <div className="orkion-card rounded-xl p-4 space-y-4">
            <div>
              <label className="text-xs text-white/40 mb-2 block">Preferred Channel</label>
              <div className="flex gap-2">
                {["email", "whatsapp", "sms", "app"].map((ch) => (
                  <button
                    key={ch}
                    onClick={() => setPrefs({ ...prefs, preferred_channel: ch })}
                    className={`flex-1 py-2 rounded-lg text-xs font-medium capitalize transition-colors border ${
                      prefs.preferred_channel === ch
                        ? "bg-teal-500/20 border-teal-400 text-teal-300"
                        : "bg-white/5 border-white/10 text-white/50 hover:border-white/20"
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs text-white/40 mb-2 block">Preferred Language</label>
              <select
                value={prefs.preferred_language}
                onChange={(e) => setPrefs({ ...prefs, preferred_language: e.target.value })}
                className="bg-white/5 border border-white/10 text-white rounded-lg px-3 py-2 text-sm w-full"
              >
                <option value="en" className="bg-midnight">English</option>
                <option value="hi" className="bg-midnight">Hindi</option>
                <option value="ta" className="bg-midnight">Tamil</option>
                <option value="te" className="bg-midnight">Telugu</option>
                <option value="kn" className="bg-midnight">Kannada</option>
                <option value="mr" className="bg-midnight">Marathi</option>
              </select>
            </div>
          </div>
        </section>

        {/* Save button */}
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-white py-3 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : saved ? (
            <Check className="w-4 h-4" />
          ) : null}
          {saved ? "Saved!" : "Save Preferences"}
        </button>

        <p className="text-xs text-white/20 text-center">
          Your data is processed under GDPR and India's DPDP Act. You may withdraw consent at any time.
        </p>
      </main>
    </div>
  );
}
