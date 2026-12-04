"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export default function MyCarPage() {
  const router = useRouter();
  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) { router.push("/login"); return; }
    api.vehicles.list().then((vs) => {
      if (vs.length > 0) router.push(`/my-car/${vs[0].id}`);
      else router.push("/dashboard");
    }).catch(() => router.push("/dashboard"));
  }, [router]);
  return (
    <div className="min-h-screen bg-midnight flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
