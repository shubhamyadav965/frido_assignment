// Shapes returned by the API, shared by the server (which builds them) and the UI.
import type { Reason, Resolution, Status } from "./domain";

export type ReturnSummary = {
  reference: string;
  customerName: string;
  customerEmail: string;
  orderNumber: string;
  itemSku: string;
  itemName: string;
  quantity: number;
  reason: Reason;
  status: Status;
  createdAt: string;
  updatedAt: string;
};

export type ReturnRequest = ReturnSummary & {
  customerPhone: string | null;
  description: string | null;
  resolution: Resolution | null;
  /** Decimal string, e.g. "2499.00", so money never passes through a float. */
  refundAmount: string | null;
  /** Derived from the lifecycle rules so clients never need to re-derive them. */
  allowedTransitions: Status[];
  editable: boolean;
  removable: boolean;
  notes: Note[];
  history: StatusChange[];
};

export type Note = { id: string; author: string; body: string; createdAt: string };
export type StatusChange = { id: string; from: Status | null; to: Status; changedAt: string };

export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number };

export type ApiErrorBody = {
  error: { code: string; message: string; details?: { field: string; message: string }[] | Record<string, unknown> };
};
