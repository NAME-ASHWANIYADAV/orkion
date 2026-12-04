"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Package, Tag } from "lucide-react";
import Link from "next/link";

const MOCK_OFFERS = [
  { id: "1", title: "Free Tyre Rotation", description: "Get a free tyre rotation with your next service booking.", expires: "2027-01-31", type: "service" },
  { id: "2", title: "20% Off Accessories", description: "Floor mats, seat covers, and more — 20% off this month.", expires: "2026-12-31", type: "accessory" },
  { id: "3", title: "Winter Care Package", description: "Wipers, washer fluid, and anti-rust undercoat at a bundle price.", expires: "2027-02-28", type: "package" },
];

export default function OffersPage() {
  const router = useRouter();
  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) router.push("/login");
  }, [router]);

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5">
        <Link href="/dashboard" className="text-white/60 hover:text-white"><ArrowLeft className="w-5 h-5" /></Link>
        <span className="font-semibold">Offers & Deals</span>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-8 space-y-4">
        {MOCK_OFFERS.map((o) => (
          <div key={o.id} className="orkion-card rounded-xl p-5">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-lg bg-pink-500/10 flex items-center justify-center shrink-0">
                <Tag className="w-5 h-5 text-pink-400" />
              </div>
              <div>
                <p className="font-semibold">{o.title}</p>
                <p className="text-sm text-white/50 mt-1">{o.description}</p>
                <p className="text-xs text-white/30 mt-2">Expires {o.expires}</p>
              </div>
            </div>
            <button className="mt-4 w-full bg-pink-500/20 text-pink-400 hover:bg-pink-500/30 py-2 rounded-lg text-sm transition-colors">
              Claim Offer
            </button>
          </div>
        ))}
      </main>
    </div>
  );
}
