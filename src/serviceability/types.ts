export type ServiceabilityResult =
  | ServiceabilityPass
  | ServiceabilityFail;

export interface ServiceabilityPass {
  serviceable:      true;
  latency_ms:       number;
  origin:           PincodeInfo;
  destination:      PincodeInfo;
  legs: {
    pickup:   PickupLeg;
    mid_mile: MidMileLeg;
    delivery: DeliveryLeg;
  };
  candidate_triple: CandidateTriple;
}

export interface ServiceabilityFail {
  serviceable: false;
  reason:      FailReason;
  failed_leg:  "pickup" | "mid_mile" | "delivery";
  latency_ms:  number;
  diagnostic:  Record<string, unknown>;
}

export type FailReason =
  | "INVALID_PINCODE"
  | "NO_PICKUP"
  | "NO_LANE"
  | "LANE_SUSPENDED"
  | "NO_SCHEDULE"
  | "NO_DELIVERY";

export interface PincodeInfo {
  pincode:    string;
  city:       string;
  district:   string;
  state:      string;
  is_metro?:  boolean;
}

export interface PickupLeg {
  status: "OK";
  apps:   string[];
  count:  number;
}

export interface MidMileLeg {
  status:     "OK";
  dispatches: DispatchOption[];
  count:      number;
}

export interface DeliveryLeg {
  status:   "OK";
  partners: DeliveryOption[];
  count:    number;
  is_metro: boolean;
}

export interface DispatchOption {
  schedule_id:   string;   // Used by Orchestrator for Allocation DB lookup
  uap_lane_id:   string;
  uap_name:      string;
  uap_type:      "BUS" | "RAIL";
  dispatch_time: string;   // HH:MM
  cutoff_time:   string;   // HH:MM
  capacity:      number;   // daily_capacity from uap_lane
}

export interface DeliveryOption {
  dp_id: string;
  type:  "DP" | "APP";
}

export interface CandidateTriple {
  pickup_apps:         string[];          // APP IDs
  eligible_dispatches: string[];          // schedule_ids for Orchestrator
  delivery_partners:   DeliveryOption[];  // DP/APP options for last mile
}
