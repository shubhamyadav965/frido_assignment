"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, isAbort } from "@/lib/api-client";
import { REASON_LABELS, REASONS, STATUS_LABELS, STATUSES } from "@/lib/domain";
import type { PageMeta, ReturnSummary } from "@/lib/types";
import { ErrorBanner, formatDate, Spinner, StatusBadge } from "./ui";

const PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 350;

const SORT_OPTIONS = [
  { value: "createdAt:desc", label: "Newest first" },
  { value: "createdAt:asc", label: "Oldest first" },
  { value: "updatedAt:desc", label: "Recently updated" },
  { value: "reference:asc", label: "Reference (A–Z)" },
  { value: "customerName:asc", label: "Customer (A–Z)" },
  { value: "customerName:desc", label: "Customer (Z–A)" },
  { value: "status:asc", label: "Status (lifecycle order)" },
];

// The last settled response, tagged with the request it answers. "Loading" is derived:
// the current request key has no settled response yet.
type ListResult =
  | { key: string; ok: true; data: ReturnSummary[]; meta: PageMeta }
  | { key: string; ok: false; message: string };

export function ReturnsDesk() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();

  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";
  const reason = searchParams.get("reason") ?? "";
  const sort = `${searchParams.get("sort") ?? "createdAt"}:${searchParams.get("order") ?? "desc"}`;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  // The URL is the source of truth for filters, so results are shareable and survive reloads.
  const setParams = useCallback(
    (updates: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(queryString);
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (resetPage) next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [queryString, pathname, router],
  );

  // Debounced search: the input updates instantly, the URL (and so the request) only after a pause.
  const [searchInput, setSearchInput] = useState(q);
  useEffect(() => {
    if (searchInput.trim() === q) return;
    const timer = setTimeout(() => setParams({ q: searchInput.trim() || null }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, q, setParams]);

  const [reloadKey, setReloadKey] = useState(0);
  const requestKey = `${queryString}#${reloadKey}`;
  const [result, setResult] = useState<ListResult | null>(null);
  // Keep showing the last good page (dimmed) while the next one loads.
  const [lastGood, setLastGood] = useState<Extract<ListResult, { ok: true }> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(queryString);
    params.set("pageSize", String(PAGE_SIZE));
    api<{ data: ReturnSummary[]; meta: PageMeta }>(`/api/returns?${params}`, { signal: controller.signal })
      .then((res) => {
        const settled = { key: requestKey, ok: true as const, ...res };
        setResult(settled);
        setLastGood(settled);
      })
      .catch((err) => {
        if (!isAbort(err)) setResult({ key: requestKey, ok: false, message: err.message });
      });
    // Aborting stale requests means a slow earlier response can never overwrite a newer one.
    return () => controller.abort();
  }, [queryString, requestKey]);

  const loading = result?.key !== requestKey;
  const error = !loading && result && !result.ok ? result.message : null;
  const shown = error ? null : lastGood;
  const hasFilters = Boolean(q || status || reason);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Return requests</h1>
          <p className="text-sm text-slate-500">Search, filter and work through the desk.</p>
        </div>
        {loading && <Spinner />}
      </div>

      <div className="card grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto]">
        <div className="sm:col-span-2 lg:col-span-1">
          <label htmlFor="search" className="sr-only">Search</label>
          <input
            id="search"
            type="search"
            className="input"
            placeholder="Search customer, email, order or reference"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <FilterSelect id="status" label="Status" value={status} onChange={(v) => setParams({ status: v || null })}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </FilterSelect>
        <FilterSelect id="reason" label="Reason" value={reason} onChange={(v) => setParams({ reason: v || null })}>
          <option value="">All reasons</option>
          {REASONS.map((r) => <option key={r} value={r}>{REASON_LABELS[r]}</option>)}
        </FilterSelect>
        <FilterSelect
          id="sort"
          label="Sort"
          value={sort}
          onChange={(v) => {
            const [field, order] = v.split(":");
            setParams({ sort: field === "createdAt" && order === "desc" ? null : field, order: field === "createdAt" && order === "desc" ? null : order });
          }}
        >
          {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </FilterSelect>
      </div>

      {error && (
        <ErrorBanner title="Could not load return requests" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      )}

      {loading && !shown && <ListSkeleton />}

      {shown && shown.data.length === 0 && shown.meta.total > 0 && (
        <div className="card flex flex-col items-center gap-2 px-4 py-12 text-center">
          <p className="font-medium">There is nothing on page {page}</p>
          <p className="text-sm text-slate-500">These filters match {shown.meta.total} requests across {shown.meta.totalPages} pages.</p>
          <button type="button" className="btn-secondary mt-2" onClick={() => setParams({ page: null }, false)}>Go to first page</button>
        </div>
      )}

      {shown && shown.meta.total === 0 && (
        <div className="card flex flex-col items-center gap-2 px-4 py-12 text-center">
          <p className="font-medium">{hasFilters ? "No requests match these filters" : "No return requests yet"}</p>
          <p className="text-sm text-slate-500">
            {hasFilters ? "Try a different search term or clear the filters." : "Requests you raise will show up here."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              className="btn-secondary mt-2"
              onClick={() => {
                setSearchInput("");
                setParams({ q: null, status: null, reason: null });
              }}
            >
              Clear filters
            </button>
          ) : (
            <Link href="/returns/new" className="btn-primary mt-2">Raise a request</Link>
          )}
        </div>
      )}

      {shown && shown.data.length > 0 && (
        <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={loading}>
          <ResultsTable rows={shown.data} />
          <ResultsCards rows={shown.data} />
          <Pagination meta={shown.meta} page={page} onPage={(p) => setParams({ page: p > 1 ? String(p) : null }, false)} />
        </div>
      )}
    </div>
  );
}

