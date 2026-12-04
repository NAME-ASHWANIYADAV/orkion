"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileText, AlertTriangle, CheckCircle, Upload, Trash2, Loader2 } from "lucide-react";
import Link from "next/link";
import { documents as docsApi, vehicles, DocumentItem } from "@/lib/api";

const DOC_LABELS: Record<string, string> = {
  registration: "Registration Certificate",
  insurance: "Insurance Policy",
  puc: "PUC Certificate",
  warranty_card: "Warranty Card",
  fastag: "FASTag",
  other: "Other Document",
};

function statusColor(doc: DocumentItem) {
  if (doc.is_expired) return "text-red-400";
  if (doc.days_to_expiry !== null && doc.days_to_expiry <= 30) return "text-yellow-400";
  return "text-green-400";
}

function StatusIcon({ doc }: { doc: DocumentItem }) {
  if (doc.is_expired || (doc.days_to_expiry !== null && doc.days_to_expiry <= 30)) {
    return <AlertTriangle className="w-4 h-4 text-yellow-400" />;
  }
  return <CheckCircle className="w-4 h-4 text-green-400" />;
}

export default function DocumentsPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadDocType, setUploadDocType] = useState("other");

  useEffect(() => {
    if (!localStorage.getItem("orkion_token")) {
      router.push("/login");
      return;
    }
    loadDocs();
  }, [router]);

  async function loadDocs() {
    setLoading(true);
    try {
      // Get first vehicle to scope documents
      const vList = await vehicles.list();
      const vid = vList[0]?.id ?? null;
      setVehicleId(vid);

      let fetched: DocumentItem[];
      if (vid) {
        fetched = await docsApi.listForVehicle(vid);
      } else {
        fetched = await docsApi.listMy();
      }
      setDocs(fetched);
    } catch {
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !vehicleId) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("doc_type", uploadDocType);

      const token = localStorage.getItem("orkion_token");
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api/v1/documents/vehicle/${vehicleId}/upload`,
        {
          method: "POST",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: formData,
        }
      );
      if (res.ok) {
        await loadDocs();
      }
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleDelete(docId: string) {
    await docsApi.delete(docId);
    setDocs((prev) => prev.filter((d) => d.id !== docId));
  }

  return (
    <div className="min-h-screen bg-midnight text-white">
      <header className="orkion-nav-bg px-6 py-4 flex items-center justify-between border-b border-white/5">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-white/60 hover:text-white">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <span className="font-semibold">Digital Glovebox</span>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={uploadDocType}
            onChange={(e) => setUploadDocType(e.target.value)}
            className="text-xs bg-white/5 border border-white/10 text-white rounded-lg px-2 py-1.5"
          >
            {Object.entries(DOC_LABELS).map(([k, v]) => (
              <option key={k} value={k} className="bg-midnight">{v}</option>
            ))}
          </select>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !vehicleId}
            className="flex items-center gap-2 text-sm bg-teal-500/20 text-teal-400 hover:bg-teal-500/30 px-3 py-2 rounded-lg transition-colors disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            Upload
          </button>
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} accept=".pdf,.jpg,.jpeg,.png" />
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-4">
        <p className="text-white/40 text-sm">All your vehicle documents in one secure place.</p>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
          </div>
        ) : docs.length === 0 ? (
          <div className="orkion-card rounded-xl p-8 text-center">
            <FileText className="w-10 h-10 text-white/20 mx-auto mb-3" />
            <p className="text-white/40 text-sm">No documents uploaded yet.</p>
            <p className="text-white/20 text-xs mt-1">Use Upload to add your registration, insurance, or PUC.</p>
          </div>
        ) : (
          docs.map((doc) => (
            <div key={doc.id} className="orkion-card rounded-xl p-5">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 text-blue-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-sm">{DOC_LABELS[doc.doc_type] ?? doc.doc_type}</p>
                    <div className="flex items-center gap-2">
                      <StatusIcon doc={doc} />
                      <button
                        onClick={() => handleDelete(doc.id)}
                        className="text-white/20 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-white/40 mt-0.5 truncate">{doc.file_name ?? "Uploaded file"}</p>
                  <p className={`text-xs mt-2 font-medium ${statusColor(doc)}`}>
                    {doc.is_expired
                      ? "Expired"
                      : doc.days_to_expiry !== null && doc.days_to_expiry <= 30
                      ? `Expires in ${doc.days_to_expiry} days`
                      : doc.expiry_date
                      ? `Valid until ${new Date(doc.expiry_date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
                      : "No expiry date set"}
                  </p>
                </div>
              </div>
            </div>
          ))
        )}
      </main>
    </div>
  );
}
