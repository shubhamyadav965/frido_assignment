"use client";

import { useState, type FormEvent } from "react";
import { api, ApiClientError } from "@/lib/api-client";
import { REASON_LABELS, REASONS } from "@/lib/domain";
import type { ReturnRequest } from "@/lib/types";
import { ErrorBanner, Field } from "./ui";

type Values = {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  orderNumber: string;
  itemSku: string;
  itemName: string;
  quantity: string;
  reason: string;
  description: string;
};

const EMPTY: Values = {
  customerName: "",
  customerEmail: "",
  customerPhone: "",
  orderNumber: "",
  itemSku: "",
  itemName: "",
  quantity: "1",
  reason: "",
  description: "",
};

const fromRequest = (r: ReturnRequest): Values => ({
  customerName: r.customerName,
  customerEmail: r.customerEmail,
  customerPhone: r.customerPhone ?? "",
  orderNumber: r.orderNumber,
  itemSku: r.itemSku,
  itemName: r.itemName,
  quantity: String(r.quantity),
  reason: r.reason,
  description: r.description ?? "",
});

type Props =
  | { mode: "create"; onSaved: (saved: ReturnRequest) => void; onCancel?: () => void }
  | { mode: "edit"; request: ReturnRequest; onSaved: (saved: ReturnRequest) => void; onCancel: () => void };

// Validation lives on the server; this form sends what the user typed and shows
// whatever field errors come back, so the rules are written exactly once.
export function RequestForm(props: Props) {
  const [values, setValues] = useState<Values>(props.mode === "edit" ? fromRequest(props.request) : EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (key: keyof Values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});
    const payload = {
      ...values,
      // Sent as a number when it looks like one; anything else goes through so the server can explain.
      quantity: values.quantity.trim() === "" ? undefined : Number(values.quantity),
      reason: values.reason || undefined,
      customerPhone: values.customerPhone || null,
      description: values.description || null,
    };
    try {
      const { data } =
        props.mode === "create"
          ? await api<{ data: ReturnRequest }>("/api/returns", { method: "POST", json: payload })
          : await api<{ data: ReturnRequest }>(`/api/returns/${props.request.reference}`, { method: "PATCH", json: payload });
      props.onSaved(data);
      if (props.mode === "create") setValues(EMPTY);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFieldErrors(err.fieldErrors);
        setFormError(err.message);
      } else {
        setFormError("Unexpected error. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const input = (key: keyof Values, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input id={key} className="input" value={values[key]} onChange={set(key)} aria-invalid={Boolean(fieldErrors[key])} {...extra} />
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {formError && <ErrorBanner title={props.mode === "create" ? "Could not raise the request" : "Could not save changes"} message={formError} />}

      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold text-slate-900">Customer</legend>
        <Field label="Full name" htmlFor="customerName" error={fieldErrors.customerName}>
          {input("customerName", { autoComplete: "off" })}
        </Field>
        <Field label="Email" htmlFor="customerEmail" error={fieldErrors.customerEmail}>
          {input("customerEmail", { type: "email", autoComplete: "off" })}
        </Field>
        <Field label="Phone (optional)" htmlFor="customerPhone" error={fieldErrors.customerPhone}>
          {input("customerPhone", { type: "tel", autoComplete: "off" })}
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold text-slate-900">Order and item</legend>
        <Field label="Order number" htmlFor="orderNumber" error={fieldErrors.orderNumber} hint="e.g. ORD-10231">
          {input("orderNumber")}
        </Field>
        <Field label="Item SKU" htmlFor="itemSku" error={fieldErrors.itemSku} hint="e.g. CUSH-ORTHO-01">
          {input("itemSku")}
        </Field>
        <Field label="Item name" htmlFor="itemName" error={fieldErrors.itemName}>
          {input("itemName")}
        </Field>
        <Field label="Quantity" htmlFor="quantity" error={fieldErrors.quantity}>
          {input("quantity", { type: "number", min: 1, max: 999, inputMode: "numeric" })}
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-4">
        <legend className="mb-3 text-sm font-semibold text-slate-900">Return</legend>
        <Field label="Reason" htmlFor="reason" error={fieldErrors.reason}>
          <select id="reason" className="input" value={values.reason} onChange={set("reason")} aria-invalid={Boolean(fieldErrors.reason)}>
            <option value="">Choose a reason…</option>
            {REASONS.map((r) => <option key={r} value={r}>{REASON_LABELS[r]}</option>)}
          </select>
        </Field>
        <Field label="Details (optional)" htmlFor="description" error={fieldErrors.description}>
          <textarea id="description" rows={3} className="input" value={values.description} onChange={set("description")} />
        </Field>
      </fieldset>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {props.onCancel && (
          <button type="button" className="btn-secondary" onClick={props.onCancel} disabled={submitting}>Cancel</button>
        )}
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? "Saving…" : props.mode === "create" ? "Raise request" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
