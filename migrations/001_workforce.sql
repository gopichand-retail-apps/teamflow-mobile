CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE businesses (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE locations (
  business_id uuid NOT NULL REFERENCES businesses(id),
  id uuid NOT NULL,
  name text NOT NULL,
  zone text NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, name)
);

CREATE TABLE memberships (
  business_id uuid NOT NULL REFERENCES businesses(id),
  id uuid NOT NULL,
  handle text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'supervisor', 'staff')),
  password_hash text NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, handle)
);

CREATE TABLE location_grants (
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  location_id uuid NOT NULL,
  PRIMARY KEY (business_id, member_id, location_id),
  FOREIGN KEY (business_id, member_id) REFERENCES memberships,
  FOREIGN KEY (business_id, location_id) REFERENCES locations
);

CREATE TABLE bootstrap_codes (
  digest text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE UNIQUE INDEX bootstrap_single_open ON bootstrap_codes ((true)) WHERE used_at IS NULL;

CREATE TABLE enrollment_codes (
  digest text PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  location_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('supervisor', 'staff')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (business_id, location_id) REFERENCES locations
);

CREATE TABLE sessions (
  digest text PRIMARY KEY,
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (business_id, member_id) REFERENCES memberships
);
CREATE INDEX sessions_member_idx ON sessions (business_id, member_id);

CREATE TABLE shifts (
  business_id uuid NOT NULL,
  id uuid NOT NULL,
  employee_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone text NOT NULL,
  current_revision integer NOT NULL CHECK (current_revision > 0),
  visible_revision integer,
  published_start timestamptz,
  published_end timestamptz,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, employee_id, location_id) REFERENCES location_grants,
  CHECK ((published_start IS NULL AND published_end IS NULL)
    OR (published_start IS NOT NULL AND published_end IS NOT NULL AND published_start < published_end)),
  CONSTRAINT employee_shift_overlap EXCLUDE USING gist (
    business_id WITH =, employee_id WITH =, tstzrange(published_start, published_end, '[)') WITH &&
  ) WHERE (published_start IS NOT NULL)
);
CREATE INDEX shifts_location_idx ON shifts (business_id, location_id, id);
CREATE INDEX shifts_staff_idx ON shifts (business_id, employee_id, id);

CREATE TABLE shift_revisions (
  business_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  status text NOT NULL CHECK (status IN ('draft', 'published', 'cancelled')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (starts_at < ends_at),
  previous_visible integer,
  PRIMARY KEY (business_id, shift_id, revision),
  FOREIGN KEY (business_id, shift_id) REFERENCES shifts,
  FOREIGN KEY (business_id, shift_id, previous_visible) REFERENCES shift_revisions
);

ALTER TABLE shifts
  ADD FOREIGN KEY (business_id, id, current_revision) REFERENCES shift_revisions DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY (business_id, id, visible_revision) REFERENCES shift_revisions DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE command_receipts (
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, member_id, operation_id),
  FOREIGN KEY (business_id, member_id) REFERENCES memberships
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  target_id uuid NOT NULL,
  revision integer,
  correlation_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id, actor_id) REFERENCES memberships
);
CREATE INDEX audit_resource_idx ON audit_events (business_id, target_id, occurred_at);
