import React from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from "react-native";
import { colors, radius, spacing } from "@/theme";

/**
 * Catch a render crash and show it, rather than dropping the owner on a white
 * screen. The audit asked for crash reporting "before a judge does"; with no
 * reporting service wired up, the next best thing is to make the failure
 * readable and recoverable on the spot.
 */

interface State {
  error: Error | null;
  info: string | null;
}

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack: string }) {
    // Kept in state so it is visible on the device without a debugger attached.
    this.setState({ info: info.componentStack?.slice(0, 1200) ?? null });
    console.error("ORKION crashed:", error, info.componentStack);
  }

  reset = () => this.setState({ error: null, info: null });

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={styles.wrap}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={styles.title}>Something broke on this screen</Text>
          <Text style={styles.body}>
            The rest of the app is fine. Tap below to go back to it.
          </Text>
          <View style={styles.box}>
            <Text style={styles.mono}>{error.message || String(error)}</Text>
            {info ? <Text style={styles.monoFaint}>{info}</Text> : null}
          </View>
          <TouchableOpacity style={styles.btn} onPress={this.reset}>
            <Text style={styles.btnText}>Back to the app</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.midnight },
  scroll: { padding: spacing.lg, paddingTop: 80, gap: spacing.md },
  title: { color: colors.text, fontSize: 20, fontWeight: "700" },
  body: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  box: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  mono: { color: colors.red, fontSize: 12, fontFamily: "monospace" },
  monoFaint: { color: colors.textFaint, fontSize: 10, fontFamily: "monospace", lineHeight: 14 },
  btn: {
    backgroundColor: colors.teal,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnText: { color: "#000", fontWeight: "700", fontSize: 15 },
});
