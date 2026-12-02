// End-to-end tests for the API's business rules, run against a live server:
//   npm run dev            (in one terminal)
//   npm test               (in another; BASE_URL defaults to http://localhost:3000)
// Each run uses fresh order numbers, so it does not depend on or disturb seed data.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const run = Date.now().toString(36).toUpperCase();
let counter = 0;

async function call(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

function newRequest(overrides = {}) {
  counter += 1;
  return {
    customerName: "Test Customer",
    customerEmail: "test.customer@example.com",
    orderNumber: `T-${run}-${counter}`,
    itemSku: "SKU-TEST",
    itemName: "Test item",
    quantity: 1,
    reason: "damaged",
    ...overrides,
  };
}

async function create(overrides) {
  const res = await call("POST", "/returns", newRequest(overrides));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const move = (ref, body) => call("POST", `/returns/${ref}/transitions`, body);

function assertError(res, status, code) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, "string");
}

describe("raising requests", () => {
  test("generates a unique human-readable reference", async () => {
    const a = await create();
    const b = await create();
    assert.match(a.reference, /^RD-\d{6}$/);
    assert.notEqual(a.reference, b.reference);
    assert.equal(a.status, "open");
  });

  test("ignores a client-supplied reference", async () => {
    const res = await call("POST", "/returns", { ...newRequest(), reference: "RD-HACKED" });
    assertError(res, 422, "VALIDATION_FAILED");
  });

  test("rejects invalid payloads with field errors", async () => {
    const res = await call("POST", "/returns", { customerEmail: "nope", quantity: 0, reason: "bored" });
    assertError(res, 422, "VALIDATION_FAILED");
    const fields = res.body.error.details.map((d) => d.field);
    for (const f of ["customerName", "customerEmail", "orderNumber", "quantity", "reason"]) assert.ok(fields.includes(f), f);
  });

  test("rejects malformed JSON with 400", async () => {
    assertError(await call("POST", "/returns", "{not json"), 400, "INVALID_JSON");
  });
});

describe("rule 1: status flow", () => {
  test("allows the happy path open → in_review → approved → completed", async () => {
    const r = await create();
    assert.equal((await move(r.reference, { status: "in_review" })).status, 200);
    assert.equal((await move(r.reference, { status: "approved", resolution: "replacement" })).status, 200);
    const done = await move(r.reference, { status: "completed" });
    assert.equal(done.status, 200);
    assert.equal(done.body.data.status, "completed");
    assert.deepEqual(done.body.data.history.map((h) => h.to), ["open", "in_review", "approved", "completed"]);
  });

  test("refuses skipping steps", async () => {
    const r = await create();
    assertError(await move(r.reference, { status: "completed" }), 409, "ILLEGAL_TRANSITION");
    assertError(await move(r.reference, { status: "approved", resolution: "replacement" }), 409, "ILLEGAL_TRANSITION");
    assertError(await move(r.reference, { status: "rejected" }), 409, "ILLEGAL_TRANSITION");
  });

  test("treats rejected and completed as final", async () => {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    await move(r.reference, { status: "rejected" });
    for (const status of ["open", "in_review", "approved", "completed"]) {
      const res = await move(r.reference, status === "approved" ? { status, resolution: "replacement" } : { status });
      assertError(res, 409, "ILLEGAL_TRANSITION");
    }
  });

  test("rejects unknown statuses", async () => {
    const r = await create();
    assertError(await move(r.reference, { status: "archived" }), 422, "VALIDATION_FAILED");
  });
});

