-- ReturnDesk initial schema.
-- Business rules that can be expressed declaratively live here as a last line of
-- defence. The API checks them first so it can return precise error messages; the
-- database guarantees them even under concurrent requests or direct SQL access.

CREATE TYPE request_status AS ENUM ('open', 'in_review', 'approved', 'rejected', 'completed');
CREATE TYPE return_reason  AS ENUM ('damaged', 'wrong_item', 'size_issue', 'not_as_described', 'changed_mind');
CREATE TYPE resolution     AS ENUM ('refund', 'replacement', 'store_credit');

-- Human-readable references (RD-000001) come from a sequence, so they are unique,
-- never typed by a user, and never reused even after a request is removed.
CREATE SEQUENCE return_reference_seq START 1;

CREATE TABLE return_requests (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reference       text NOT NULL UNIQUE
                  DEFAULT ('RD-' || lpad(nextval('return_reference_seq')::text, 6, '0')),

  customer_name   text NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 120),
  customer_email  text NOT NULL CHECK (customer_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  customer_phone  text CHECK (customer_phone IS NULL OR length(customer_phone) BETWEEN 6 AND 20),

  order_number    text NOT NULL CHECK (length(order_number) BETWEEN 1 AND 40),
  item_sku        text NOT NULL CHECK (length(item_sku) BETWEEN 1 AND 40),
  item_name       text NOT NULL CHECK (length(btrim(item_name)) BETWEEN 1 AND 200),
  quantity        integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),

  reason          return_reason NOT NULL,
  description     text CHECK (description IS NULL OR length(description) <= 2000),

  status          request_status NOT NULL DEFAULT 'open',
  resolution      resolution,
  refund_amount   numeric(12, 2),

  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,

  -- Rule 2: approved/completed requests carry a resolution; only refunds carry an
  -- amount, and that amount must be positive.
  CONSTRAINT resolution_required_once_approved
    CHECK (status NOT IN ('approved', 'completed') OR resolution IS NOT NULL),
  CONSTRAINT refund_amount_matches_resolution
    CHECK (
      (resolution = 'refund' AND refund_amount IS NOT NULL AND refund_amount > 0)
      OR (resolution IS DISTINCT FROM 'refund' AND refund_amount IS NULL)
    ),
  -- Rule 5: only open or rejected requests can be removed.
  CONSTRAINT removal_only_when_open_or_rejected
    CHECK (deleted_at IS NULL OR status IN ('open', 'rejected'))
);

-- Rule 3: at most one live (not rejected/completed, not removed) request per
-- order + item. A partial unique index makes this race-free.
CREATE UNIQUE INDEX one_live_request_per_order_item
  ON return_requests (order_number, item_sku)
  WHERE status IN ('open', 'in_review', 'approved') AND deleted_at IS NULL;

-- List queries always exclude removed rows, so index only the visible ones.
CREATE INDEX return_requests_status_idx  ON return_requests (status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX return_requests_reason_idx  ON return_requests (reason) WHERE deleted_at IS NULL;
CREATE INDEX return_requests_created_idx ON return_requests (created_at DESC) WHERE deleted_at IS NULL;

-- Trigram indexes make the ILIKE '%term%' search usable on a large desk.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX return_requests_search_trgm_idx ON return_requests
  USING gin ((customer_name || ' ' || customer_email || ' ' || order_number || ' ' || reference) gin_trgm_ops);

CREATE TABLE request_notes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id  bigint NOT NULL REFERENCES return_requests (id) ON DELETE RESTRICT,
  author      text NOT NULL CHECK (length(btrim(author)) BETWEEN 1 AND 80),
  body        text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX request_notes_request_idx ON request_notes (request_id, created_at, id);

-- Audit trail of lifecycle moves, shown on the request timeline.
CREATE TABLE status_changes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id   bigint NOT NULL REFERENCES return_requests (id) ON DELETE RESTRICT,
  from_status  request_status,
  to_status    request_status NOT NULL,
  changed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_changes_request_idx ON status_changes (request_id, changed_at, id);

-- Notes and status history are append-only: reject UPDATE and DELETE outright.
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER request_notes_append_only
  BEFORE UPDATE OR DELETE ON request_notes
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER status_changes_append_only
  BEFORE UPDATE OR DELETE ON status_changes
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Rule 1: enforce the lifecycle in the database as well, so no code path
-- (including a buggy one) can make an illegal jump.
CREATE FUNCTION enforce_status_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'open'      AND NEW.status = 'in_review')
    OR (OLD.status = 'in_review' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved'  AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION 'illegal status transition % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER return_requests_transition_guard
  BEFORE UPDATE ON return_requests
  FOR EACH ROW EXECUTE FUNCTION enforce_status_transition();