function FilterSelect({ id, label, value, onChange, children }: { id: string; label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="sr-only">{label}</label>
      <select id={id} className="input lg:w-auto" value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </div>
  );
}

function ResultsTable({ rows }: { rows: ReturnSummary[] }) {
  return (
    <div className="card hidden overflow-hidden md:block">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Reference</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Customer</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Order / item</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Reason</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Raised</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.reference} className="relative hover:bg-slate-50">
              <td className="px-4 py-3 font-mono text-xs font-medium">
                {/* The link covers the whole row so any cell opens the request. */}
                <Link href={`/returns/${r.reference}`} className="after:absolute after:inset-0">{r.reference}</Link>
              </td>
              <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
              <td className="px-4 py-3">
                <div className="font-medium">{r.customerName}</div>
                <div className="text-xs text-slate-500">{r.customerEmail}</div>
              </td>
              <td className="px-4 py-3">
                <div>{r.orderNumber}</div>
                <div className="text-xs text-slate-500">{r.itemName} × {r.quantity}</div>
              </td>
              <td className="px-4 py-3 text-slate-700">{REASON_LABELS[r.reason]}</td>
              <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDate(r.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResultsCards({ rows }: { rows: ReturnSummary[] }) {
  return (
    <ul className="flex flex-col gap-2 md:hidden">
      {rows.map((r) => (
        <li key={r.reference}>
          <Link href={`/returns/${r.reference}`} className="card flex flex-col gap-2 p-3 active:bg-slate-50">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium">{r.reference}</span>
              <StatusBadge status={r.status} />
            </div>
            <div>
              <div className="font-medium">{r.customerName}</div>
              <div className="text-sm text-slate-600">{r.orderNumber} · {r.itemName} × {r.quantity}</div>
            </div>
            <div className="flex justify-between text-xs text-slate-500">
              <span>{REASON_LABELS[r.reason]}</span>
              <span>{formatDate(r.createdAt)}</span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Pagination({ meta, page, onPage }: { meta: PageMeta; page: number; onPage: (p: number) => void }) {
  const from = (meta.page - 1) * meta.pageSize + 1;
  const to = Math.min(meta.page * meta.pageSize, meta.total);
  return (
    <nav aria-label="Pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-slate-600">
        Showing <span className="font-medium">{from}–{to}</span> of <span className="font-medium">{meta.total}</span>
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="text-slate-600">Page {meta.page} of {Math.max(1, meta.totalPages)}</span>
        <button type="button" className="btn-secondary" disabled={page >= meta.totalPages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

export function ListSkeleton() {
  return (
    <div className="card flex flex-col divide-y divide-slate-100" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-4 p-4">
          <div className="h-3 w-20 rounded bg-slate-200" />
          <div className="h-5 w-20 rounded-full bg-slate-200" />
          <div className="h-3 flex-1 rounded bg-slate-200" />
        </div>
      ))}
    </div>
  );
}
