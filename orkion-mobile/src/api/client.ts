import * as SecureStore from "expo-secure-store";

export const API_URL = "https://orkion.onrender.com";

const OWNER_TOKEN_KEY = "orkion_token";
const STAFF_TOKEN_KEY = "orkion_staff_token";
const OWNER_REFRESH_KEY = "orkion_refresh";
const STAFF_REFRESH_KEY = "orkion_staff_refresh";

export async function getOwnerToken(): Promise<string | null> {
  return SecureStore.getItemAsync(OWNER_TOKEN_KEY);
}

/**
 * Sign-in token, and the refresh token that outlives it.
 *
 * A sign-in token is good for a day. The app used to keep only that one and
 * throw the refresh token away, so the morning after signing in every screen
 * failed at once — and the errors read like the server was broken rather than
 * like a session that had simply run out.
 */
export async function setOwnerToken(token: string, refresh?: string | null): Promise<void> {
  await SecureStore.setItemAsync(OWNER_TOKEN_KEY, token);
  if (refresh) await SecureStore.setItemAsync(OWNER_REFRESH_KEY, refresh);
}

export async function getStaffToken(): Promise<string | null> {
  return SecureStore.getItemAsync(STAFF_TOKEN_KEY);
}

export async function setStaffToken(token: string, refresh?: string | null): Promise<void> {
  await SecureStore.setItemAsync(STAFF_TOKEN_KEY, token);
  if (refresh) await SecureStore.setItemAsync(STAFF_REFRESH_KEY, refresh);
}

export async function clearTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(OWNER_TOKEN_KEY);
  await SecureStore.deleteItemAsync(STAFF_TOKEN_KEY);
  await SecureStore.deleteItemAsync(OWNER_REFRESH_KEY);
  await SecureStore.deleteItemAsync(STAFF_REFRESH_KEY);
}

/* ------------------------------------------------------- a session running out */

type AuthLostListener = (kind: "owner" | "staff") => void;
const authLostListeners = new Set<AuthLostListener>();

/**
 * Called when a session has run out and could not be renewed. The navigator
 * listens, so the app returns to the sign-in screen instead of leaving the
 * person on a screen where nothing will ever load.
 */
export function onAuthLost(fn: AuthLostListener): () => void {
  authLostListeners.add(fn);
  return () => authLostListeners.delete(fn);
}

/** One renewal at a time, however many screens ask at once. */
const renewing: Record<string, Promise<string | null> | undefined> = {};

async function renew(kind: "owner" | "staff"): Promise<string | null> {
  const existing = renewing[kind];
  if (existing) return existing;

  const attempt = (async () => {
    const key = kind === "owner" ? OWNER_REFRESH_KEY : STAFF_REFRESH_KEY;
    const refresh = await SecureStore.getItemAsync(key);
    if (!refresh) return null;
    try {
      const response = await fetchWithTimeout(
        `${API_URL}/api/v1/auth/${kind}/refresh`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refresh }),
        },
        20000
      );
      if (!response.ok) return null;
      const data = await response.json();
      const token: string | undefined = data?.access_token;
      if (!token) return null;
      if (kind === "owner") await setOwnerToken(token, data?.refresh_token);
      else await setStaffToken(token, data?.refresh_token);
      return token;
    } catch {
      return null;
    }
  })();

  renewing[kind] = attempt;
  try {
    return await attempt;
  } finally {
    renewing[kind] = undefined;
  }
}

/* ------------------------------------------------------------------ waking */

/**
 * The demo server sleeps when it is idle and takes about a minute to wake.
 * A plain spinner for a minute reads as a hang, so the app says what is
 * happening instead. Screens subscribe to this and show a banner.
 */
export type ServerState = "ready" | "waking" | "unreachable";

type Listener = (state: ServerState) => void;
const listeners = new Set<Listener>();
let serverState: ServerState = "ready";

export function getServerState(): ServerState {
  return serverState;
}

export function onServerState(fn: Listener): () => void {
  listeners.add(fn);
  fn(serverState);
  return () => listeners.delete(fn);
}

function setServerState(next: ServerState) {
  if (next === serverState) return;
  serverState = next;
  listeners.forEach((fn) => fn(next));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fetch that gives up rather than hanging for ever. */
async function fetchWithTimeout(url: string, options: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class ApiError extends Error {
  status: number;
  /**
   * The server's whole `detail` when it sent an object rather than a string.
   * A refused booking, for example, comes back with the id of the visit the
   * owner already has and the plain-words reason; a screen can only offer
   * "open that booking" if those survive the throw.
   */
  detail?: Record<string, any>;
  constructor(message: string, status: number, detail?: Record<string, any>) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(
  path: string,
  tokenType: "owner" | "staff" | "none" = "owner",
  options: RequestInit = {},
  renewed = false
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

  // Four attempts over roughly 75 seconds: enough for a cold Render instance.
  const backoff = [0, 4000, 10000, 20000];
  let lastError: unknown = null;

  for (let attempt = 0; attempt < backoff.length; attempt++) {
    if (backoff[attempt]) await sleep(backoff[attempt]);
    try {
      const response = await fetchWithTimeout(
        `${API_URL}${path}`,
        { ...options, headers },
        attempt === 0 ? 20000 : 40000
      );

      // 502/503/504 from the host mean the container is still starting.
      if (response.status >= 502 && response.status <= 504) {
        setServerState("waking");
        lastError = new ApiError("The server is starting up.", response.status);
        continue;
      }

      setServerState("ready");
      if (response.status === 204) return undefined as T;

      const text = await response.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        // An HTML error page from the host, not our API.
        if (!response.ok) throw new ApiError(`HTTP ${response.status}`, response.status);
      }

      if (!response.ok) {
        const raw = data?.detail;
        const isObject = raw && typeof raw === "object" && !Array.isArray(raw);
        const message =
          typeof raw === "string"
            ? raw
            : Array.isArray(raw)
            ? raw.map((d: any) => d?.msg).filter(Boolean).join(", ")
            : isObject && typeof raw.message === "string"
            ? raw.message
            : `HTTP ${response.status}`;
        throw new ApiError(message, response.status, isObject ? raw : undefined);
      }
      return data as T;
    } catch (err: any) {
      // A session that has run out: renew it once and try the call again. Only
      // once, and only where there was a token to begin with, so a genuinely
      // wrong password still comes straight back as one.
      if (
        err instanceof ApiError &&
        err.status === 401 &&
        !renewed &&
        token &&
        tokenType !== "none"
      ) {
        const fresh = await renew(tokenType);
        if (fresh) return request<T>(path, tokenType, options, true);
        await (tokenType === "owner"
          ? SecureStore.deleteItemAsync(OWNER_TOKEN_KEY)
          : SecureStore.deleteItemAsync(STAFF_TOKEN_KEY));
        authLostListeners.forEach((fn) => fn(tokenType));
        throw new ApiError("Your session has ended. Please sign in again.", 401);
      }
      // A real API error (4xx) should surface at once, not be retried.
      if (err instanceof ApiError && err.status < 500) throw err;
      lastError = err;
      setServerState("waking");
    }
  }

  setServerState("unreachable");
  throw lastError instanceof Error
    ? lastError
    : new ApiError("Could not reach the server.", 0);
}

/** A cheap call that wakes the server without needing a token. */
export async function ping(): Promise<boolean> {
  try {
    await request<{ status: string }>("/api/v1/health", "none");
    return true;
  } catch {
    return false;
  }
}

export default request;
