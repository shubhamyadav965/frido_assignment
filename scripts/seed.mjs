// Resets ReturnDesk data and loads a deterministic demo desk:
// 36 requests covering every status and every reason, notes on many of them,
// a status history that matches each request's lifecycle, and one removed request.
// Safe to run repeatedly. Run `npm run db:migrate` first.
import pg from "pg";

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const customers = [
  ["Aarav Sharma", "aarav.sharma@example.com", "+91 98200 11001"],
  ["Priya Nair", "priya.nair@example.com", "+91 98200 11002"],
  ["Rohan Mehta", "rohan.mehta@example.com", null],
  ["Ananya Iyer", "ananya.iyer@example.com", "+91 98200 11004"],
  ["Kabir Singh", "kabir.singh@example.com", "+91 98200 11005"],
  ["Meera Joshi", "meera.joshi@example.com", null],
  ["Vikram Rao", "vikram.rao@example.com", "+91 98200 11007"],
  ["Isha Kapoor", "isha.kapoor@example.com", "+91 98200 11008"],
  ["Arjun Desai", "arjun.desai@example.com", null],
  ["Sara Thomas", "sara.thomas@example.com", "+91 98200 11010"],
  ["Dev Malhotra", "dev.malhotra@example.com", "+91 98200 11011"],
  ["Nisha Verma", "nisha.verma@example.com", "+91 98200 11012"],
];

const products = [
  ["CUSH-ORTHO-01", "Orthopedic Seat Cushion", 2499],
  ["PILLOW-MEM-02", "Memory Foam Pillow", 1899],
  ["INSOLE-ARCH-03", "Arch Support Insoles", 999],
  ["BACK-REST-04", "Lumbar Back Rest", 2999],
  ["SOCK-COMP-05", "Compression Socks (Pair)", 599],
  ["MAT-YOGA-06", "Yoga Mat 6mm", 1499],
  ["SLIP-COMF-07", "Comfort Slippers", 1299],
];

const reasons = ["damaged", "wrong_item", "size_issue", "not_as_described", "changed_mind"];
const resolutions = ["refund", "replacement", "store_credit"];
const descriptions = {
  damaged: "Arrived with a torn cover and visible stains.",
  wrong_item: "Received a different variant from the one ordered.",
  size_issue: "Too small, customer would like a larger size.",
  not_as_described: "Firmness is very different from the product page.",
  changed_mind: "Customer no longer needs the item; packaging unopened.",
};
const noteBodies = [
  "Customer sent photos over email, damage is clearly visible.",
  "Called the customer, confirmed pickup address.",
  "Checked warehouse dispatch log, item was packed correctly.",
  "Pickup scheduled with courier for tomorrow.",
  "Customer prefers store credit if a refund takes long.",
  "Escalated to category manager for a second opinion.",
  "Item received at warehouse, inspection passed.",
];
const agents = ["Ritu (Support)", "Sameer (Support)", "Kavya (Lead)"];

const statusPaths = {
  open: ["open"],
  in_review: ["open", "in_review"],
  approved: ["open", "in_review", "approved"],
  rejected: ["open", "in_review", "rejected"],
  completed: ["open", "in_review", "approved", "completed"],
};
// 36 requests: 8 open, 7 of each other status.
const statusPlan = [
  ...Array(8).fill("open"),
  ...Array(7).fill("in_review"),
  ...Array(7).fill("approved"),
  ...Array(7).fill("rejected"),
  ...Array(7).fill("completed"),
];

const HOUR = 3600_000;
const now = Date.now();

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  await client.query("BEGIN");
  await client.query("TRUNCATE request_notes, status_changes, return_requests RESTART IDENTITY");
  await client.query("ALTER SEQUENCE return_reference_seq RESTART WITH 1");

  // Interleave statuses so the newest-first list shows a mix.
  const order = statusPlan.map((s, i) => ({ s, k: (i * 7) % statusPlan.length })).sort((a, b) => a.k - b.k);

  for (let i = 0; i < order.length; i++) {
    const status = order[i].s;
    const [name, email, phone] = customers[i % customers.length];
    const [sku, itemName, price] = products[i % products.length];
    const reason = reasons[i % reasons.length];
    const quantity = (i % 3) + 1;
    const orderNumber = `ORD-${10200 + i}`;
    const decided = status === "approved" || status === "completed";
    const resolution = decided ? resolutions[i % resolutions.length] : null;
    const refundAmount = resolution === "refund" ? (price * quantity).toFixed(2) : null;

    // Oldest first, a few hours apart, so references increase with age.
    const createdAt = new Date(now - (order.length - i) * 18 * HOUR);
    const path = statusPaths[status];
    const lastChange = new Date(createdAt.getTime() + (path.length - 1) * 5 * HOUR);

    const { rows } = await client.query(
      `INSERT INTO return_requests
         (customer_name, customer_email, customer_phone, order_number, item_sku, item_name,
          quantity, reason, description, status, resolution, refund_amount, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id`,
      [name, email, phone, orderNumber, sku, itemName, quantity, reason, descriptions[reason],
       status, resolution, refundAmount, createdAt, lastChange],
    );
    const id = rows[0].id;

    for (let step = 0; step < path.length; step++) {
      await client.query(
        "INSERT INTO status_changes (request_id, from_status, to_status, changed_at) VALUES ($1,$2,$3,$4)",
        [id, step === 0 ? null : path[step - 1], path[step], new Date(createdAt.getTime() + step * 5 * HOUR)],
      );
    }

    // Notes on roughly two out of three requests.
    const noteCount = i % 3 === 2 ? 0 : (i % 3) + 1;
    for (let n = 0; n < noteCount; n++) {
      await client.query(
        "INSERT INTO request_notes (request_id, author, body, created_at) VALUES ($1,$2,$3,$4)",
        [id, agents[(i + n) % agents.length], noteBodies[(i + n) % noteBodies.length],
         new Date(createdAt.getTime() + (n + 1) * 2 * HOUR)],
      );
    }
  }

  // Rule 3 in the seed: a rejected request and a newer live one for the same order + item.
  const { rows: [rejected] } = await client.query(
    "SELECT order_number, item_sku, item_name, customer_name, customer_email FROM return_requests WHERE status = 'rejected' ORDER BY id LIMIT 1",
  );
  const { rows: [again] } = await client.query(
    `INSERT INTO return_requests (customer_name, customer_email, order_number, item_sku, item_name, quantity, reason, description)
     VALUES ($1,$2,$3,$4,$5,1,'damaged','Raised again after the first request was rejected; new photos attached.')
     RETURNING id`,
    [rejected.customer_name, rejected.customer_email, rejected.order_number, rejected.item_sku, rejected.item_name],
  );
  await client.query("INSERT INTO status_changes (request_id, to_status) VALUES ($1, 'open')", [again.id]);

  // One removed (soft-deleted) request: hidden from the desk, still in the table.
  await client.query(
    `INSERT INTO return_requests (customer_name, customer_email, order_number, item_sku, item_name, quantity, reason, description, deleted_at)
     VALUES ('Test Customer', 'test@example.com', 'ORD-TEST-1', 'MAT-YOGA-06', 'Yoga Mat 6mm', 1, 'changed_mind', 'Raised by mistake.', now())`,
  );

  await client.query("COMMIT");
  const { rows: summary } = await client.query(
    `SELECT status, count(*)::int AS n FROM return_requests WHERE deleted_at IS NULL GROUP BY status ORDER BY status`,
  );
  console.log("seeded:", Object.fromEntries(summary.map((r) => [r.status, r.n])));
} catch (err) {
  await client.query("ROLLBACK");
  console.error("seed failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
