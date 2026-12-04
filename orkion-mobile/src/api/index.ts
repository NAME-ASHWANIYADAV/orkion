import request from "./client";
export { getOwnerToken, setOwnerToken, getStaffToken, setStaffToken, clearTokens } from "./client";

// â”€â”€ Auth â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export const auth = {
  ownerRegister: (data: { full_name: string; email: string; password: string; phone?: string }) =>
    request<{ access_token: string }>("/api/v1/auth/owner/register", "none", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  ownerLogin: (email: string, password: string) =>
    request<{ access_token: string }>("/api/v1/auth/owner/login", "none", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  staffLogin: (email: string, password: string) =>
    request<{ access_token: string }>("/api/v1/auth/staff/login", "none", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
};

// â”€â”€ Owner â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface OwnerProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  preferred_channel: string;
  preferred_language: string;
}

export const owner = {
  getProfile: () => request<OwnerProfile>("/api/v1/owners/me"),
};

// â”€â”€ Vehicles â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface VehicleModel {
  make: string;
  model: string;
  year: number;
}

export interface Vehicle {
  id: string;
  vin: string;
  reg_number: string | null;
  ownership_stage: string | null;
  delivery_date: string | null;
  warranty_expiry_date: string | null;
  estimated_daily_km: number | null;
  vehicle_model: VehicleModel | null;
}

export interface RepairOrder {
  id: string;
  ro_number: string;
  service_type: string;
  status: string;
  close_date: string | null;
  open_date: string;
  odometer_in: number | null;
  notes: string | null;
  total_amount: number | null;
}

export interface VehicleDetail extends Vehicle {
  repair_orders: RepairOrder[];
}

export const vehicles = {
  list: () => request<Vehicle[]>("/api/v1/vehicles/"),
  get: (id: string) => request<VehicleDetail>(`/api/v1/vehicles/${id}`),
};

// â”€â”€ Documents â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface DocumentItem {
  id: string;
  doc_type: string;
  original_filename: string;
  expires_at: string | null;
  created_at: string;
}

export const documents = {
  listMy: () => request<DocumentItem[]>("/api/v1/documents/my"),
  listForVehicle: (vehicleId: string) =>
    request<DocumentItem[]>(`/api/v1/documents/vehicle/${vehicleId}`),
  delete: (docId: string) => request<void>(`/api/v1/documents/${docId}`, "owner", { method: "DELETE" }),
};

// â”€â”€ Loyalty â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface LedgerEntry {
  id: string;
  event_type: string;
  points: number;
  description: string | null;
  created_at: string;
}

export interface LoyaltyData {
  id: string;
  tier: string;
  points_balance: number;
  lifetime_points: number;
  next_tier: string | null;
  next_tier_threshold: number;
  points_to_next_tier: number;
  ledger: LedgerEntry[];
}

export const loyalty = {
  getMe: () => request<LoyaltyData>("/api/v1/loyalty/me"),
};

// â”€â”€ Service â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface Appointment {
  id: string;
  appointment_date: string;
  status: string;
  service_type: string;
}

export const service = {
  book: (data: { vehicle_id: string; service_type: string; preferred_date: string; notes?: string }) =>
    request<Appointment>("/api/v1/service/book", "owner", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  myAppointments: () => request<Appointment[]>("/api/v1/service/my-appointments"),
};

// â”€â”€ Cases â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
    request<CaseItem>("/api/v1/cases/", "owner", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

// â”€â”€ AI Chat â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export const chat = {
  send: (message: string) =>
    request<{ reply: string; conversation_id: string }>("/api/v1/ai/chat", "owner", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  history: () => request<ChatMessage[]>("/api/v1/ai/chat/history"),
};

// â”€â”€ Preferences â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface Preferences {
  marketing_consent: boolean;
  service_consent: boolean;
  driving_insights_consent: boolean;
  preferred_channel: string;
  preferred_language: string;
}

export const preferences = {
  get: () => request<Preferences>("/api/v1/preferences/"),
  update: (data: Partial<Preferences>) =>
    request<Preferences>("/api/v1/preferences/", "owner", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
};

// â”€â”€ Staff â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface Customer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  preferred_channel: string;
  preferred_language: string;
  vehicle_count?: number;
}

export const staff = {
  listCustomers: (skip = 0, limit = 50) =>
    request<Customer[]>(`/api/v1/staff/customers/?skip=${skip}&limit=${limit}`, "staff"),
  getCustomer: (id: string) =>
    request<Customer & { vehicles: Vehicle[] }>(`/api/v1/staff/customers/${id}`, "staff"),
};

export interface KPIs {
  total_customers: number;
  total_vehicles: number;
  high_churn_risk: number;
  open_cases: number;
  outbox_queued: number;
  avg_response_rate: number;
}

export const analytics = {
  kpis: () => request<KPIs>("/api/v1/analytics/kpis", "staff"),
  churnList: () =>
    request<Array<{ customer_id: string; full_name: string; email: string; churn_risk_score: number }>>(
      "/api/v1/analytics/churn-list",
      "staff"
    ),
};

