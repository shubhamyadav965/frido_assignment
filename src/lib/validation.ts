// Request payload schemas. The API validates every input with these; the UI shows
// the field errors the API returns instead of re-implementing the rules.
import { z } from "zod";
import { REASONS, RESOLUTIONS, STATUSES } from "./domain";

const required = { error: (issue: { input: unknown }) => (issue.input === undefined ? "Required" : "Must be text") };
const trimmed = (max: number) => z.string(required).trim().min(1, "Required").max(max, `At most ${max} characters`);
// Order numbers and SKUs are identifiers: normalise case so "ord-1" and "ORD-1"
// count as the same order for the one-live-request rule.
const identifier = (max: number) => trimmed(max).transform((s) => s.toUpperCase());

const requestFields = {
  customerName: trimmed(120),
  customerEmail: z.string(required).trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  customerPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, "Enter a valid phone number")
    .nullish()
    .or(z.literal("").transform(() => null)),
  orderNumber: identifier(40),
  itemSku: identifier(40),
  itemName: trimmed(200),
  quantity: z.number({ error: (i) => (i.input === undefined ? "Required" : "Must be a number") }).int("Must be a whole number").min(1, "At least 1").max(999, "At most 999"),
  reason: z.enum(REASONS, { error: (i) => i.input === undefined ? "Required" : `Must be one of: ${REASONS.join(", ")}` }),
  description: z.string().trim().max(2000, "At most 2000 characters").nullish(),
};

export const createRequestSchema = z.strictObject(requestFields);
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const updateRequestSchema = z
  .strictObject(requestFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");
export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;

// Money: positive, at most two decimal places, accepted as a JSON number or a numeric string.
// Decimal places are checked on the text form: float arithmetic (19.99 * 100) is not exact.
const money = z
  .union([z.number(), z.string().trim()])
  .transform((v) => String(v))
  .refine((s) => /^-?\d+(\.\d+)?$/.test(s), { error: "Must be an amount like 499 or 499.50", abort: true })
  .refine((s) => !/\.\d{3,}$/.test(s), { error: "At most two decimal places", abort: true })
  .transform((s) => Number(s))
  .refine((n) => n > 0, "Refund amount must be greater than zero")
  .refine((n) => n < 1e10, "Amount is too large");

// Rule 2 at the payload level: approving needs a resolution, and a refund amount
// exists exactly when the resolution is a refund.
export const transitionSchema = z
  .strictObject({
    status: z.enum(STATUSES, { error: `Must be one of: ${STATUSES.join(", ")}` }),
    resolution: z.enum(RESOLUTIONS, { error: `Must be one of: ${RESOLUTIONS.join(", ")}` }).optional(),
    refundAmount: money.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status !== "approved") {
      if (v.resolution !== undefined) ctx.addIssue({ code: "custom", path: ["resolution"], message: "A resolution can only be set when approving" });
      if (v.refundAmount !== undefined) ctx.addIssue({ code: "custom", path: ["refundAmount"], message: "A refund amount can only be set when approving" });
      return;
    }
    if (v.resolution === undefined) {
      ctx.addIssue({ code: "custom", path: ["resolution"], message: "Approval needs a resolution: refund, replacement or store_credit" });
    } else if (v.resolution === "refund" && v.refundAmount === undefined) {
      ctx.addIssue({ code: "custom", path: ["refundAmount"], message: "A refund needs a refund amount greater than zero" });
    } else if (v.resolution !== "refund" && v.refundAmount !== undefined) {
      ctx.addIssue({ code: "custom", path: ["refundAmount"], message: "A refund amount can only be recorded when the resolution is refund" });
    }
  });
export type TransitionInput = z.infer<typeof transitionSchema>;

export const noteSchema = z.strictObject({
  author: trimmed(80),
  body: trimmed(2000),
});
export type NoteInput = z.infer<typeof noteSchema>;

export const SORT_FIELDS = ["createdAt", "updatedAt", "reference", "customerName", "status"] as const;
export type SortField = (typeof SORT_FIELDS)[number];

// Comma-separated multi-value filter, e.g. ?status=open,in_review
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(",").map((p) => p.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values, { error: `Must be one of: ${values.join(", ")}` })))
    .optional();

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional().transform((s) => s || undefined),
  status: csvEnum(STATUSES),
  reason: csvEnum(REASONS),
  sort: z.enum(SORT_FIELDS, { error: `Must be one of: ${SORT_FIELDS.join(", ")}` }).default("createdAt"),
  order: z.enum(["asc", "desc"], { error: "Must be asc or desc" }).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
