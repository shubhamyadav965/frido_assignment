"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiClientError, isAbort } from "@/lib/api-client";
import { REASON_LABELS, RESOLUTION_LABELS, RESOLUTIONS, STATUS_LABELS, type Resolution, type Status } from "@/lib/domain";
import type { Note, ReturnRequest } from "@/lib/types";
import { RequestForm } from "./request-form";
import { ErrorBanner, Field, formatDate, formatMoney, Spinner, StatusBadge } from "./ui";

type LoadResult =
  | { key: string; ok: true; request: ReturnRequest }
  | { key: string; ok: false; message: string; notFound: boolean };

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Unexpected error. Please try again.");

export function RequestDetail() {
  const { reference } = useParams<{ reference: string }>();
  const [reloadKey, setReloadKey] = useState(0);
  const requestKey = `${reference}#${reloadKey}`;
  const [result, setResult] = useState<LoadResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<{ data: ReturnRequest }>(`/api/returns/${encodeURIComponent(reference)}`, { signal: controller.signal })
      .then(({ data }) => setResult({ key: requestKey, ok: true, request: data }))
      .catch((err) => {
        if (isAbort(err)) return;
        setResult({ key: requestKey, ok: false, message: errorMessage(err), notFound: err instanceof ApiClientError && err.status === 404 });
      });
    return () => controller.abort();
  }, [reference, requestKey]);

  if (!result || result.key !== requestKey) return <DetailSkeleton />;
  if (!result.ok) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        {result.notFound ? (
          <div className="card px-4 py-12 text-center">
            <p className="font-medium">Request {reference} was not found</p>
            <p className="text-sm text-slate-500">It may have been removed from the desk, or the reference is wrong.</p>
          </div>
        ) : (
          <ErrorBanner title="Could not load this request" message={result.message} onRetry={() => setReloadKey((k) => k + 1)} />
        )}
      </div>
    );
  }
  return <RequestView key={result.request.reference} initial={result.request} />;
}

