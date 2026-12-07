import request from "./client";
export {
  getOwnerToken,
  setOwnerToken,
  getStaffToken,
  setStaffToken,
  clearTokens,
  ping,
  onServerState,
  getServerState,
  ApiError,
  API_URL,
} from "./client";
export type { ServerState } from "./client";

const post = (path: string, body?: unknown, as: "owner" | "staff" | "none" = "owner") =>
  request<any>(path, as, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });

const patch = (path: string, body: unknown, as: "owner" | "staff" = "owner") =>
  request<any>(path, as, { method: "PATCH", body: JSON.stringify(body) });

/* ========================================================================= *
 * Auth
 * ========================================================================= */

export interface StaffIdentity {
  id: string;
  full_name: string;
  email: string;
  role: string;
  role_label?: string;
  store_id: string | null;
  store_name?: string | null;
  tenant_id: string;
  tenant_name?: string | null;
  store_city?: string | null;
  dealer_group?: string | null;
  /** Where this role starts: advisor_queue, trade_in_leads, call_queue, … */
  landing?: string;
  /** The tabs this role may see, in the order the console shows them. */
  tabs?: string[];
  task_types?: string[];
  capabilities?: string[];
  scope?: string;
}

/**
 * What a sign-in hands back. The refresh token outlives the sign-in token and
 * is what keeps a day-old session working, so it has to be stored too.
 */
export interface Tokens {
  access_token: string;
  refresh_token?: string | null;
}

