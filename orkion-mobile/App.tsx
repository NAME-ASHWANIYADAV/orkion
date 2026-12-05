import "react-native-gesture-handler";
import React, { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import AppNavigator from "./src/navigation";
import ErrorBoundary from "./src/components/ErrorBoundary";
import { I18nProvider } from "./src/i18n";
import { ping } from "./src/api/client";

export default function App() {
  // Wake the demo server while the owner is still looking at the sign-in
  // screen, so the first real call does not sit on a cold start.
  useEffect(() => {
    ping().catch(() => {});
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="light" backgroundColor="#0a0e27" />
      <I18nProvider>
        <ErrorBoundary>
          <AppNavigator />
        </ErrorBoundary>
      </I18nProvider>
    </GestureHandlerRootView>
  );
}
