import React from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { colors } from "@/theme";

export default function Spinner() {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={colors.teal} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.midnight },
});
