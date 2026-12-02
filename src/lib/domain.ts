// The ReturnDesk domain: enumerations, labels and the lifecycle rules.
// Pure and dependency-free so both the API and the UI import the same source of truth.

export const STATUSES = ["open", "in_review", "approved", "rejected", "completed"] as const;
export type Status = (typeof STATUSES)[number];

export const REASONS = ["damaged", "wrong_item", "size_issue", "not_as_described", "changed_mind"] as const;
export type Reason = (typeof REASONS)[number];

export const RESOLUTIONS = ["refund", "replacement", "store_credit"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export const STATUS_LABELS: Record<Status, string> = {
  open: "Open",
  in_review: "In Review",
  approved: "Approved",
  rejected: "Rejected",
  completed: "Completed",
};

export const REASON_LABELS: Record<Reason, string> = {
  damaged: "Damaged",
  wrong_item: "Wrong Item",
  size_issue: "Size Issue",
  not_as_described: "Not As Described",
  changed_mind: "Changed Mind",
};

export const RESOLUTION_LABELS: Record<Resolution, string> = {
  refund: "Refund",
  replacement: "Replacement",
  store_credit: "Store Credit",
};

// Rule 1. Mirrored by the enforce_status_transition trigger in the database.
export const TRANSITIONS: Record<Status, readonly Status[]> = {
  open: ["in_review"],
  in_review: ["approved", "rejected"],
  approved: ["completed"],
  rejected: [],
  completed: [],
};

export function canTransition(from: Status, to: Status): boolean {
  return TRANSITIONS[from].includes(to);
}

// Rule 4: once decided, customer and item details are locked.
export function isEditable(status: Status): boolean {
  return status === "open" || status === "in_review";
}

// Rule 5: only open or rejected requests may be taken off the desk.
export function isRemovable(status: Status): boolean {
  return status === "open" || status === "rejected";
}

