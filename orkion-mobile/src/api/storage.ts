/**
 * Where the tokens live.
 *
 * On a phone that is Expo's secure store, which is backed by the Keychain on
 * iOS and by encrypted shared preferences on Android. That module has no web
 * implementation at all — calling it in a browser throws
 * `getValueWithKeyAsync is not a function` — so the app could not be opened on
 * the web build even to look at a screen.
 *
 * On web it falls back to localStorage. That is not a secure store and is not
 * pretending to be one: the web build is for development and for looking at
 * the app on a desktop, and the shipped APK never takes this path.
 */
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const web = Platform.OS === "web";

export async function readToken(key: string): Promise<string | null> {
  try {
    if (web) {
      return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    // A store that cannot be read is the same as being signed out.
    return null;
  }
}

export async function writeToken(key: string, value: string): Promise<void> {
  try {
    if (web) {
      if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Nothing useful to tell the person here; the next call simply asks them
    // to sign in again rather than failing in front of them now.
  }
}

export async function removeToken(key: string): Promise<void> {
  try {
    if (web) {
      if (typeof localStorage !== "undefined") localStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  } catch {
    /* already gone */
  }
}
