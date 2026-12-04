import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { documents, vehicles } from "@/api";
import type { DocumentItem, Vehicle } from "@/api";
import Card from "@/components/Card";
import Header from "@/components/Header";
import Spinner from "@/components/Spinner";
import { colors, spacing, radius } from "@/theme";
import { API_URL, getOwnerToken } from "@/api/client";

const DOC_ICONS: Record<string, string> = {
  registration: "document-text-outline",
  insurance: "shield-checkmark-outline",
  puc: "leaf-outline",
  warranty: "ribbon-outline",
  invoice: "receipt-outline",
  other: "document-outline",
};

export default function DocumentsScreen() {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [vehicleList, setVehicleList] = useState<Vehicle[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const load = async (vehicleId?: string) => {
    const v = vehicleId ?? selectedVehicle;
    if (v) {
      documents.listForVehicle(v).then(setDocs).finally(() => setLoading(false));
    } else {
      documents.listMy().then(setDocs).finally(() => setLoading(false));
    }
  };

  useEffect(() => {
    vehicles.list().then((vs) => {
      setVehicleList(vs);
      if (vs.length > 0) {
        setSelectedVehicle(vs[0].id);
        load(vs[0].id);
      } else {
        setLoading(false);
      }
    });
  }, []);

  const pickAndUpload = async () => {
    if (!selectedVehicle) { Alert.alert("Select a vehicle first"); return; }
    const result = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"] });
    if (result.canceled || !result.assets?.[0]) return;
    const file = result.assets[0];
    setUploading(true);
    try {
      const token = await getOwnerToken();
      const formData = new FormData();
      formData.append("file", { uri: file.uri, name: file.name, type: file.mimeType || "application/octet-stream" } as any);
      formData.append("doc_type", "other");
      await fetch(`${API_URL}/api/v1/documents/vehicle/${selectedVehicle}/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      load();
    } catch (e: any) {
      Alert.alert("Upload failed", e.message);
    } finally {
      setUploading(false);
    }
  };

  const deleteDoc = (doc: DocumentItem) => {
    Alert.alert("Delete document", `Delete "${doc.file_name ?? doc.doc_type}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete", style: "destructive",
        onPress: async () => {
          await documents.delete(doc.id);
          setDocs((prev) => prev.filter((d) => d.id !== doc.id));
        },
      },
    ]);
  };

  if (loading) return <Spinner />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.midnight }}>
      <Header
        title="Documents"
        right={
          <TouchableOpacity onPress={pickAndUpload} disabled={uploading}>
            <Ionicons name={uploading ? "cloud-upload-outline" : "add-circle-outline"} size={24} color={colors.teal} />
          </TouchableOpacity>
        }
      />

      {/* Vehicle selector */}
      {vehicleList.length > 1 && (
        <View style={styles.vehicleBar}>
          {vehicleList.map((v) => (
            <TouchableOpacity
              key={v.id}
              onPress={() => { setSelectedVehicle(v.id); load(v.id); }}
              style={[styles.vehicleTab, selectedVehicle === v.id && styles.vehicleTabActive]}
            >
              <Text style={[styles.vehicleTabText, selectedVehicle === v.id && styles.vehicleTabTextActive]}>
                {v.vehicle_model?.make} {v.vehicle_model?.model}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <FlatList
        data={docs}
        keyExtractor={(d) => d.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const isExpired = item.is_expired;
          const expiringSoon =
            !isExpired && item.days_to_expiry !== null && item.days_to_expiry <= 30;
          return (
            <Card style={[styles.docCard, isExpired && styles.docExpired]}>
              <View style={styles.docRow}>
                <View style={styles.docIcon}>
                  <Ionicons name={(DOC_ICONS[item.doc_type] ?? "document-outline") as any} size={22} color={isExpired ? colors.red : colors.teal} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.docName}>{item.file_name ?? "Document"}</Text>
                  <Text
                    style={[
                      styles.docType,
                      { color: isExpired ? colors.red : expiringSoon ? colors.amber : colors.textMuted },
                    ]}
                  >
                    {item.doc_type.replace(/_/g, " ").toUpperCase()}
                    {isExpired
                      ? " · EXPIRED"
                      : item.expiry_date
                      ? ` · Expires ${new Date(item.expiry_date).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}${expiringSoon ? ` · ${item.days_to_expiry}d left` : ""}`
                      : ""}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => deleteDoc(item)}>
                  <Ionicons name="trash-outline" size={18} color={colors.textFaint} />
                </TouchableOpacity>
              </View>
            </Card>
          );
        }}
        ListEmptyComponent={
          <Card>
            <Text style={{ color: colors.textMuted, textAlign: "center" }}>
              No documents. Tap + to upload.
            </Text>
          </Card>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.md, paddingBottom: 40 },
  vehicleBar: {
    flexDirection: "row", paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)", gap: spacing.sm,
  },
  vehicleTab: {
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  vehicleTabActive: { backgroundColor: `${colors.teal}20`, borderWidth: 1, borderColor: `${colors.teal}40` },
  vehicleTabText: { color: colors.textMuted, fontSize: 12 },
  vehicleTabTextActive: { color: colors.teal, fontWeight: "600" },
  docCard: { marginBottom: spacing.sm },
  docExpired: { borderColor: `${colors.red}40` },
  docRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  docIcon: {
    width: 40, height: 40, borderRadius: radius.sm,
    backgroundColor: "rgba(255,255,255,0.05)",
    justifyContent: "center", alignItems: "center",
  },
  docName: { color: colors.text, fontSize: 13, fontWeight: "500" },
  docType: { fontSize: 11, marginTop: 2, fontWeight: "500" },
});
