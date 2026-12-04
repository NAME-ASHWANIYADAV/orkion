import React, { useState } from "react";
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { auth, setOwnerToken, setStaffToken } from "@/api";
import Button from "@/components/Button";
import { colors, radius, spacing } from "@/theme";

export default function LoginScreen() {
  const navigation = useNavigation<any>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"owner" | "staff">("owner");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert("Required", "Enter your email and password.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "owner") {
        const { access_token } = await auth.ownerLogin(email.trim(), password);
        await setOwnerToken(access_token);
        navigation.replace("OwnerTabs");
      } else {
        const { access_token } = await auth.staffLogin(email.trim(), password);
        await setStaffToken(access_token);
        navigation.replace("StaffTabs");
      }
    } catch (e: any) {
      Alert.alert("Login failed", e.message || "Invalid credentials");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {/* Logo */}
        <View style={styles.logoWrap}>
          <Text style={styles.logoText}>
            <Text style={{ color: colors.teal }}>ORK</Text>ION
          </Text>
          <Text style={styles.tagline}>AI-Powered Ownership Journey</Text>
        </View>

        {/* Mode toggle */}
        <View style={styles.modeToggle}>
          {(["owner", "staff"] as const).map((m) => (
            <TouchableOpacity
              key={m}
              onPress={() => setMode(m)}
              style={[styles.modeBtn, mode === m && styles.modeBtnActive]}
            >
              <Text style={[styles.modeBtnText, mode === m && styles.modeBtnTextActive]}>
                {m === "owner" ? "Vehicle Owner" : "Staff"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Form */}
        <View style={styles.form}>
          <Text style={styles.inputLabel}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={colors.textFaint}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={[styles.inputLabel, { marginTop: spacing.md }]}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor={colors.textFaint}
            secureTextEntry
          />

          <Button
            label={`Sign in as ${mode === "owner" ? "Vehicle Owner" : "Staff"}`}
            onPress={handleLogin}
            loading={loading}
            style={{ marginTop: spacing.lg }}
          />
        </View>

        {/* Register link (owner only) */}
        {mode === "owner" && (
          <TouchableOpacity onPress={() => navigation.navigate("Register")} style={styles.registerLink}>
            <Text style={styles.registerText}>
              Don't have an account? <Text style={{ color: colors.teal }}>Register</Text>
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.midnight },
  container: { flexGrow: 1, justifyContent: "center", padding: spacing.lg },
  logoWrap: { alignItems: "center", marginBottom: spacing.xl },
  logoText: { fontSize: 36, fontWeight: "800", color: colors.text, letterSpacing: 1 },
  tagline: { color: colors.textMuted, fontSize: 13, marginTop: 4 },
  modeToggle: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderRadius: radius.full,
    padding: 4,
    marginBottom: spacing.lg,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.full,
    alignItems: "center",
  },
  modeBtnActive: { backgroundColor: colors.teal },
  modeBtnText: { color: colors.textMuted, fontSize: 14, fontWeight: "500" },
  modeBtnTextActive: { color: "#000", fontWeight: "700" },
  form: {},
  inputLabel: { color: colors.textMuted, fontSize: 12, marginBottom: 6, fontWeight: "500" },
  input: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.md,
    padding: 14,
    color: colors.text,
    fontSize: 15,
  },
  registerLink: { marginTop: spacing.lg, alignItems: "center" },
  registerText: { color: colors.textMuted, fontSize: 14 },
});