function RequestView({ initial }: { initial: ReturnRequest }) {
  const router = useRouter();
  const [request, setRequest] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);
  const [confirming, setConfirming] = useState<"reject" | "remove" | null>(null);

  // Runs an action against the API and always reports a refusal to the user.
  // A ref (not state) guards against a double-click firing the action twice.
  const inFlight = useRef(false);
  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(errorMessage(err));
      // The refusal may mean this page is out of date (e.g. someone else moved the
      // request on): reload it so the offered actions match the real state.
      if (err instanceof ApiClientError && err.status === 409) {
        api<{ data: ReturnRequest }>(`/api/returns/${request.reference}`)
          .then(({ data }) => setRequest(data))
          .catch(() => {});
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
      setConfirming(null);
    }
  }

  const transition = (status: Status) =>
    run(async () => {
      const { data } = await api<{ data: ReturnRequest }>(`/api/returns/${request.reference}/transitions`, { method: "POST", json: { status } });
      setRequest(data);
    });

  const remove = () =>
    run(async () => {
      await api(`/api/returns/${request.reference}`, { method: "DELETE" });
      router.push("/");
    });

  const allowed = new Set(request.allowedTransitions);

  return (
    <div className="flex flex-col gap-5">
      <BackLink />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-semibold">{request.reference}</h1>
            <StatusBadge status={request.status} />
          </div>
          <p className="text-sm text-slate-500">
            Raised {formatDate(request.createdAt)} · Last updated {formatDate(request.updatedAt)}
          </p>
        </div>

        {/* Only the actions the server says are legal right now are offered. */}
        {!editing && (
          <div className="flex flex-wrap gap-2">
            {allowed.has("in_review") && <button className="btn-primary" disabled={busy} onClick={() => transition("in_review")}>Start review</button>}
            {allowed.has("approved") && <button className="btn-primary" disabled={busy || approving} onClick={() => setApproving(true)}>Approve…</button>}
            {allowed.has("rejected") && <button className="btn-danger" disabled={busy} onClick={() => setConfirming("reject")}>Reject</button>}
            {allowed.has("completed") && <button className="btn-primary" disabled={busy} onClick={() => transition("completed")}>Mark completed</button>}
            {request.editable && <button className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}>Edit details</button>}
            {request.removable && <button className="btn-danger" disabled={busy} onClick={() => setConfirming("remove")}>Remove</button>}
          </div>
        )}
      </div>

      {actionError && <ErrorBanner title="The server refused this action" message={actionError} />}

      {confirming && (
        <div role="alertdialog" aria-label="Confirm action" className="card flex flex-col gap-3 border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-rose-900">
            {confirming === "reject"
              ? `Reject ${request.reference}? Rejected is final and cannot be undone.`
              : `Remove ${request.reference} from the desk? It will be hidden but kept on record.`}
          </p>
          <div className="flex gap-2">
            <button className="btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
            <button className="btn-danger" disabled={busy} onClick={confirming === "reject" ? () => transition("rejected") : remove}>
              {busy ? "Working…" : confirming === "reject" ? "Yes, reject" : "Yes, remove"}
            </button>
          </div>
        </div>
      )}

      {approving && (
        <ApprovePanel
          reference={request.reference}
          onCancel={() => setApproving(false)}
          onApproved={(data) => {
            setRequest(data);
            setApproving(false);
            setActionError(null);
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_380px]">
        <section className="card p-4 sm:p-5">
          {editing ? (
            <>
              <h2 className="mb-4 font-semibold">Edit details</h2>
              <RequestForm
                mode="edit"
                request={request}
                onCancel={() => setEditing(false)}
                onSaved={(data) => {
                  setRequest(data);
                  setEditing(false);
                }}
              />
            </>
          ) : (
            <RequestSummary request={request} />
          )}
        </section>

        <Timeline request={request} onNoteAdded={(note) => setRequest((r) => ({ ...r, notes: [...r.notes, note] }))} />
      </div>
    </div>
  );
}

function RequestSummary({ request }: { request: ReturnRequest }) {
  const rows: [string, React.ReactNode][] = [
    ["Customer", request.customerName],
    ["Email", <a key="e" className="underline decoration-slate-300 underline-offset-2" href={`mailto:${request.customerEmail}`}>{request.customerEmail}</a>],
    ["Phone", request.customerPhone ?? "—"],
    ["Order", request.orderNumber],
    ["Item", `${request.itemName} (${request.itemSku})`],
    ["Quantity", request.quantity],
    ["Reason", REASON_LABELS[request.reason]],
    ["Details", request.description || "—"],
    ["Resolution", request.resolution ? RESOLUTION_LABELS[request.resolution] : "Not decided yet"],
  ];
  if (request.refundAmount) rows.push(["Refund amount", formatMoney(request.refundAmount)]);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">Request details</h2>
        {!request.editable && <span className="text-xs text-slate-500">Locked: decided requests cannot be edited</span>}
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[140px_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className="-mt-2 break-words sm:mt-0">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ApprovePanel({ reference, onApproved, onCancel }: { reference: string; onApproved: (r: ReturnRequest) => void; onCancel: () => void }) {
  const [resolution, setResolution] = useState<Resolution | "">("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<ApiClientError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { data } = await api<{ data: ReturnRequest }>(`/api/returns/${reference}/transitions`, {
        method: "POST",
        json: {
          status: "approved",
          resolution: resolution || undefined,
          refundAmount: resolution === "refund" && amount.trim() ? amount.trim() : undefined,
        },
      });
      onApproved(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err : new ApiClientError(0, "UNKNOWN", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="card flex flex-col gap-4 border-violet-200 p-4">
      <div>
        <h2 className="font-semibold">Approve {reference}</h2>
        <p className="text-sm text-slate-500">Choose how the customer will be made whole.</p>
      </div>
      {error && !Object.keys(error.fieldErrors).length && <ErrorBanner title="Could not approve" message={error.message} />}
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-700">Resolution</legend>
        <div className="flex flex-wrap gap-2">
          {RESOLUTIONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm has-checked:border-slate-900 has-checked:bg-slate-900 has-checked:text-white">
              <input type="radio" name="resolution" value={r} className="sr-only" checked={resolution === r} onChange={() => setResolution(r)} />
              {RESOLUTION_LABELS[r]}
            </label>
          ))}
        </div>
        {error?.fieldErrors.resolution && <p className="mt-1 text-xs text-rose-700">{error.fieldErrors.resolution}</p>}
      </fieldset>
      {resolution === "refund" && (
        <div className="max-w-xs">
          <Field label="Refund amount (₹)" htmlFor="refundAmount" error={error?.fieldErrors.refundAmount}>
            <input id="refundAmount" className="input" inputMode="decimal" placeholder="e.g. 1499.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={Boolean(error?.fieldErrors.refundAmount)} />
          </Field>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={submitting}>{submitting ? "Approving…" : "Confirm approval"}</button>
      </div>
    </form>
  );
}

type TimelineEntry =
  | { kind: "note"; at: string; key: string; note: Note }
  | { kind: "status"; at: string; key: string; from: Status | null; to: Status };

function Timeline({ request, onNoteAdded }: { request: ReturnRequest; onNoteAdded: (n: Note) => void }) {
  // Notes and status changes interleaved chronologically (the API returns each list in order).
  const entries: TimelineEntry[] = [
    ...request.notes.map((note): TimelineEntry => ({ kind: "note", at: note.createdAt, key: `n${note.id}`, note })),
    ...request.history.map((h): TimelineEntry => ({ kind: "status", at: h.changedAt, key: `s${h.id}`, from: h.from, to: h.to })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <section className="card flex flex-col gap-4 p-4 sm:p-5">
      <h2 className="font-semibold">
        Activity <span className="text-sm font-normal text-slate-500">· {request.notes.length} {request.notes.length === 1 ? "note" : "notes"}</span>
      </h2>
      <ol className="flex flex-col gap-3">
        {entries.map((e) =>
          e.kind === "note" ? (
            <li key={e.key} className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="mb-1 flex flex-wrap justify-between gap-x-2 text-xs text-slate-500">
                <span className="font-medium text-slate-700">{e.note.author}</span>
                <time dateTime={e.at}>{formatDate(e.at)}</time>
              </div>
              <p className="whitespace-pre-wrap break-words">{e.note.body}</p>
            </li>
          ) : (
            <li key={e.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-slate-500">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              {e.from ? <>Moved from {STATUS_LABELS[e.from]} to <StatusBadge status={e.to} /></> : <>Raised as <StatusBadge status={e.to} /></>}
              <time dateTime={e.at} className="ml-auto">{formatDate(e.at)}</time>
            </li>
          ),
        )}
      </ol>
      <NoteForm reference={request.reference} onAdded={onNoteAdded} />
    </section>
  );
}

function NoteForm({ reference, onAdded }: { reference: string; onAdded: (n: Note) => void }) {
  const [author, setAuthor] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<ApiClientError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { data } = await api<{ data: Note }>(`/api/returns/${reference}/notes`, { method: "POST", json: { author, body } });
      onAdded(data);
      setBody("");
    } catch (err) {
      setError(err instanceof ApiClientError ? err : new ApiClientError(0, "UNKNOWN", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 border-t border-slate-100 pt-4">
      <h3 className="text-sm font-semibold">Add a note</h3>
      {error && !Object.keys(error.fieldErrors).length && <ErrorBanner title="Could not add the note" message={error.message} />}
      <Field label="Your name" htmlFor="noteAuthor" error={error?.fieldErrors.author}>
        <input id="noteAuthor" className="input" value={author} onChange={(e) => setAuthor(e.target.value)} aria-invalid={Boolean(error?.fieldErrors.author)} />
      </Field>
      <Field label="Note" htmlFor="noteBody" error={error?.fieldErrors.body} hint="Notes are permanent and cannot be edited or deleted.">
        <textarea id="noteBody" rows={3} className="input" value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={Boolean(error?.fieldErrors.body)} />
      </Field>
      <button type="submit" className="btn-primary self-end" disabled={submitting}>{submitting ? "Adding…" : "Add note"}</button>
    </form>
  );
}

function BackLink() {
  return (
    <Link href="/" className="self-start text-sm text-slate-600 hover:text-slate-900">
      ← Back to the desk
    </Link>
  );
}

export function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-hidden>
      <Spinner label="Loading request" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_380px]">
        <div className="card h-80 animate-pulse bg-slate-100" />
        <div className="card h-80 animate-pulse bg-slate-100" />
      </div>
    </div>
  );
}
