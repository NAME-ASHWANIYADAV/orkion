import request from "./client";
export { getOwnerToken, setOwnerToken, getStaffToken, setStaffToken, clearTokens } from "./client";

// --- Auth ---------------------------------------------------------------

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

// --- Owner --------------------------------------------------------------

export interface OwnerProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  created_at: string;
}

export const owner = {
  getProfile: () => request<OwnerProfile>("/api/v1/owners/me"),
};

// --- Vehicles -----------------------------------------------------------

export interface VehicleModel {
  id: string;
  make: string;
  model: string;
  variant: string | null;
  year: number;
  fuel_type: string;
  transmission: string;
}

export interface Vehicle {
  id: string;
  vin: string;
  reg_number: string | null;
  color: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  odometer_at_delivery: number | null;
  estimated_daily_km: number | null;
  ownership_stage: string | null;
  warranty_expiry_date: string | null;
  warranty_distance_km: number | null;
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

// --- Documents ----------------------------------------------------------

export interface DocumentItem {
  id: string;
  doc_type: string;
  file_name: string | null;
  file_url: string | null;
  expiry_date: string | null;
  is_expired: boolean;
  days_to_expiry: number | null;
}

export const documents = {
  listMy: () => request<DocumentItem[]>("/api/v1/documents/my"),
  listForVehicle: (vehicleId: string) =>
    request<DocumentItem[]>(`/api/v1/documents/vehicle/${vehicleId}`),
  delete: (docId: string) => request<void>(`/api/v1/documents/${docId}`, "owner", { method: "DELETE" }),
};

// --- Loyalty ------------------------------------------------------------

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

// --- Service ------------------------------------------------------------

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

// --- Cases --------------------------------------------------------------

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

// --- AI chat ------------------------------------------------------------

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

// --- Preferences --------------------------------------------------------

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

// --- Journey: home, timeline, offers, warranty, trade-in, part health ----

export interface HealthCard {
  km_this_week: number;
  road_mix: { highway_pct: number; city_pct: number };
  traffic: string;
  rough_road_pct: number;
  headline: string;
  needs_attention: Array<{ part: string; label: string; status: string }>;
  next_service: {
    km_remaining: number;
    estimated: { from: string; to: string } | null;
  };
}

export interface WarrantyStatus {
  stage: "in_warranty" | "ending" | "expired" | "unknown";
  expiry_date: string | null;
  distance_limit_km: number | null;
  odometer_km: number;
  days_remaining: number | null;
  km_remaining: number | null;
  effective_days_remaining: number | null;
  limited_by: "time" | "distance" | null;
  covered?: string[];
  not_covered?: string[];
  plans?: Array<{ name: string; detail: string; price_from: number }>;
}

export interface JourneyVehicle {
  id: string;
  make: string | null;
  model: string | null;
  year: number | null;
  reg_number: string | null;
  color: string | null;
  odometer_km: number;
}

export interface JourneyHome {
  stage: string;
  stage_title: string;
  stage_subtitle: string;
  vehicle: JourneyVehicle;
  health_card: HealthCard;
  warranty: WarrantyStatus;
  open_complaint: boolean;
  in_workshop: boolean;
  loyalty: { tier: string; points: number };
  documents_expiring: Array<{
    doc_type: string;
    expires_at: string | null;
    days_to_expiry: number | null;
  }>;
}

export interface TimelineItem {
  kind:
    | "booking"
    | "service"
    | "part_check"
    | "document"
    | "warranty"
    | "declined_work"
    | "tradein";
  title: string;
  detail: string;
  date: string;
  date_to: string | null;
  status: string;
  action: string | null;
}

export interface Offer {
  id: string;
  title: string;
  reason: string;
  price: number;
  category: string;
  score: number;
  fit_at: string;
}

export interface TradeIn {
  open: boolean;
  hold_reason: string | null;
  value_low: number;
  value_high: number;
  loan_payoff: number;
  equity_low: number;
  equity_high: number;
  source: string;
  odometer_km: number;
  years_owned: number;
  note: string;
}

export interface PartHealth {
  part: string;
  label: string;
  status: "good" | "watch" | "due";
  percent_used: number;
  km_remaining: number;
  expected_life_km: number;
  last_measured_odometer_km: number;
  last_measured_date: string | null;
  estimated_due: { from: string; to: string } | null;
  position: { x: number; y: number };
  action: string | null;
}

export const journey = {
  home: () => request<JourneyHome>("/api/v1/journey/home"),
  timeline: (months = 12) =>
    request<{ months: number; items: TimelineItem[] }>(
      `/api/v1/journey/timeline?months=${months}`
    ),
  offers: () =>
    request<{ offers: Offer[]; held: boolean; hold_reason: string | null }>(
      "/api/v1/journey/offers"
    ),
  warranty: () => request<WarrantyStatus>("/api/v1/journey/warranty"),
  tradein: () => request<TradeIn>("/api/v1/journey/tradein"),
  partHealth: () =>
    request<{ vehicle: JourneyVehicle; parts: PartHealth[] }>("/api/v1/journey/part-health"),
};

// --- Insights: driving wear (F12) and weather care (F16) ----------------

export interface WeatherTip {
  type: string;
  title: string;
  detail: string;
}

export const insights = {
  wearForecast: () =>
    request<{ odometer_km?: number; wear?: Record<string, unknown>; error?: string }>(
      "/api/v1/insights/wear-forecast"
    ),
  weatherTips: () =>
    request<{ recommendations: WeatherTip[] }>("/api/v1/insights/weather-tips"),
};

// --- Staff --------------------------------------------------------------

export interface Customer {
  id: string;
  owner_account_id: string;
  full_name: string;
  email: string;
  phone?: string | null;
  preferred_channel: string;
  preferred_language?: string;
  vehicle_count?: number;
}

export interface CustomerVehicle {
  id: string;
  vin: string;
  reg_number: string | null;
  ownership_stage: string | null;
}

export interface OutboxItem {
  id: string;
  customer_id: string;
  channel: string;
  content: string;
  status: string;
  created_at: string;
}

export const staff = {
  listCustomers: (skip = 0, limit = 50) =>
    request<Customer[]>(`/api/v1/staff/customers/?skip=${skip}&limit=${limit}`, "staff"),
  getCustomer: (id: string) =>
    request<Customer & { vehicles: CustomerVehicle[] }>(`/api/v1/staff/customers/${id}`, "staff"),
  listCases: () => request<CaseItem[]>("/api/v1/cases/staff", "staff"),
  updateCase: (caseId: string, status: string, notes?: string) =>
    request<CaseItem>(`/api/v1/cases/staff/${caseId}`, "staff", {
      method: "PATCH",
      body: JSON.stringify({ status, notes }),
    }),
  outbox: (status = "queued") =>
    request<OutboxItem[]>(`/api/v1/ai/outbox?status=${status}`, "staff"),
  markSent: (outboxId: string) =>
    request<{ id: string; status: string }>(`/api/v1/ai/outbox/${outboxId}/mark-sent`, "staff", {
      method: "POST",
    }),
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
  serviceSummary: () =>
    request<{ repair_orders_by_status: Record<string, number> }>(
      "/api/v1/analytics/service-summary",
      "staff"
    ),
};
