const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("orkion_token");
}

export function setToken(token: string): void {
  localStorage.setItem("orkion_token", token);
}

export function clearToken(): void {
  localStorage.removeItem("orkion_token");
  localStorage.removeItem("orkion_refresh_token");
}

export function setRefreshToken(token: string): void {
  localStorage.setItem("orkion_refresh_token", token);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("orkion_refresh_token");
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  skipAuth = false
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (!skipAuth) {
    const token = getToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401 && !skipAuth) {
    clearToken();
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new Error("Unauthorized");
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: "Request failed" }));
    throw new Error(error.detail || "Request failed");
  }

  if (response.status === 204) return undefined as T;
  return response.json();
}

// Auth
export const auth = {
  ownerRegister: (data: { email: string; password: string; full_name: string; phone?: string }) =>
    request<{ access_token: string; refresh_token: string; token_type: string }>(
      "/auth/owner/register",
      { method: "POST", body: JSON.stringify(data) },
      true
    ),

  ownerLogin: (data: { email: string; password: string }) =>
    request<{ access_token: string; refresh_token: string; token_type: string }>(
      "/auth/owner/login",
      { method: "POST", body: JSON.stringify(data) },
      true
    ),

  staffLogin: (data: { email: string; password: string }) =>
    request<{ access_token: string; refresh_token: string; token_type: string }>(
      "/auth/staff/login",
      { method: "POST", body: JSON.stringify(data) },
      true
    ),
};

// Owner
export const owner = {
  getProfile: () => request<{ id: string; email: string; full_name: string; phone: string | null; created_at: string }>("/api/v1/owners/me"),
};

// Vehicles
export interface Vehicle {
  id: string;
  vin: string;
  reg_number: string | null;
  color: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  odometer_at_delivery: number;
  estimated_daily_km: number;
  ownership_stage: string;
  warranty_expiry_date: string | null;
  warranty_distance_km: number | null;
  vehicle_model: {
    id: string;
    make: string;
    model: string;
    variant: string | null;
    year: number;
    fuel_type: string;
    transmission: string;
  };
}

export interface RepairOrder {
  id: string;
  ro_number: string;
  status: string;
  service_type: string;
  open_date: string | null;
  close_date: string | null;
  odometer_in: number | null;
  total_amount: number | null;
  notes: string | null;
}

export interface VehicleDetail extends Vehicle {
  repair_orders: RepairOrder[];
}

export const vehicles = {
  list: () => request<Vehicle[]>("/api/v1/vehicles/"),
  get: (id: string) => request<VehicleDetail>(`/api/v1/vehicles/${id}`),
};

// Staff request helper — uses the staff token
function getStaffToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("orkion_staff_token");
}

async function staffRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  const token = getStaffToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (response.status === 401) {
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("Unauthorized");
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: "Request failed" }));
    throw new Error(error.detail || "Request failed");
  }

  if (response.status === 204) return undefined as T;
  return response.json();
}

// Staff
export interface Customer {
  id: string;
  owner_account_id: string;
  full_name: string;
  email: string;
  preferred_channel: string;
  preferred_language: string | null;
  vehicle_count: number;
}

export const staff = {
  listCustomers: (skip = 0, limit = 50) =>
    staffRequest<Customer[]>(`/api/v1/staff/customers/?skip=${skip}&limit=${limit}`),
  getCustomer: (id: string) =>
    staffRequest<Customer & { vehicles: Array<{ id: string; vin: string; reg_number: string; ownership_stage: string }> }>(
      `/api/v1/staff/customers/${id}`
    ),
};

// Documents
export interface DocumentItem {
  id: string;
  doc_type: string;
  file_name: string | null;
  expiry_date: string | null;
  is_expired: boolean;
  days_to_expiry: number | null;
  file_url: string | null;
}

export const documents = {
  listMy: () => request<DocumentItem[]>("/api/v1/documents/my"),
  listForVehicle: (vehicleId: string) =>
    request<DocumentItem[]>(`/api/v1/documents/vehicle/${vehicleId}`),
  delete: (docId: string) =>
    request<void>(`/api/v1/documents/${docId}`, { method: "DELETE" }),
};

// Loyalty
export interface LoyaltyData {
  id: string;
  tier: string;
  points_balance: number;
  lifetime_points: number;
  next_tier: string | null;
  next_tier_threshold: number;
  points_to_next_tier: number;
  ledger: Array<{
    id: string;
    event_type: string;
    points: number;
    description: string | null;
    created_at: string;
  }>;
}

export const loyalty = {
  getMe: () => request<LoyaltyData>("/api/v1/loyalty/me"),
};

// Service booking
export interface ServiceBooking {
  vehicle_id: string;
  service_type: string;
  preferred_date: string;
  notes?: string;
}

export const service = {
  book: (data: ServiceBooking) =>
    request<{ id: string; appointment_date: string; status: string }>(
      "/api/v1/service/book",
      { method: "POST", body: JSON.stringify(data) }
    ),
};

// Cases
export interface CaseItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  description: string | null;
  created_at: string;
}

export const cases = {
  myCases: () => request<CaseItem[]>("/api/v1/cases/my"),
  submit: (data: { title: string; description?: string; priority?: string }) =>
    request<CaseItem>("/api/v1/cases/", { method: "POST", body: JSON.stringify(data) }),
};

// Named aggregate export for convenience
export const api = { auth, owner, vehicles, staff, documents, loyalty, service, cases };

// Admin
export const admin = {
  injectEvent: (payload: { event_type: string; payload?: Record<string, unknown>; idempotency_key?: string }) =>
    request<{ id: string; event_type: string; idempotency_key: string; created: boolean }>(
      "/api/v1/admin/events",
      { method: "POST", body: JSON.stringify(payload) }
    ),
};

export { request };
