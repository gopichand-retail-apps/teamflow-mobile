CREATE TABLE time_entries (
  business_id uuid NOT NULL,
  id uuid NOT NULL,
  employee_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone text NOT NULL,
  shift_id uuid,
  shift_revision integer,
  exception_reason text CHECK (length(exception_reason) BETWEEN 3 AND 240),
  version integer NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL,
  start_captured_at timestamptz NOT NULL,
  start_operation_id uuid NOT NULL,
  ended_at timestamptz,
  end_captured_at timestamptz,
  end_operation_id uuid,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, employee_id, location_id) REFERENCES location_grants,
  FOREIGN KEY (business_id, shift_id, shift_revision) REFERENCES shift_revisions,
  CHECK ((shift_id IS NOT NULL AND shift_revision IS NOT NULL AND exception_reason IS NULL)
    OR (shift_id IS NULL AND shift_revision IS NULL AND exception_reason IS NOT NULL)),
  CHECK ((version = 1 AND ended_at IS NULL AND end_captured_at IS NULL AND end_operation_id IS NULL)
    OR (version = 2 AND ended_at > started_at AND ended_at IS NOT NULL
      AND end_captured_at IS NOT NULL AND end_operation_id IS NOT NULL)),
  CONSTRAINT employee_time_overlap EXCLUDE USING gist (
    business_id WITH =, employee_id WITH =, tstzrange(started_at, ended_at, '[)') WITH &&
  )
);
CREATE UNIQUE INDEX time_entries_one_open ON time_entries (business_id, employee_id) WHERE ended_at IS NULL;
CREATE INDEX time_entries_history ON time_entries (business_id, employee_id, started_at DESC, id DESC);
CREATE UNIQUE INDEX time_entries_start_op ON time_entries (business_id, employee_id, start_operation_id);

CREATE TABLE time_observations (
  business_id uuid NOT NULL,
  id uuid NOT NULL,
  employee_id uuid NOT NULL,
  location_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('clock_in', 'clock_out')),
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  entry_id uuid,
  depends_on uuid,
  expected_version integer,
  note text CHECK (length(note) BETWEEN 3 AND 240),
  discrepancy text NOT NULL CHECK (discrepancy IN ('offline', 'skew', 'unpaired', 'reversed', 'stale', 'overlap')),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, employee_id, operation_id),
  FOREIGN KEY (business_id, employee_id, location_id) REFERENCES location_grants,
  CHECK ((kind = 'clock_in' AND entry_id IS NULL AND depends_on IS NULL AND expected_version IS NULL)
    OR (kind = 'clock_out'
      AND ((entry_id IS NOT NULL AND expected_version IS NOT NULL AND depends_on IS NULL)
        OR (entry_id IS NULL AND expected_version IS NULL AND depends_on IS NOT NULL))))
);
CREATE INDEX time_observations_employee ON time_observations (business_id, employee_id, received_at DESC, id DESC);
CREATE INDEX time_observations_location ON time_observations (business_id, location_id, received_at, id);

CREATE TABLE time_observation_decisions (
  business_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  decided_at timestamptz NOT NULL,
  PRIMARY KEY (business_id, observation_id),
  FOREIGN KEY (business_id, observation_id) REFERENCES time_observations,
  FOREIGN KEY (business_id, reviewer_id) REFERENCES memberships
);

ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_observation_decisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY entries_read ON time_entries FOR SELECT TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND current_setting('teamflow.role', true) = 'staff'
);

CREATE POLICY entries_insert ON time_entries FOR INSERT TO teamflow_app WITH CHECK (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND current_setting('teamflow.role', true) = 'staff'
);

CREATE POLICY entries_update ON time_entries FOR UPDATE TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND current_setting('teamflow.role', true) = 'staff'
);

CREATE POLICY observations_read ON time_observations FOR SELECT TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND (
    (current_setting('teamflow.role', true) = 'staff'
      AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid)
    OR (current_setting('teamflow.role', true) = 'supervisor' AND EXISTS (
      SELECT 1 FROM location_grants g
      WHERE (g.business_id, g.location_id) = (time_observations.business_id, time_observations.location_id)
        AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid
    ))
  )
);

CREATE POLICY observations_insert ON time_observations FOR INSERT TO teamflow_app WITH CHECK (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND current_setting('teamflow.role', true) = 'staff'
);

CREATE POLICY decisions_read ON time_observation_decisions FOR SELECT TO teamflow_app USING (
  EXISTS (SELECT 1 FROM time_observations o
    WHERE (o.business_id, o.id) = (time_observation_decisions.business_id, time_observation_decisions.observation_id))
);

CREATE POLICY decisions_insert ON time_observation_decisions FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'supervisor'
  AND reviewer_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND EXISTS (SELECT 1 FROM time_observations o
    WHERE (o.business_id, o.id) = (time_observation_decisions.business_id, time_observation_decisions.observation_id)
    AND o.employee_id <> time_observation_decisions.reviewer_id)
);

GRANT SELECT, INSERT ON time_entries, time_observations, time_observation_decisions TO teamflow_app;
GRANT UPDATE (version, ended_at, end_captured_at, end_operation_id) ON time_entries TO teamflow_app;
