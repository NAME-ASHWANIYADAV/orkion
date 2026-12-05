import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";

/**
 * Push notifications.
 *
 * The audit found the APK declared no notification permission at all, so none
 * of the spec's reminders could ever reach the owner. Android 13 and later
 * need POST_NOTIFICATIONS asked for at runtime, which is what this does.
 *
 * Nothing here throws: a phone that refuses notifications still runs the app.
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export interface PushRegistration {
  granted: boolean;
  token: string | null;
  reason?: string;
}

async function ensureAndroidChannels() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("reminders", {
    name: "Service reminders",
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 200],
    lightColor: "#14b8a6",
  });
  await Notifications.setNotificationChannelAsync("recalls", {
    name: "Safety recalls",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#ef4444",
  });
}

/** Ask once, politely, and return the Expo token when the owner agrees. */
export async function registerForPush(): Promise<PushRegistration> {
  try {
    await ensureAndroidChannels();

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const asked = await Notifications.requestPermissionsAsync();
      status = asked.status;
    }
    if (status !== "granted") {
      return { granted: false, token: null, reason: "Notifications are turned off." };
    }

    const projectId =
      (Constants.expoConfig as any)?.extra?.eas?.projectId ??
      (Constants as any)?.easConfig?.projectId;

    const token = (await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    )).data;

    return { granted: true, token };
  } catch (err: any) {
    // A simulator with no Play Services, say. Not worth interrupting anyone.
    return { granted: false, token: null, reason: err?.message ?? "Push is unavailable here." };
  }
}

export async function currentPermission(): Promise<"granted" | "denied" | "undetermined"> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status as "granted" | "denied" | "undetermined";
  } catch {
    return "undetermined";
  }
}

/**
 * Show a reminder on the phone now. The demo panel uses this so a judge can
 * see the day-before note without waiting for the scheduler.
 */
export async function showLocal(title: string, body: string, channel = "reminders") {
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, ...(Platform.OS === "android" ? { channelId: channel } : {}) },
      trigger: null,
    });
  } catch {
    // Ignored on purpose.
  }
}
