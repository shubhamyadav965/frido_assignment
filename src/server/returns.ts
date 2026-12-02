import "server-only";
import type { PoolClient } from "pg";
import { canTransition, isEditable, isRemovable, STATUS_LABELS, TRANSITIONS, type Status } from "@/lib/domain";
import type { Note, PageMeta, ReturnRequest, ReturnSummary, StatusChange } from "@/lib/types";
import type { CreateRequestInput, ListQuery, NoteInput, SortField, TransitionInput, UpdateRequestInput } from "@/lib/validation";
import { getPool, withTransaction } from "./db";
import { ApiError, notFound } from "./http";

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

const SUMMARY_COLUMNS = `reference, customer_name, customer_email, order_number, item_sku, item_name,
  quantity, reason, status, created_at, updated_at`;
const DETAIL_COLUMNS = `id, ${SUMMARY_COLUMNS}, customer_phone, description, resolution, refund_amount`;

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v as Date).toISOString();

function toSummary(r: Row): ReturnSummary {
  return {
    reference: r.reference as string,
    customerName: r.customer_name as string,
    customerEmail: r.customer_email as string,
    orderNumber: r.order_number as string,
    itemSku: r.item_sku as string,
    itemName: r.item_name as string,
    quantity: r.quantity as number,
    reason: r.reason as ReturnSummary["reason"],
    status: r.status as Status,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function toDetail(r: Row, notes: Note[], history: StatusChange[]): ReturnRequest {
  const status = r.status as Status;
  return {
    ...toSummary(r),
    customerPhone: (r.customer_phone as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    resolution: (r.resolution as ReturnRequest["resolution"]) ?? null,
    refundAmount: (r.refund_amount as string | null) ?? null,
    allowedTransitions: [...TRANSITIONS[status]],
    editable: isEditable(status),
    removable: isRemovable(status),
    notes,
    history,
  };
}

const toNote = (r: Row): Note => ({ id: String(r.id), author: r.author as string, body: r.body as string, createdAt: iso(r.created_at) });

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

// Whitelisted sort columns: user input never reaches the SQL text directly.
const SORT_COLUMNS: Record<SortField, string> = {
  createdAt: "created_at",
  updatedAt: "updated_at",
  reference: "reference",
  customerName: "lower(customer_name)",
  status: "status",
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listReturns(query: ListQuery): Promise<{ data: ReturnSummary[]; meta: PageMeta }> {
  const where = ["deleted_at IS NULL"];
  const params: unknown[] = [];
  const param = (v: unknown) => `$${params.push(v)}`;

  if (query.q) {
    // Same expression as the trigram index, so Postgres can use it.
    where.push(`(customer_name || ' ' || customer_email || ' ' || order_number || ' ' || reference) ILIKE ${param(`%${escapeLike(query.q)}%`)}`);
  }
  if (query.status?.length) where.push(`status = ANY(${param(query.status)}::request_status[])`);
  if (query.reason?.length) where.push(`reason = ANY(${param(query.reason)}::return_reason[])`);

  const whereSql = where.join(" AND ");
  const direction = query.order === "asc" ? "ASC" : "DESC";
  // id as a tie-breaker keeps paging stable when sort values are equal.
  const orderSql = `${SORT_COLUMNS[query.sort]} ${direction}, id ${direction}`;
  const filterParams = [...params];
  const limit = param(query.pageSize);
  const offset = param((query.page - 1) * query.pageSize);

  const pool = getPool();
  const [rows, count] = await Promise.all([
    pool.query(`SELECT ${SUMMARY_COLUMNS} FROM return_requests WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ${limit} OFFSET ${offset}`, params),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM return_requests WHERE ${whereSql}`, filterParams),
  ]);

  const total = count.rows[0].total;
  return {
    data: rows.rows.map(toSummary),
    meta: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
  };
}

async function loadDetail(db: Pick<PoolClient, "query">, row: Row): Promise<ReturnRequest> {
  const [notes, history] = await Promise.all([
    db.query("SELECT id, author, body, created_at FROM request_notes WHERE request_id = $1 ORDER BY created_at, id", [row.id]),
    db.query("SELECT id, from_status, to_status, changed_at FROM status_changes WHERE request_id = $1 ORDER BY changed_at, id", [row.id]),
  ]);
  return toDetail(
    row,
    notes.rows.map(toNote),
    history.rows.map((h) => ({ id: String(h.id), from: h.from_status, to: h.to_status, changedAt: iso(h.changed_at) })),
  );
}

export async function getReturn(reference: string): Promise<ReturnRequest> {
  const pool = getPool();
  const { rows } = await pool.query(`SELECT ${DETAIL_COLUMNS} FROM return_requests WHERE reference = $1 AND deleted_at IS NULL`, [reference]);
  if (!rows[0]) throw notFound(reference);
  return loadDetail(pool, rows[0]);
}

// Locks the row so concurrent transitions / edits on the same request serialise.
async function lockForUpdate(client: PoolClient, reference: string): Promise<Row> {
  const { rows } = await client.query(`SELECT ${DETAIL_COLUMNS} FROM return_requests WHERE reference = $1 AND deleted_at IS NULL FOR UPDATE`, [reference]);
  if (!rows[0]) throw notFound(reference);
  return rows[0];
}

const duplicateLiveRequest = (orderNumber: string, itemSku: string, existing: string) =>
  new ApiError(
    409,
    "DUPLICATE_LIVE_REQUEST",
    `Order ${orderNumber} already has a live return request (${existing}) for item ${itemSku}. It must be rejected or completed before a new one can be raised.`,
    { existingReference: existing },
  );

// Rule 3, checked up front for a helpful message. The partial unique index
// one_live_request_per_order_item still guards against races.
async function assertNoLiveDuplicate(db: Pick<PoolClient, "query">, orderNumber: string, itemSku: string, excludeId?: unknown) {
  const { rows } = await db.query(
    `SELECT reference FROM return_requests
     WHERE order_number = $1 AND item_sku = $2 AND deleted_at IS NULL
       AND status IN ('open', 'in_review', 'approved') AND ($3::bigint IS NULL OR id <> $3)
     LIMIT 1`,
    [orderNumber, itemSku, excludeId ?? null],
  );
  if (rows[0]) throw duplicateLiveRequest(orderNumber, itemSku, rows[0].reference);
}

export async function createReturn(input: CreateRequestInput): Promise<ReturnRequest> {
  return withTransaction(async (client) => {
    await assertNoLiveDuplicate(client, input.orderNumber, input.itemSku);
    const { rows } = await client.query(
      `INSERT INTO return_requests
         (customer_name, customer_email, customer_phone, order_number, item_sku, item_name, quantity, reason, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${DETAIL_COLUMNS}`,
      [input.customerName, input.customerEmail, input.customerPhone ?? null, input.orderNumber, input.itemSku,
       input.itemName, input.quantity, input.reason, input.description || null],
    );
    await client.query("INSERT INTO status_changes (request_id, to_status) VALUES ($1, 'open')", [rows[0].id]);
    return loadDetail(client, rows[0]);
  });
}

const EDITABLE_COLUMNS: Record<keyof UpdateRequestInput, string> = {
  customerName: "customer_name",
  customerEmail: "customer_email",
  customerPhone: "customer_phone",
  orderNumber: "order_number",
  itemSku: "item_sku",
  itemName: "item_name",
  quantity: "quantity",
  reason: "reason",
  description: "description",
};

export async function updateReturn(reference: string, input: UpdateRequestInput): Promise<ReturnRequest> {
  return withTransaction(async (client) => {
    const current = await lockForUpdate(client, reference);
    const status = current.status as Status;
    // Rule 4.
    if (!isEditable(status)) {
      throw new ApiError(
        409,
        "REQUEST_LOCKED",
        `${reference} is ${STATUS_LABELS[status]}, so its customer and item details are locked. Notes can still be added.`,
        { status },
      );
    }

    const orderNumber = input.orderNumber ?? (current.order_number as string);
    const itemSku = input.itemSku ?? (current.item_sku as string);
    if (orderNumber !== current.order_number || itemSku !== current.item_sku) {
      await assertNoLiveDuplicate(client, orderNumber, itemSku, current.id);
    }

    const params: unknown[] = [current.id];
    const sets = (Object.keys(input) as (keyof UpdateRequestInput)[]).map((key) => {
      const value = key === "description" ? input[key] || null : (input[key] ?? null);
      return `${EDITABLE_COLUMNS[key]} = $${params.push(value)}`;
    });
    const { rows } = await client.query(
      `UPDATE return_requests SET ${sets.join(", ")} WHERE id = $1 RETURNING ${DETAIL_COLUMNS}`,
      params,
    );
    return loadDetail(client, rows[0]);
  });
}

export async function transitionReturn(reference: string, input: TransitionInput): Promise<ReturnRequest> {
  return withTransaction(async (client) => {
    const current = await lockForUpdate(client, reference);
    const from = current.status as Status;
    // Rule 1.
    if (!canTransition(from, input.status)) {
      const allowed = TRANSITIONS[from];
      throw new ApiError(
        409,
        "ILLEGAL_TRANSITION",
        allowed.length
          ? `${reference} is ${STATUS_LABELS[from]} and cannot move to ${STATUS_LABELS[input.status]}. Allowed: ${allowed.map((s) => STATUS_LABELS[s]).join(", ")}.`
          : `${reference} is ${STATUS_LABELS[from]}, which is final. It cannot move to ${STATUS_LABELS[input.status]}.`,
        { from, to: input.status, allowed },
      );
    }

    // Rule 2 was validated on the payload; the resolution is only written on approval.
    const { rows } = await client.query(
      input.status === "approved"
        ? `UPDATE return_requests SET status = $2, resolution = $3, refund_amount = $4 WHERE id = $1 RETURNING ${DETAIL_COLUMNS}`
        : `UPDATE return_requests SET status = $2 WHERE id = $1 RETURNING ${DETAIL_COLUMNS}`,
      input.status === "approved"
        ? [current.id, input.status, input.resolution, input.refundAmount ?? null]
        : [current.id, input.status],
    );
    await client.query("INSERT INTO status_changes (request_id, from_status, to_status) VALUES ($1, $2, $3)", [current.id, from, input.status]);
    return loadDetail(client, rows[0]);
  });
}

export async function removeReturn(reference: string): Promise<void> {
  await withTransaction(async (client) => {
    const current = await lockForUpdate(client, reference);
    const status = current.status as Status;
    // Rule 5: soft delete only.
    if (!isRemovable(status)) {
      throw new ApiError(
        409,
        "NOT_REMOVABLE",
        `${reference} is ${STATUS_LABELS[status]}. Only Open or Rejected requests can be removed from the desk.`,
        { status },
      );
    }
    await client.query("UPDATE return_requests SET deleted_at = now() WHERE id = $1", [current.id]);
  });
}

export async function addNote(reference: string, input: NoteInput): Promise<Note> {
  const pool = getPool();
  const { rows } = await pool.query(
    `INSERT INTO request_notes (request_id, author, body)
     SELECT id, $2, $3 FROM return_requests WHERE reference = $1 AND deleted_at IS NULL
     RETURNING id, author, body, created_at`,
    [reference, input.author, input.body],
  );
  if (!rows[0]) throw notFound(reference);
  return toNote(rows[0]);
}
