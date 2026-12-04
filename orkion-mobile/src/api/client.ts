import * as SecureStore from "expo-secure-store";

export const API_URL = "https://orkion.onrender.com"; // Android emulator → localhost
// For physical device: change to your machine's LAN IP e.g. "http://192.168.1.x:8000"

const OWNER_TOKEN_KEY = "orkion_token";
const STAFF_TOKEN_KEY = "orkion_staff_token";

export async function getOwnerToken(): Promise<string | null> {
  return SecureStore.getItemAsync(OWNER_TOKEN_KEY);
}

export async function setOwnerToken(token: string): Promise<void> {
  return SecureStore.setItemAsync(OWNER_TOKEN_KEY, token);
}

export async function getStaffToken(): Promise<string | null> {
  return SecureStore.getItemAsync(STAFF_TOKEN_KEY);
}

export async function setStaffToken(token: string): Promise<void> {
  return SecureStore.setItemAsync(STAFF_TOKEN_KEY, token);
}

export async function clearTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(OWNER_TOKEN_KEY);
  await SecureStore.deleteItemAsync(STAFF_TOKEN_KEY);
}

async function request<T>(
  path: string,
  tokenType: "owner" | "staff" | "none" = "owner",
  options: RequestInit = {}
): Promise<T> {
  const token =
    tokenType === "owner"
      ? await getOwnerToken()
      : tokenType === "staff"
      ? await getStaffToken()
      : null;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || `HTTP ${response.status}`);
  return data as T;
}

export default request;
