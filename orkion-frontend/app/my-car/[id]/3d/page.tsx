"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

// Lightweight Three.js 3D vehicle using CSS3D transforms (no npm dependency)
// Renders a stylized car silhouette using pure CSS 3D perspective

const HOTSPOTS = [
  { id: "engine", label: "Engine", x: 70, y: 40, detail: "Next service: check engine oil & filters" },
  { id: "tyres", label: "Tyres", x: 25, y: 72, detail: "Tyre rotation recommended at 50,000 km" },
  { id: "battery", label: "Battery", x: 68, y: 55, detail: "Battery health: Good — 3 years old" },
  { id: "brakes", label: "Brakes", x: 18, y: 60, detail: "Brake pads: 70% remaining" },
];

export default function Car3DPage() {
  const { id } = useParams<{ id: string }>();
  const [rotY, setRotY] = useState(0);
  const [rotX, setRotX] = useState(-8);
  const [isDragging, setIsDragging] = useState(false);
  const [activeHotspot, setActiveHotspot] = useState<string | null>(null);
  const lastPos = useRef({ x: 0, y: 0 });
  const animRef = useRef<number | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);

  // Auto-rotate when not interacting
  useEffect(() => {
    if (!autoRotate || isDragging) return;
    const tick = () => {
      setRotY((r) => (r + 0.3) % 360);
      animRef.current = requestAnimationFrame(tick);
    };
    animRef.current = requestAnimationFrame(tick);
    return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
  }, [autoRotate, isDragging]);

  const onMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setAutoRotate(false);
    lastPos.current = { x: e.clientX, y: e.clientY };
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - lastPos.current.x;
    const dy = e.clientY - lastPos.current.y;
    setRotY((r) => r + dx * 0.5);
    setRotX((r) => Math.max(-25, Math.min(10, r + dy * 0.3)));
    lastPos.current = { x: e.clientX, y: e.clientY };
  };

  const onMouseUp = () => setIsDragging(false);

  const activeHotspotData = HOTSPOTS.find((h) => h.id === activeHotspot);

  return (
    <div className="min-h-screen bg-midnight text-white overflow-hidden">
      <header className="orkion-nav-bg px-6 py-4 flex items-center gap-4 border-b border-white/5 relative z-10">
        <Link href={`/my-car/${id}`} className="text-white/60 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <p className="font-semibold">3D Vehicle View</p>
          <p className="text-xs text-white/40">Drag to rotate · tap hotspots for details</p>
        </div>
        <button
          onClick={() => setAutoRotate((a) => !a)}
          className={`ml-auto text-xs px-3 py-1.5 rounded-full border transition-colors ${
            autoRotate ? "border-teal-400 text-teal-400" : "border-white/20 text-white/40"
          }`}
        >
          {autoRotate ? "Auto ◉" : "Manual ○"}
        </button>
      </header>

      {/* 3D Scene */}
      <div
        className="relative flex items-center justify-center select-none"
        style={{ height: "calc(100vh - 120px)", perspective: "900px", cursor: isDragging ? "grabbing" : "grab" }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
      >
        {/* Floor grid */}
        <div
          className="absolute bottom-20 w-96 h-32 opacity-20"
          style={{
            background: "repeating-linear-gradient(90deg, #00bfa5 0, #00bfa5 1px, transparent 1px, transparent 40px), repeating-linear-gradient(0deg, #00bfa5 0, #00bfa5 1px, transparent 1px, transparent 40px)",
            transform: `rotateX(80deg) translateZ(-40px) rotateY(${rotY}deg)`,
            transformOrigin: "center center",
          }}
        />

        {/* Car body wrapper */}
        <div
          style={{
            transformStyle: "preserve-3d",
            transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`,
            transition: isDragging ? "none" : "transform 0.05s linear",
            position: "relative",
            width: 320,
            height: 140,
          }}
        >
          {/* Main body */}
          <div style={{
            position: "absolute", left: 10, top: 40,
            width: 300, height: 70,
            background: "linear-gradient(135deg, #1e3a5f 0%, #0d1757 60%, #0a0e27 100%)",
            borderRadius: "8px 8px 12px 12px",
            boxShadow: "0 8px 30px rgba(0,191,165,0.15), inset 0 1px 0 rgba(255,255,255,0.1)",
            border: "1px solid rgba(0,191,165,0.2)",
            transform: "translateZ(20px)",
          }} />

          {/* Cabin */}
          <div style={{
            position: "absolute", left: 70, top: 10,
            width: 170, height: 50,
            background: "linear-gradient(135deg, #1a2a4a 0%, #0d1757 100%)",
            borderRadius: "8px 8px 4px 4px",
            border: "1px solid rgba(0,191,165,0.3)",
            transform: "translateZ(22px)",
          }}>
            {/* Windshield tint */}
            <div style={{
              position: "absolute", left: 10, top: 8, right: 60, bottom: 6,
              background: "rgba(0,191,165,0.08)",
              borderRadius: "4px",
              border: "1px solid rgba(0,191,165,0.2)",
            }} />
            {/* Rear window */}
            <div style={{
              position: "absolute", right: 8, top: 8, width: 50, bottom: 6,
              background: "rgba(0,191,165,0.06)",
              borderRadius: "4px",
              border: "1px solid rgba(0,191,165,0.15)",
            }} />
          </div>

          {/* Front wheel */}
          <div style={{
            position: "absolute", left: 50, top: 90,
            width: 60, height: 60, borderRadius: "50%",
            background: "radial-gradient(circle at 35% 35%, #2a2a2a, #0a0a0a)",
            border: "3px solid #333",
            boxShadow: "0 4px 15px rgba(0,0,0,0.5)",
            transform: "translateZ(25px)",
          }}>
            <div style={{
              position: "absolute", inset: 10, borderRadius: "50%",
              border: "2px solid rgba(0,191,165,0.4)",
              background: "rgba(0,191,165,0.05)",
            }} />
          </div>

          {/* Rear wheel */}
          <div style={{
            position: "absolute", right: 50, top: 90,
            width: 60, height: 60, borderRadius: "50%",
            background: "radial-gradient(circle at 35% 35%, #2a2a2a, #0a0a0a)",
            border: "3px solid #333",
            boxShadow: "0 4px 15px rgba(0,0,0,0.5)",
            transform: "translateZ(25px)",
          }}>
            <div style={{
              position: "absolute", inset: 10, borderRadius: "50%",
              border: "2px solid rgba(0,191,165,0.4)",
              background: "rgba(0,191,165,0.05)",
            }} />
          </div>

          {/* Headlights */}
          <div style={{
            position: "absolute", left: 15, top: 55,
            width: 20, height: 10, borderRadius: "2px",
            background: "rgba(0,191,165,0.9)",
            boxShadow: "0 0 12px rgba(0,191,165,0.8), 0 0 24px rgba(0,191,165,0.4)",
            transform: "translateZ(23px)",
          }} />

          {/* Taillights */}
          <div style={{
            position: "absolute", right: 12, top: 55,
            width: 18, height: 10, borderRadius: "2px",
            background: "rgba(220,38,38,0.9)",
            boxShadow: "0 0 10px rgba(220,38,38,0.7)",
            transform: "translateZ(23px)",
          }} />

          {/* Side mirror */}
          <div style={{
            position: "absolute", left: 68, top: 36,
            width: 12, height: 8,
            background: "#1e3a5f",
            borderRadius: "2px",
            border: "1px solid rgba(0,191,165,0.3)",
            transform: "translateZ(26px)",
          }} />
        </div>

        {/* Hotspot overlays (screen-space, not 3D) */}
        <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 10 }}>
          {HOTSPOTS.map((h) => (
            <button
              key={h.id}
              className="absolute pointer-events-auto"
              style={{ left: `${h.x}%`, top: `${h.y}%`, transform: "translate(-50%, -50%)" }}
              onClick={() => setActiveHotspot(activeHotspot === h.id ? null : h.id)}
            >
              <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
                activeHotspot === h.id
                  ? "bg-teal-400 border-teal-300 scale-125"
                  : "bg-teal-500/30 border-teal-400 hover:scale-110"
              }`}>
                <div className="w-1.5 h-1.5 rounded-full bg-teal-300" />
              </div>
              <span className="absolute left-1/2 -translate-x-1/2 -bottom-5 text-[10px] text-teal-400 whitespace-nowrap font-medium">
                {h.label}
              </span>
            </button>
          ))}
        </div>

        {/* Hotspot detail card */}
        {activeHotspotData && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 orkion-card rounded-xl px-5 py-3 text-sm max-w-xs text-center z-20 pointer-events-none">
            <p className="font-semibold text-teal-400">{activeHotspotData.label}</p>
            <p className="text-white/60 text-xs mt-1">{activeHotspotData.detail}</p>
          </div>
        )}
      </div>
    </div>
  );
}
