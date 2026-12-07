import React, { useState } from "react";
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { auth, setOwnerToken, setStaffToken } from "@/api";
import Button from "@/components/Button";
import Logo from "@/components/Logo";
import { colors, radius, spacing } from "@/theme";

// The seeded demo accounts, so nobody has to type them on a phone keyboard.
const DEMO_ACCOUNTS: Record<"owner" | "staff", Array<{ label: string; email: string; password: string }>> = {
  owner: [
    { label: "Arjun — highway driver", email: "arjun.sharma@demo.in", password: "Demo@1234" },
    { label: "Priya — city driver", email: "priya.mehta@demo.in", password: "Demo@1234" },
  ],
  staff: [
    { label: "Rahul — dealer admin", email: "rahul.sharma@prestige.in", password: "Orkion@123" },
    { label: "Anjali — service advisor", email: "anjali.singh@prestige.in", password: "Orkion@123" },
    { label: "Kiran — service manager", email: "kiran.rao@prestige.in", password: "Orkion@123" },
    { label: "Sameer — BDC agent", email: "sameer.khan@prestige.in", password: "Orkion@123" },
    { label: "Ravi — salesperson", email: "ravi.kumar@prestige.in", password: "Orkion@123" },
  ],
};

export default function LoginScreen() {
  const navigation = useNavigation<any>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"owner" | "staff">("owner");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const signIn = async (rawEmail: string, rawPassword: string) => {
    // Phone keyboards readily add a trailing space or capital, and the server
    // only ever sees the result, so clean both fields before sending.
    const e = rawEmail.trim().toLowerCase();
    const p = rawPassword.trim();
    if (!e || !p) {
      Alert.alert("Required", "Enter your email and password.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "owner") {
        const { access_token, refresh_token } = await auth.ownerLogin(e, p);
        await setOwnerToken(access_token, refresh_token);
        navigation.replace("OwnerTabs");
      } else {
        const { access_token, refresh_token } = await auth.staffLogin(e, p);
        await setStaffToken(access_token, refresh_token);
        navigation.replace("StaffTabs");
      }
    } catch (err: any) {
      Alert.alert(
        "Login failed",
        `${err.message || "Invalid credentials"}\n\nSigning in as ${e}`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = () => signIn(email, password);

  const useDemo = (account: { email: string; password: string }) => {
    setEmail(account.email);
    setPassword(account.password);
    signIn(account.email, account.password);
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
          <Logo size={72} tile={colors.ink} />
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
          <View style={styles.passwordWrap}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={colors.textFaint}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              textContentType="password"
              onSubmitEditing={handleLogin}
            />
            <TouchableOpacity
              onPress={() => setShowPassword((v) => !v)}
              style={styles.eyeBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.eyeText}>{showPassword ? "Hide" : "Show"}</Text>
            </TouchableOpacity>
          </View>

          <Button
            label={`Sign in as ${mode === "owner" ? "Vehicle Owner" : "Staff"}`}
            onPress={handleLogin}
            loading={loading}
            style={{ marginTop: spacing.lg }}
          />
        </View>

        {/* One-tap demo sign-in */}
        <View style={styles.demoBox}>
          <Text style={styles.demoTitle}>Demo accounts</Text>
          {DEMO_ACCOUNTS[mode].map((acc) => (
            <TouchableOpacity
              key={acc.email}
              style={styles.demoBtn}
              onPress={() => useDemo(acc)}
              disabled={loading}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.demoLabel}>{acc.label}</Text>
                <Text style={styles.demoEmail}>{acc.email}</Text>
              </View>
              <Text style={styles.demoGo}>Sign in</Text>
            </TouchableOpacity>
          ))}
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
  logoWrap: { alignItems: "center", marginBottom: spacing.xl, gap: spacing.sm },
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
  passwordWrap: { justifyContent: "center" },
  passwordInput: { paddingRight: 62 },
  eyeBtn: { position: "absolute", right: 14 },
  eyeText: { color: colors.teal, fontSize: 13, fontWeight: "600" },
  demoBox: {
    marginTop: spacing.lg,
    padding: spacing.md,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  demoTitle: {
    color: colors.textFaint,
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: spacing.sm,
  },
  demoBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  demoLabel: { color: colors.text, fontSize: 14, fontWeight: "500" },
  demoEmail: { color: colors.textFaint, fontSize: 11, marginTop: 1 },
  demoGo: { color: colors.teal, fontSize: 13, fontWeight: "600" },
  registerLink: { marginTop: spacing.lg, alignItems: "center" },
  registerText: { color: colors.textMuted, fontSize: 14 },
});
