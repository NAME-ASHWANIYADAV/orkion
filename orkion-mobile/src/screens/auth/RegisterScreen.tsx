import React, { useState } from "react";
import {
  View, Text, TextInput, StyleSheet, KeyboardAvoidingView,
  Platform, ScrollView, Alert,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { auth, setOwnerToken } from "@/api";
import Button from "@/components/Button";
import Header from "@/components/Header";
import { colors, radius, spacing } from "@/theme";

export default function RegisterScreen() {
  const navigation = useNavigation<any>();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!fullName.trim() || !email.trim() || !password.trim()) {
      Alert.alert("Required", "Name, email and password are required.");
      return;
    }
    setLoading(true);
    try {
      const { access_token, refresh_token } = await auth.ownerRegister({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
        phone: phone.trim() || undefined,
      });
      await setOwnerToken(access_token, refresh_token);
      navigation.replace("OwnerTabs");
    } catch (e: any) {
      Alert.alert("Registration failed", e.message || "Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.midnight }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Header title="Create Account" subtitle="Vehicle owner registration" />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {[
          { label: "Full Name", value: fullName, setter: setFullName, placeholder: "Rahul Sharma", keyboardType: "default" as const },
          { label: "Email", value: email, setter: setEmail, placeholder: "you@example.com", keyboardType: "email-address" as const },
          { label: "Phone (optional)", value: phone, setter: setPhone, placeholder: "+91 98765 43210", keyboardType: "phone-pad" as const },
          { label: "Password", value: password, setter: setPassword, placeholder: "Min. 8 characters", keyboardType: "default" as const, secure: true },
        ].map((field) => (
          <View key={field.label} style={{ marginBottom: spacing.md }}>
            <Text style={styles.label}>{field.label}</Text>
            <TextInput
              style={styles.input}
              value={field.value}
              onChangeText={field.setter}
              placeholder={field.placeholder}
              placeholderTextColor={colors.textFaint}
              keyboardType={field.keyboardType}
              secureTextEntry={field.secure}
              autoCapitalize={field.keyboardType === "email-address" ? "none" : "words"}
              autoCorrect={false}
            />
          </View>
        ))}
        <Button label="Create Account" onPress={handleRegister} loading={loading} style={{ marginTop: spacing.sm }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg },
  label: { color: colors.textMuted, fontSize: 12, marginBottom: 6, fontWeight: "500" },
  input: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.md,
    padding: 14,
    color: colors.text,
    fontSize: 15,
  },
});
