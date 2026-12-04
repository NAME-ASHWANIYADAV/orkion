"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { auth, setToken, setRefreshToken } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"owner" | "staff">("owner");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const fn = tab === "owner" ? auth.ownerLogin : auth.staffLogin;
      const result = await fn({ email, password });
      if (tab === "owner") {
        setToken(result.access_token);
        setRefreshToken(result.refresh_token);
      } else {
        localStorage.setItem("orkion_staff_token", result.access_token);
        localStorage.setItem("orkion_staff_refresh_token", result.refresh_token);
      }
      router.push(tab === "owner" ? "/dashboard" : "/staff/dashboard");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center orkion-nav-bg">
      <div className="w-full max-w-md px-4">
        {/* Logo */}
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-white tracking-tight">
            ORK<span style={{ color: "#00bfa5" }}>ION</span>
          </h1>
          <p className="text-blue-200 mt-2 text-sm">Automotive Ownership Platform</p>
        </div>

        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          {/* Tab switcher */}
          <div className="flex border-b border-gray-100">
            <button
              onClick={() => setTab("owner")}
              className={`flex-1 py-4 text-sm font-medium transition-colors ${
                tab === "owner"
                  ? "text-[#0d1757] border-b-2 border-[#00bfa5] bg-blue-50"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              Car Owner
            </button>
            <button
              onClick={() => setTab("staff")}
              className={`flex-1 py-4 text-sm font-medium transition-colors ${
                tab === "staff"
                  ? "text-[#0d1757] border-b-2 border-[#00bfa5] bg-blue-50"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              Dealer Staff
            </button>
          </div>

          <form onSubmit={handleLogin} className="p-8 space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={tab === "owner" ? "arjun.sharma@demo.in" : "rahul.sharma@prestige.in"}
                required
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#00bfa5] focus:border-transparent transition"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#00bfa5] focus:border-transparent transition"
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl font-semibold text-white transition-all"
              style={{
                background: loading ? "#94a3b8" : "linear-gradient(135deg, #0d1757 0%, #1a237e 100%)",
              }}
            >
              {loading ? "Signing in…" : "Sign In"}
            </button>

            {tab === "owner" && (
              <p className="text-center text-sm text-gray-500">
                No account?{" "}
                <a href="/register" className="text-[#00bfa5] font-medium hover:underline">
                  Create one
                </a>
              </p>
            )}

            {/* Demo credentials hint */}
            <div className="bg-gray-50 rounded-xl p-3 text-xs text-gray-500">
              <p className="font-medium mb-1">Demo credentials</p>
              {tab === "owner" ? (
                <>
                  <p>Owner A: arjun.sharma@demo.in / Demo@1234</p>
                  <p>Owner B: priya.mehta@demo.in / Demo@1234</p>
                </>
              ) : (
                <p>Admin: rahul.sharma@prestige.in / Orkion@123</p>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