describe("rule 2: approval needs a resolution", () => {
  async function inReview() {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    return r.reference;
  }

  test("refuses approval without a resolution", async () => {
    assertError(await move(await inReview(), { status: "approved" }), 422, "VALIDATION_FAILED");
  });

  test("refuses a refund without a positive amount", async () => {
    const ref = await inReview();
    assertError(await move(ref, { status: "approved", resolution: "refund" }), 422, "VALIDATION_FAILED");
    assertError(await move(ref, { status: "approved", resolution: "refund", refundAmount: 0 }), 422, "VALIDATION_FAILED");
    assertError(await move(ref, { status: "approved", resolution: "refund", refundAmount: -5 }), 422, "VALIDATION_FAILED");
  });

  test("refuses a refund amount on a non-refund resolution", async () => {
    const ref = await inReview();
    assertError(await move(ref, { status: "approved", resolution: "store_credit", refundAmount: 100 }), 422, "VALIDATION_FAILED");
  });

  test("records a refund with its amount", async () => {
    const res = await move(await inReview(), { status: "approved", resolution: "refund", refundAmount: "1499.50" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.resolution, "refund");
    assert.equal(res.body.data.refundAmount, "1499.50");
  });
});

describe("rule 3: one live request per order item", () => {
  test("refuses a second live request, case-insensitively", async () => {
    const r = await create();
    const dup = await call("POST", "/returns", newRequest({ orderNumber: r.orderNumber.toLowerCase(), itemSku: "sku-test" }));
    assertError(dup, 409, "DUPLICATE_LIVE_REQUEST");
    assert.equal(dup.body.error.details.existingReference, r.reference);
  });

  test("allows a different item on the same order", async () => {
    const r = await create();
    const other = await call("POST", "/returns", newRequest({ orderNumber: r.orderNumber, itemSku: "SKU-OTHER" }));
    assert.equal(other.status, 201);
  });

  test("allows a new request once the earlier one is closed out", async () => {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    await move(r.reference, { status: "rejected" });
    const again = await call("POST", "/returns", newRequest({ orderNumber: r.orderNumber }));
    assert.equal(again.status, 201);
  });

  test("refuses editing a request into a duplicate", async () => {
    const a = await create();
    const b = await create();
    const res = await call("PATCH", `/returns/${b.reference}`, { orderNumber: a.orderNumber });
    assertError(res, 409, "DUPLICATE_LIVE_REQUEST");
  });

  test("holds under concurrent creates", async () => {
    const body = newRequest();
    const results = await Promise.all(Array.from({ length: 5 }, () => call("POST", "/returns", body)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    for (const r of results.filter((r) => r.status !== 201)) assertError(r, 409, "DUPLICATE_LIVE_REQUEST");
  });
});

describe("rule 4: locked once decided", () => {
  test("allows edits while open or in review", async () => {
    const r = await create();
    assert.equal((await call("PATCH", `/returns/${r.reference}`, { quantity: 2 })).status, 200);
    await move(r.reference, { status: "in_review" });
    const res = await call("PATCH", `/returns/${r.reference}`, { customerName: "Corrected Name" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.customerName, "Corrected Name");
  });

  test("refuses edits once approved, rejected or completed, but still accepts notes", async () => {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    await move(r.reference, { status: "approved", resolution: "store_credit" });
    assertError(await call("PATCH", `/returns/${r.reference}`, { quantity: 3 }), 409, "REQUEST_LOCKED");
    await move(r.reference, { status: "completed" });
    assertError(await call("PATCH", `/returns/${r.reference}`, { customerName: "X" }), 409, "REQUEST_LOCKED");
    const note = await call("POST", `/returns/${r.reference}/notes`, { author: "Tester", body: "Still possible" });
    assert.equal(note.status, 201);
  });
});

describe("notes", () => {
  test("are returned in order and cannot be edited or deleted", async () => {
    const r = await create();
    for (const body of ["first", "second", "third"]) {
      assert.equal((await call("POST", `/returns/${r.reference}/notes`, { author: "Tester", body })).status, 201);
    }
    const detail = await call("GET", `/returns/${r.reference}`);
    assert.deepEqual(detail.body.data.notes.map((n) => n.body), ["first", "second", "third"]);
    assertError(await call("PATCH", `/returns/${r.reference}/notes`, { body: "x" }), 405, "METHOD_NOT_ALLOWED");
    assertError(await call("DELETE", `/returns/${r.reference}/notes`), 405, "METHOD_NOT_ALLOWED");
  });
});

describe("rule 5: removal", () => {
  test("soft-deletes open requests: gone from list and fetch", async () => {
    const r = await create();
    assert.equal((await call("DELETE", `/returns/${r.reference}`)).status, 204);
    assertError(await call("GET", `/returns/${r.reference}`), 404, "NOT_FOUND");
    const list = await call("GET", `/returns?q=${r.reference}`);
    assert.equal(list.body.meta.total, 0);
    assertError(await call("DELETE", `/returns/${r.reference}`), 404, "NOT_FOUND");
  });

  test("allows removing rejected requests", async () => {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    await move(r.reference, { status: "rejected" });
    assert.equal((await call("DELETE", `/returns/${r.reference}`)).status, 204);
  });

  test("refuses removing in-review, approved or completed requests", async () => {
    const r = await create();
    await move(r.reference, { status: "in_review" });
    assertError(await call("DELETE", `/returns/${r.reference}`), 409, "NOT_REMOVABLE");
    await move(r.reference, { status: "approved", resolution: "replacement" });
    assertError(await call("DELETE", `/returns/${r.reference}`), 409, "NOT_REMOVABLE");
    await move(r.reference, { status: "completed" });
    assertError(await call("DELETE", `/returns/${r.reference}`), 409, "NOT_REMOVABLE");
  });
});

describe("listing", () => {
  test("combines search, filters, sort and paging on the server", async () => {
    const order = `T-${run}-LIST`;
    for (const [i, sku] of ["A", "B", "C"].entries()) {
      await create({ orderNumber: order, itemSku: `SKU-${sku}`, customerName: `Lister ${sku}`, reason: i === 2 ? "size_issue" : "damaged" });
    }
    const res = await call("GET", `/returns?q=${order}&reason=damaged&status=open&sort=customerName&order=desc&pageSize=1&page=2`);
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 2);
    assert.equal(res.body.meta.totalPages, 2);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].customerName, "Lister A");
  });

  test("rejects invalid query parameters with 400", async () => {
    assertError(await call("GET", "/returns?status=lost"), 400, "INVALID_QUERY");
    assertError(await call("GET", "/returns?sort=password"), 400, "INVALID_QUERY");
    assertError(await call("GET", "/returns?pageSize=1000"), 400, "INVALID_QUERY");
  });

  test("treats search wildcards literally", async () => {
    const res = await call("GET", `/returns?q=${encodeURIComponent("%_")}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 0);
  });
});

describe("errors", () => {
  test("unknown requests and endpoints are JSON 404s", async () => {
    assertError(await call("GET", "/returns/RD-999999"), 404, "NOT_FOUND");
    assertError(await call("GET", "/nothing-here"), 404, "NOT_FOUND");
  });
});