export const auth = {
  ownerRegister: (data: { full_name: string; email: string; password: string; phone?: string }) =>
    request<Tokens>("/api/v1/auth/owner/register", "none", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  ownerLogin: (email: string, password: string) =>
    request<Tokens>("/api/v1/auth/owner/login", "none", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  staffLogin: (email: string, password: string) =>
    request<Tokens & Partial<StaffIdentity>>("/api/v1/auth/staff/login", "none", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
};

/* ========================================================================= *
 * Owner and vehicles
 * ========================================================================= */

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
  delivery_date: string | null;
  odometer_at_delivery: number;
  estimated_daily_km: number;
  ownership_stage: string;
  warranty_expiry_date: string | null;
  warranty_distance_km: number | null;
  vehicle_model: VehicleModel;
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
  detail: (id: string) => request<VehicleDetail>(`/api/v1/vehicles/${id}`),
  /** Same call as `detail`, kept because several screens were written against it. */
  get: (id: string) => request<VehicleDetail>(`/api/v1/vehicles/${id}`),
};

/* ========================================================================= *
 * Journey — the one source of truth every screen reads
 * ========================================================================= */

/** The single answer to "when is my next service?". Never recompute this. */
export interface ServiceDue {
  due_from: string;
  due_to: string;
  due_km: number;
  limit: "distance" | "time";
  odometer_km: number;
  km_remaining: number;
  days_remaining: number;
  overdue: boolean;
  interval_km: number;
  interval_days: number;
  daily_km: number;
  last_service_date: string | null;
  last_service_km: number;
  due_by_distance: string | null;
  due_by_time: string | null;
  headline: string;
  plain: string[];
  rule_ids: string[];
  booked: BookedVisit | null;
}

export interface BookedVisit {
  appointment_id: string;
  slot_id: string;
  store_id: string | null;
  status: "pending" | "confirmed";
  date: string;
  time: string | null;
  service_type: string;
  leave_by_time: string | null;
  drive_minutes: number | null;
  pickup_drop: boolean;
  benefits: Benefit[];
  days_away: number;
}

export interface HealthCard {
  km_this_week: number;
  road_mix: { highway_pct: number; city_pct: number };
  traffic: string;
  rough_road_pct: number;
  trips_counted: number;
  source: "trips" | "estimate";
  headline: string;
  needs_attention: Array<{
    part: string;
    label: string;
    status: string;
    life_used_pct: number;
    action_label: string | null;
  }>;
  next_service: {
    due_from: string;
    due_to: string;
    km_remaining: number;
    days_remaining: number;
    limit: string;
    booked: boolean;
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
  limited_by: "distance" | "time" | null;
  /** Set once cover has ended: which limit ended it, and the day it did. */
  ended_by?: "distance" | "time" | null;
  ended_on?: string | null;
  /** Why no prices are shown, when none are. */
  plans_held?: "offers_off" | "too_early" | null;
  covered?: string[];
  not_covered?: string[];
  plans?: Array<{ name: string; detail: string; price_from: number }>;
}

export interface JourneyVehicle {
  id: string;
  make: string;
  model: string;
  variant: string | null;
  year: number;
  reg_number: string | null;
  color: string | null;
  odometer_km: number;
}

export interface HomeBanner {
  kind: "recall" | "in_workshop" | "open_complaint";
  priority: number;
  title: string;
  subtitle: string;
  action: string;
  severity?: string;
  recall_id?: string;
  case_id?: string;
}

export interface Renewal {
  id: string;
  doc_type: string;
  label: string;
  expires_at: string;
  days_to_expiry: number;
  status: "expired" | "due_soon";
  verified: boolean;
}

export interface SeasonBanner {
  season: string;
  label: string;
  headline: string;
  tips: Array<{ title: string; body: string; part_key?: string | null }>;
  source: string;
}

export interface JourneyHome {
  today: string;
  stage:
    | "in_workshop"
    | "new_owner"
    | "warranty_ending"
    | "out_of_warranty"
    | "replacement_window"
    | "routine";
  stage_title: string;
  stage_subtitle: string;
  vehicle: JourneyVehicle;
  banners: HomeBanner[];
  recalls: RecallItem[];
  in_workshop: boolean;
  open_complaint: { case_id: string; title: string; status: string } | null;
  service_due: ServiceDue;
  health_card: HealthCard | null;
  health_card_hidden_reason: string | null;
  season_banner: SeasonBanner | null;
  warranty: WarrantyStatus;
  renewals: Renewal[];
  loyalty: { tier: string; points: number };
}

export interface TimelineItem {
  id: string;
  kind:
    | "service"
    | "booking"
    | "part_check"
    | "document"
    | "warranty"
    | "declined_work"
    | "tradein";
  title: string;
  subtitle: string;
  date_from: string;
  date_to: string | null;
  status: string;
  reason: string;
  source: string;
}

export interface PartHealth {
  key: string;
  label: string;
  status: "good" | "watch_soon" | "due";
  status_label: string;
  life_used_pct: number;
  expected_life_km: number | null;
  expected_life_months: number | null;
  limit: "distance" | "time" | null;
  last_measured_km: number | null;
  last_measured_on: string | null;
  reading: number | null;
  unit: string | null;
  estimated_now: number | null;
  check_from: string | null;
  check_to: string | null;
  warranty_covered: boolean;
  action: string | null;
  action_label: string | null;
  x: number;
  y: number;
}

export const journey = {
  home: () => request<JourneyHome>("/api/v1/journey/home"),
  serviceDue: () => request<ServiceDue>("/api/v1/journey/service-due"),
  timeline: (months = 12) =>
    request<{ today: string; months: number; service_due: ServiceDue; items: TimelineItem[] }>(
      `/api/v1/journey/timeline?months=${months}`
    ),
  warranty: () => request<WarrantyStatus>("/api/v1/journey/warranty"),
  partHealth: () =>
    request<{ today: string; vehicle: JourneyVehicle; service_due: ServiceDue; parts: PartHealth[] }>(
      "/api/v1/journey/part-health"
    ),
};

/* ========================================================================= *
 * Offers and trade-in
 * ========================================================================= */

export interface Offer {
  id: string;
  title: string;
  body: string | null;
  reason: string | null;
  price: number | null;
  rule_code: string | null;
  status: string;
  decision_id: string | null;
  created_at: string;
}

export interface OffersResponse {
  offers: Offer[];
  held: boolean;
  hold_reason: string | null;
  rule_ids: string[];
  plain: string[];
  max_live: number;
  as_of: string;
}

export interface TradeIn {
  value_low: number;
  value_high: number;
  loan_payoff: number;
  equity: number;
  equity_low: number;
  equity_high: number;
  source: string;
  valid_until: string | null;
  valuation_stale: boolean;
  odometer_km: number;
  years_owned: number;
  open: boolean;
  proposal_open: boolean;
  held: boolean;
  hold_reason: string | null;
  rule_ids: string[];
  plain: string[];
  snoozed_until: string | null;
  as_of: string;
  note: string;
}

export interface OfferRule {
  id: string;
  rule_code: string;
  signal: string;
  accessory_name: string;
  accessory_sku: string | null;
  price: number | null;
  reason_template: string;
  priority: number;
  active: boolean;
  created_at: string | null;
}

export const offers = {
  list: () => request<OffersResponse>("/api/v1/offers/"),
  accept: (id: string) =>
    post(`/api/v1/offers/${id}/accept`) as Promise<{
      status: string;
      outcome: "added_to_visit" | "order_created";
      appointment_id?: string;
      payment_link?: string;
      offer_id: string;
      title: string;
      price: number | null;
      message: string;
    }>,
  decline: (id: string) => post(`/api/v1/offers/${id}/decline`),
  tradeIn: () => request<TradeIn>("/api/v1/offers/tradein"),
  tradeInInterest: () =>
    post("/api/v1/offers/tradein/interest") as Promise<{
      outcome: string;
      task_id: string;
      message: string;
    }>,
  tradeInNotNow: () =>
    post("/api/v1/offers/tradein/not-now") as Promise<{
      outcome: string;
      snoozed_until: string;
      message: string;
    }>,
  rules: () =>
    request<{ rules: OfferRule[]; signals: string[]; editable_by: string; note: string }>(
      "/api/v1/offers/rules",
      "staff"
    ),
  updateRule: (id: string, data: Partial<OfferRule>) =>
    patch(`/api/v1/offers/rules/${id}`, data, "staff"),
};

/* ========================================================================= *
 * Loyalty and rewards
 * ========================================================================= */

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
  points_last_12_months: number;
  next_tier: string | null;
  next_tier_threshold: number | null;
  next_tier_at: number | null;
  points_to_next_tier: number;
  progress_pct: number;
  tiers: Array<{ tier: string; at: number }>;
  benefits: string[];
  tier_basis: string;
  ledger: LedgerEntry[];
}

export interface RewardItem {
  id: string;
  code: string;
  title: string;
  description: string | null;
  points_cost: number;
  category: string;
  min_tier: string;
  affordable: boolean;
  tier_ok: boolean;
  points_short: number;
  blocked_reason: string | null;
}

export interface Redemption {
  id: string;
  reward_id: string;
  points_spent: number;
  status: string;
  voucher_code: string | null;
  applied_appointment_id: string | null;
  created_at: string;
}

export const loyalty = {
  me: () => request<LoyaltyData>("/api/v1/loyalty/me"),
  ledger: (limit = 100) =>
    request<{
      points_balance: number;
      lifetime_points: number;
      earned: number;
      spent: number;
      count: number;
      entries: LedgerEntry[];
      earn_rules: Array<{ event_type: string; label: string; points: number }>;
    }>(`/api/v1/loyalty/ledger?limit=${limit}`),
  rewards: () =>
    request<{
      tier: string;
      points_balance: number;
      rewards: RewardItem[];
      redemptions: Redemption[];
    }>("/api/v1/loyalty/rewards"),
  redeem: (rewardId: string) => post(`/api/v1/loyalty/rewards/${rewardId}/redeem`),
  benefits: () =>
    request<{
      tier: string;
      benefits: string[];
      all_tiers: Array<{ tier: string; at: number; benefits: string[] }>;
      next_tier: string | null;
      points_to_next_tier: number;
      applies_to: string;
    }>("/api/v1/loyalty/benefits"),
};

/* ========================================================================= *
 * Service booking
 * ========================================================================= */

export interface StoreInfo {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  drive_minutes: number | null;
  maps_url: string;
}

export interface Slot {
  slot_id: string;
  date: string | null;
  time: string | null;
  duration_minutes: number;
}

export interface Benefit {
  code: string;
  label: string;
  value: string;
  tier: string;
}

export interface FittingLine {
  offer_id: string;
  title: string;
  price: number | null;
  reason: string | null;
}

export interface AppointmentDetail {
  id: string;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  service_type: string;
  vehicle: { id: string; label: string; reg_number: string | null; vin: string };
  store: StoreInfo;
  slot: Slot | null;
  appointment_date: string | null;
  slot_time: string | null;
  leave_by_time: string | null;
  drive_minutes: number | null;
  benefits: Benefit[];
  fitting_lines: FittingLine[];
  pickup_drop: boolean;
  notes: string | null;
  can_move: boolean;
  can_cancel: boolean;
}

export interface AppointmentSummary {
  id: string;
  vehicle_id: string;
  appointment_date: string | null;
  slot_time: string | null;
  status: string;
  service_type: string | null;
  service_notes: string | null;
  leave_by_time: string | null;
  drive_minutes: number | null;
  benefits: Benefit[];
  can_move: boolean;
  can_cancel: boolean;
}

export interface ReminderPreview {
  source: "booking" | "proposed";
  appointment_id: string | null;
  vehicle: { id: string; label: string };
  store: StoreInfo;
  slot_date: string | null;
  slot_time: string | null;
  leave_by_time: string | null;
  drive_minutes: number | null;
  maps_url: string;
  benefits: Benefit[];
  body: string;
  allowed: boolean;
  rule_ids: string[];
  plain: string[];
  deferred_until_hour: number | null;
}

export const service = {
  slots: (vehicleId?: string, fromDate?: string, days = 14) => {
    const q = new URLSearchParams();
    if (vehicleId) q.set("vehicle_id", vehicleId);
    if (fromDate) q.set("from_date", fromDate);
    q.set("days", String(days));
    return request<{ store: StoreInfo; from_date: string; days: number; slots: Slot[] }>(
      `/api/v1/service/slots?${q.toString()}`
    );
  },
  book: (data: {
    vehicle_id: string;
    service_type?: string;
    preferred_date: string;
    slot_id?: string;
    notes?: string;
  }) => post("/api/v1/service/book", data) as Promise<AppointmentDetail & { reminders_cancelled: number }>,
  myAppointments: () => request<AppointmentSummary[]>("/api/v1/service/my-appointments"),
  appointment: (id: string) => request<AppointmentDetail>(`/api/v1/service/appointments/${id}`),
  move: (id: string, slotId: string) =>
    patch(`/api/v1/service/appointments/${id}`, { action: "move", slot_id: slotId }) as Promise<AppointmentDetail>,
  cancel: (id: string) =>
    patch(`/api/v1/service/appointments/${id}`, { action: "cancel" }) as Promise<AppointmentDetail>,
  reminderPreview: (vehicleId?: string) =>
    request<ReminderPreview>(
      `/api/v1/service/reminder-preview${vehicleId ? `?vehicle_id=${vehicleId}` : ""}`
    ),
};

/* ========================================================================= *
 * Care — recalls, part health, season, tips, model features
 * ========================================================================= */

export interface RecallItem {
  id: string;
  recall_id: string;
  code: string;
  title: string;
  description: string | null;
  severity: string;
  remedy: string | null;
  status: string;
  issued_date: string | null;
  labour_hours: number | null;
}

export interface CareTip {
  rule_id: string;
  title: string;
  body: string;
  part_key: string | null;
  /** 1 to 5, highest first. */
  urgency: number;
  supersede_key: string;
  action: string | null;
  action_label: string | null;
  part_status: string | null;
}

export interface ForecastDay {
  date: string;
  max_temp_c: number;
  min_temp_c: number;
  rain_mm: number;
  condition: "clear" | "hot" | "very_hot" | "fog" | "light_rain" | "rain" | "heavy_rain";
}

export interface Forecast {
  city: string;
  region: string;
  source: string;
  generated_on: string;
  max_temp_c: number;
  min_temp_c: number;
  rain_total_mm: number;
  rain_days: number;
  heat_spell: boolean;
  heat_spell_from: string | null;
  heavy_rain: boolean;
  note: string;
  days: ForecastDay[];
}

export interface ModelFeatures {
  vehicle_id: string;
  make: string;
  model: string;
  variant: string | null;
  year: number;
  matched: boolean;
  note: string;
  features: Array<{ key: string; title: string; body: string }>;
  how_tos: Array<{ key: string; title: string; steps: string[] }>;
  known_issues: Array<{ key: string; title: string; body: string; part_key: string }>;
}

export const care = {
  recalls: () =>
    request<{
      vehicle_id: string;
      count: number;
      notice: string;
      rule_ids: string[];
      recalls: RecallItem[];
    }>("/api/v1/care/recalls"),
  bookRecall: (vehicleRecallId: string) =>
    post(`/api/v1/care/recalls/${vehicleRecallId}/book`) as Promise<{
      id: string;
      code: string;
      title: string;
      severity: string;
      status: string;
      book: {
        service_type: string;
        reason: string;
        remedy: string | null;
        labour_hours: number | null;
        estimated_minutes: number | null;
        payable: boolean;
        note: string;
      };
    }>,
  partHealth: () =>
    request<{
      as_of: string;
      odometer_km: number;
      note: string;
      vehicle: JourneyVehicle;
      counts: { due: number; watch_soon: number; good: number };
      parts: PartHealth[];
    }>("/api/v1/care/part-health"),
  season: () =>
    request<{
      as_of: string;
      city: string | null;
      banner: SeasonBanner | null;
      forecast: Forecast | null;
    }>("/api/v1/care/season"),
  tips: () =>
    request<{
      tip: CareTip | null;
      held: boolean;
      reason: string;
      rule_ids: string[];
      plain: string[];
      waiting?: number;
    }>("/api/v1/care/tips"),
  features: (vehicleId?: string) =>
    request<ModelFeatures>(
      `/api/v1/care/features${vehicleId ? `?vehicle_id=${vehicleId}` : ""}`
    ),
};

/* ========================================================================= *
 * Documents — the digital glovebox
 * ========================================================================= */

export interface DocumentItem {
  id: string;
  doc_type: string;
  file_name: string | null;
  file_url: string | null;
  expiry_date: string | null;
  is_expired: boolean;
  days_to_expiry: number | null;
  issuer?: string | null;
  doc_number?: string | null;
  verified?: boolean;
  ocr_confidence?: number | null;
}

export const documents = {
  my: () => request<DocumentItem[]>("/api/v1/documents/my"),
  forVehicle: (vehicleId: string) =>
    request<DocumentItem[]>(`/api/v1/documents/vehicle/${vehicleId}`),
  open: (id: string) =>
    request<{
      url: string;
      expires_at: string;
      document_id: string;
      file_name: string | null;
      has_file: boolean;
    }>(`/api/v1/documents/${id}/open`),
  renew: (id: string) =>
    request<{
      document_id: string;
      doc_type: string;
      issuer: string | null;
      doc_number: string | null;
      renewal_url: string;
      expiry_date: string | null;
      days_to_expiry: number | null;
      is_expired: boolean;
      notice_days: number | null;
      reminder_queued: boolean;
      reminder_status: string | null;
    }>(`/api/v1/documents/${id}/renew`),
  confirm: (id: string, data: { doc_number?: string; issuer?: string; expiry_date?: string }) =>
    patch(`/api/v1/documents/${id}`, { ...data, verified: true }),
  // Uploading is deliberately not here: both upload endpoints take multipart
  // with a real file, which this JSON helper cannot send. DocumentsScreen
  // builds the FormData itself with API_URL and the owner token.
  /** Removes the owner's own paper. The backend keeps the audit trail. */
  delete: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/documents/${id}`, "owner", { method: "DELETE" }),
};

/* ========================================================================= *
 * Chat, cases and the hand-off to a person
 * ========================================================================= */

export interface ChatMessage {
  id: string;
  role: "user" | "owner" | "assistant" | "ai" | "staff";
  content: string;
  created_at: string;
  sender_name?: string | null;
  decision_id?: string | null;
  citations?: Array<{ label: string; value: string; source: string }>;
}

export interface Citation {
  label: string;
  value: string;
  source: string;
}

/** Who is holding the thread, when a person has taken it over. */
export interface HeldBy {
  id: string;
  name: string | null;
}

export interface HandoffInfo {
  case_id: string;
  case_type: string;
  case_created: boolean;
  task_id: string | null;
  task_type: string | null;
  assigned_role: string | null;
  priority: string | null;
  reason: string | null;
  summary: string | null;
}

export interface ChatHistory {
  conversation_id: string | null;
  held: boolean;
  held_by: HeldBy | null;
  held_at: string | null;
  messages: ChatMessage[];
}

export interface ChatReply {
  conversation_id: string;
  held: boolean;
  held_by: HeldBy | null;
  held_at: string | null;
  message_id: string;
  /** Null while a person holds the thread: the AI stands down. */
  reply: string | null;
  reply_message_id: string | null;
  decision_id: string;
  intent: string | null;
  tone: "calm" | "upset" | null;
  confidence: number | null;
  citations: Citation[];
  rule_ids: string[];
  why: string[];
  handed_off: boolean;
  handoff: HandoffInfo | null;
  /** Book, Another time, Not now, Talk to a person — chosen by the server. */
  quick_replies: string[];
  created_at: string;
}

export interface HandoffReply {
  conversation_id: string;
  reply: string;
  reply_message_id: string;
  decision_id: string;
  handoff: HandoffInfo;
  why: string[];
  created_at: string;
}

/** One row of the reason log, in the words an owner reads. */
export interface WhyRow {
  id: string;
  decision: string;
  summary: string | null;
  rule_ids: string[];
  plain: string[];
  facts: Record<string, unknown>;
  created_at: string | null;
}

export const chat = {
  send: (message: string) => post("/api/v1/ai/chat", { message }) as Promise<ChatReply>,
  history: (limit = 100) =>
    request<ChatHistory>(`/api/v1/ai/chat/history?limit=${limit}`),
  /** `message` rides along so the owner's own words reach the advisor. */
  handOff: (reason?: string, message?: string) =>
    post("/api/v1/ai/chat/handoff", { reason, message }) as Promise<HandoffReply>,
  why: (decisionId: string) => request<WhyRow>(`/api/v1/ai/chat/why/${decisionId}`),
};

export interface CaseEventItem {
  id: string;
  status: string;
  note: string | null;
  actor_type: string;
  actor_name: string | null;
  created_at: string;
}

export interface CaseItem {
  id: string;
  title: string;
  description: string | null;
  case_type: "complaint" | "handoff" | "question" | string;
  status: "open" | "in_progress" | "resolved" | "closed" | string;
  priority: string;
  customer_id?: string;
  vehicle_id?: string | null;
  conversation_id?: string | null;
  owner_confirmed_at?: string | null;
  resolved_at?: string | null;
  can_confirm?: boolean;
  created_at: string;
  updated_at?: string;
}

/** The visit a case is being fixed at, when there is one. */
export interface CaseAppointment {
  appointment_id: string;
  slot_id: string | null;
  store_id: string | null;
  status: string;
  date: string | null;
  time: string | null;
  service_type: string | null;
  priority_slot?: boolean;
  days_away: number | null;
}

export interface CaseDetail extends CaseItem {
  events: CaseEventItem[];
  appointment: CaseAppointment | null;
  /** "Is it fixed?" — set only while the owner's answer is what closes this. */
  confirm_prompt: string | null;
}

export const cases = {
  myCases: (limit = 20) => request<CaseItem[]>(`/api/v1/cases/my?limit=${limit}`),
  detail: (id: string) => request<CaseDetail>(`/api/v1/cases/${id}`),
  submit: (data: {
    title: string;
    description?: string;
    priority?: string;
    case_type?: string;
    vehicle_id?: string;
    conversation_id?: string;
  }) =>
    post("/api/v1/cases/", data) as Promise<
      CaseItem & { tasks_created: Array<{ id: string; task_type: string; assigned_role: string }> }
    >,
  /** The owner closing their own complaint. The note is optional but the body is not. */
  confirmFixed: (id: string, note?: string) =>
    post(`/api/v1/cases/${id}/confirm`, { note: note ?? null }) as Promise<CaseItem>,
};

/* ========================================================================= *
 * Preferences and privacy
 * ========================================================================= */

export interface Preferences {
  customer_id: string;
  purposes: { offers: boolean; service: boolean; driving_insights: boolean };
  purpose_labels: Record<string, string>;
  channels: { whatsapp: boolean; email: boolean; sms: boolean; push: boolean };
  preferred_channel: string;
  quiet_hours: { start: number; end: number };
  topics: Record<string, boolean>;
  topic_labels: Record<string, string>;
  language: string;
  language_label: string;
  available_languages: Array<{ code: string; label: string; native: string }>;
  address: {
    line: string | null;
    city: string | null;
    latitude: number | null;
    longitude: number | null;
  };
  marketing_consent: boolean;
  service_consent: boolean;
  driving_insights_consent: boolean;
  preferred_language: string;
}

export interface PreferencesUpdate {
  offers_consent?: boolean;
  marketing_consent?: boolean;
  service_consent?: boolean;
  driving_insights_consent?: boolean;
  channels?: Partial<{ whatsapp: boolean; email: boolean; sms: boolean; push: boolean }>;
  preferred_channel?: string;
  quiet_hours_start?: number;
  quiet_hours_end?: number;
  topics?: Record<string, boolean>;
  language?: string;
  address?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
}

export const preferences = {
  get: () => request<Preferences>("/api/v1/preferences/"),
  update: (data: PreferencesUpdate) =>
    patch("/api/v1/preferences/", data) as Promise<
      Preferences & {
        changed: string[];
        ledger_rows_added: number;
        usage_purged: { trips_deleted: number } | null;
      }
    >,
  topics: () =>
    request<{ topics: Record<string, boolean>; labels: Record<string, string>; always_on: string[] }>(
      "/api/v1/preferences/topics"
    ),
  updateTopics: (topics: Record<string, boolean>) =>
    patch("/api/v1/preferences/topics", { topics }),
};

export interface WhyThis {
  decision_id: string;
  title: string;
  decision: string;
  summary: string | null;
  reasons: string[];
  rule_ids: string[];
  facts: Record<string, unknown>;
  created_at: string | null;
  footer: string;
}

export interface DecisionItem {
  id: string;
  decision: string;
  summary: string | null;
  rule_ids: string[];
  plain: string[];
  facts: Record<string, unknown>;
  created_at: string | null;
}

export const privacy = {
  why: (decisionId: string) => request<WhyThis>(`/api/v1/privacy/why/${decisionId}`),
  decisions: (limit = 20) =>
    request<{ decisions: DecisionItem[]; count: number }>(`/api/v1/privacy/decisions?limit=${limit}`),
  messageCount: () =>
    request<{
      month: string;
      total: number;
      by_channel: Record<string, number>;
      sent_last_7_days: number;
      weekly_limit: number;
      weekly_remaining: number;
      note: string;
    }>("/api/v1/privacy/message-count"),
  consentLedger: () =>
    request<{
      entries: Array<{
        id: string;
        purpose: string;
        purpose_label: string;
        channel: string | null;
        granted: boolean;
        source: string;
        notice_version: string;
        created_at: string;
      }>;
      count: number;
      append_only: boolean;
    }>("/api/v1/privacy/consent-ledger"),
  deleteMyData: () =>
    post("/api/v1/privacy/delete-my-data", { confirm: "DELETE" }) as Promise<{
      status: string;
      deleted: Record<string, number>;
      anonymised: Record<string, unknown>;
      kept: Array<{ what: string; label: string; why: string }>;
      message: string;
    }>,
  exportAll: () => request<Record<string, unknown>>("/api/v1/privacy/export"),
};

/* ========================================================================= *
 * Trips — driving insights, consent-gated
 * ========================================================================= */

export interface TripCard {
  id: string;
  vehicle_id: string;
  started_at: string;
  ended_at: string | null;
  distance_km: number;
  duration_min: number;
  slow_traffic_min: number;
  road_mix: { highway_pct: number; city_pct: number; rough_pct: number };
  highway_ratio: number;
  rough_score: number;
  hard_braking_events: number;
  start_label: string | null;
  end_label: string | null;
  polyline: string | null;
  source: string;
}

export interface TripSummary {
  consent: boolean;
  days?: number;
  from?: string;
  to?: string;
  trip_count?: number;
  total_km?: number;
  avg_daily_km?: number;
  driving_minutes?: number;
  slow_traffic_min?: number;
  hard_braking_events?: number;
  road_mix?: { highway_pct: number; city_pct: number; rough_pct: number };
  traffic_intensity?: string | null;
  longest_trip_km?: number;
  message?: string;
}

export type DriveProfile = "highway" | "city_stop_go" | "rough_road" | "mixed";

export const trips = {
  list: (limit = 50) =>
    request<{ consent: boolean; trips: TripCard[]; count: number; message?: string }>(
      `/api/v1/trips/?limit=${limit}`
    ),
  detail: (id: string) =>
    request<{ consent: boolean; trip: TripCard | null; message?: string }>(`/api/v1/trips/${id}`),
  summary: (days = 7) => request<TripSummary>(`/api/v1/trips/summary?days=${days}`),
  simulate: (profile: DriveProfile, days = 7) =>
    post("/api/v1/trips/simulate", { profile, days }) as Promise<{
      profile: string;
      days: number;
      trips_created: number;
      total_km: number;
      avg_daily_km: number;
      per_day: Array<{ date: string; km: number; driving_minutes: number; trips: number }>;
      twin_before: Record<string, unknown>;
      twin_after: Record<string, unknown>;
      decision_id: string;
      note: string;
    }>,
  setConsent: (granted: boolean) =>
    post("/api/v1/trips/consent", { granted }) as Promise<{
      consent: boolean;
      purged: { trips_deleted: number } | null;
      message: string;
    }>,
  registerPushToken: (token: string, platform = "android") =>
    post("/api/v1/trips/push-token", { token, platform }),
};

/* ========================================================================= *
 * Insights (legacy endpoints the app already uses)
 * ========================================================================= */

export interface WeatherTip {
  title: string;
  body: string;
  severity?: string;
}

export const insights = {
  wearForecast: () => request<any>("/api/v1/insights/wear-forecast"),
  weatherTips: () => request<{ tips: WeatherTip[] } | WeatherTip[]>("/api/v1/insights/weather-tips"),
};

/* ========================================================================= *
 * Staff console
 * ========================================================================= */

export interface Customer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  store_name?: string | null;
  churn_risk_score?: number;
  loyalty_tier?: string;
  vehicle_label?: string | null;
}

export interface CustomerVehicle {
  id: string;
  make: string;
  model: string;
  year: number;
  reg_number: string | null;
  vin: string;
}

export interface OutboxItem {
  id: string;
  channel: string;
  content: string;
  status: string;
  created_at: string;
}

export interface StaffTask {
  id: string;
  task_type: "handoff" | "trade_in_lead" | "call" | "alert" | "follow_up";
  title: string;
  summary: string | null;
  reason: string | null;
  priority: string;
  status: string;
  customer_id: string | null;
  /** The server calls the person an owner, not a customer. */
  owner_name?: string | null;
  vehicle_id?: string | null;
  store_name?: string | null;
  case_id?: string | null;
  conversation_id?: string | null;
  assigned_to_id?: string | null;
  assigned_role?: string | null;
  outcome?: string | null;
  payload?: Record<string, unknown>;
  due_at: string | null;
  snooze_until: string | null;
  created_at: string;
  updated_at?: string;
}

export interface RolePermissions {
  landing: string;
  scope: string;
  tabs: string[];
  task_types: string[];
  capabilities: string[];
}

export interface PermissionMatrix {
  role: string;
  matrix: Record<string, RolePermissions>;
}

export interface StaffCounts {
  open_cases: number;
  /** Everything open in scope, against only this person's own queue. */
  tasks_open: number;
  my_open_tasks: number;
  tasks_by_type: Record<string, number>;
  unanswered_handoffs: number;
  customers: number;
  store_id?: string | null;
  scope?: string;
  [k: string]: unknown;
}

export interface ConversationRow {
  id: string;
  customer_id: string;
  owner_name: string | null;
  status: string;
  last_message: string | null;
  message_count: number;
  /** Held means an advisor has the thread and ORKION has stopped replying. */
  held: boolean;
  held_by: { id: string; name: string | null } | null;
  held_at: string | null;
  unread: number;
  case: { id: string; status: string } | null;
  updated_at: string | null;
}

export const staff = {
  me: () => request<StaffIdentity>("/api/v1/staff/me", "staff"),
  counts: () => request<StaffCounts>("/api/v1/staff/counts", "staff"),
  customers: () => request<Customer[] | { customers: Customer[] }>("/api/v1/staff/customers/", "staff"),
  owner360: (customerId: string) => request<any>(`/api/v1/staff/owner360/${customerId}`, "staff"),
  customerDetail: (customerId: string) =>
    request<any>(`/api/v1/staff/customers/${customerId}`, "staff"),
  tasks: (params?: { task_type?: string; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.task_type) q.set("task_type", params.task_type);
    if (params?.status) q.set("status", params.status);
    const qs = q.toString();
    return request<StaffTask[] | { tasks: StaffTask[] }>(
      `/api/v1/staff/tasks${qs ? `?${qs}` : ""}`,
      "staff"
    );
  },
  /** The server takes an action, not a status, and refuses a completion with no outcome. */
  updateTask: (
    id: string,
    data: {
      action: "claim" | "complete" | "snooze" | "release";
      outcome?: string;
      snooze_until?: string;
      note?: string;
    },
  ) =>
    patch(`/api/v1/staff/tasks/${id}`, data, "staff"),
  tradeInLeads: () =>
    request<StaffTask[] | { leads: StaffTask[] }>("/api/v1/staff/trade-in-leads", "staff"),

  // Cases board
  listCases: (status?: string) =>
    request<CaseItem[]>(`/api/v1/cases/staff${status ? `?status=${status}` : ""}`, "staff"),
  updateCase: (caseId: string, status: string, notes?: string) =>
    patch(`/api/v1/cases/staff/${caseId}`, { status, ...(notes ? { notes } : {}) }, "staff"),

  // Conversations and take-over
  conversations: () =>
    request<ConversationRow[] | { conversations: ConversationRow[] }>(
      "/api/v1/ai/conversations",
      "staff"
    ),
  /** The whole thread, oldest first, with who said each line. */
  conversationMessages: (conversationId: string) =>
    request<ChatMessage[]>(`/api/v1/ai/conversations/${conversationId}/messages`, "staff"),
  takeOver: (conversationId: string) =>
    post(`/api/v1/ai/conversations/${conversationId}/take-over`, undefined, "staff"),
  handBack: (conversationId: string) =>
    post(`/api/v1/ai/conversations/${conversationId}/hand-back`, undefined, "staff"),
  replyInThread: (conversationId: string, content: string) =>
    post(`/api/v1/ai/conversations/${conversationId}/reply`, { content }, "staff"),

  // Outbox
  outbox: (status = "queued") =>
    request<OutboxItem[]>(`/api/v1/ai/outbox?status=${status}`, "staff"),
  markSent: (id: string) => post(`/api/v1/ai/outbox/${id}/mark-sent`, undefined, "staff"),
};

/* ========================================================================= *
 * Manager dashboard and measurement
 * ========================================================================= */

export interface KPIs {
  total_customers: number;
  total_vehicles: number;
  high_churn_risk: number;
  open_cases: number;
  outbox_queued: number;
  avg_response_rate: number;
  silent_decisions?: number;
}

export interface ArmMetrics {
  arm: string;
  churn_rate: number;
  lifetime_value: number;
  opt_out_rate: number;
  owners: number;
  [k: string]: unknown;
}

export const analytics = {
  kpis: () => request<KPIs>("/api/v1/analytics/kpis", "staff"),
  churnList: (limit = 20) =>
    request<any[]>(`/api/v1/analytics/churn-list?limit=${limit}`, "staff"),
  serviceSummary: () =>
    request<{ repair_orders_by_status: Record<string, number> }>(
      "/api/v1/analytics/service-summary",
      "staff"
    ),
  dashboard: (month?: string) =>
    request<{
      month: string;
      ai: ArmMetrics;
      holdout: ArmMetrics;
      delta: Record<string, number>;
      frozen?: boolean;
    }>(`/api/v1/analytics/dashboard${month ? `?month=${month}` : ""}`, "staff"),
  report: (month?: string) =>
    request<any>(`/api/v1/analytics/report${month ? `?month=${month}` : ""}`, "staff"),
  // The month is a query parameter, not a body.
  closeMonth: (month: string) =>
    post(`/api/v1/analytics/close-month?month=${encodeURIComponent(month)}`, undefined, "staff"),
  assignHoldout: () => post("/api/v1/analytics/assign-holdout", undefined, "staff"),
};

/* ========================================================================= *
 * Demo panel — the judging controls
 * ========================================================================= */

export interface DemoState {
  tenant_id: string;
  clock: { offset_days: number; effective_date: string; real_date: string };
  counts: {
    owners: number;
    cars: number;
    open_cases: number;
    open_complaints: number;
    live_offers: number;
    queued_messages: number;
    open_recalls: number;
    documents: number;
    simulated_trips: number;
  };
  scenarios: Array<{ key: string; title: string; fired: boolean; last_fired_at: string | null }>;
}

export interface DemoScenario {
  key: string;
  title: string;
  what_it_proves: string;
  steps: string[];
}

export const demo = {
  state: () => request<DemoState>("/api/v1/demo/state", "staff"),
  scenarios: () =>
    request<DemoScenario[] | { scenarios: DemoScenario[] }>("/api/v1/demo/scenarios", "staff"),
  setClock: (body: { offset_days?: number; advance_days?: number }) =>
    post("/api/v1/demo/clock", body, "staff") as Promise<{
      offset_days: number;
      effective_date: string;
    }>,
  dealDelivered: (body: Record<string, unknown>) =>
    post("/api/v1/demo/events/deal-delivered", body, "staff"),
  recallIssued: (body: Record<string, unknown>) =>
    post("/api/v1/demo/events/recall-issued", body, "staff"),
  simulateDrives: (body: { customer_id: string; profile: string; days?: number }) =>
    post("/api/v1/demo/events/simulate-drives", body, "staff"),
  openComplaint: (body: { customer_id: string; title: string; description?: string }) =>
    post("/api/v1/demo/events/open-complaint", body, "staff"),
  expiryScan: () => post("/api/v1/demo/events/expiry-scan", undefined, "staff"),
  reset: () => post("/api/v1/demo/reset", undefined, "staff"),
};

/* ========================================================================= *
 * Admin — bring a seeded database up to the new feature set
 * ========================================================================= */

export const admin = {
  upgradeDemoData: () => post("/api/v1/admin/upgrade-demo-data", undefined, "staff"),
  upgradeStatus: () => request<Record<string, unknown>>("/api/v1/admin/upgrade-status", "staff"),
};
