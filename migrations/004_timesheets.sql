CREATE TABLE timesheets (
  business_id uuid NOT NULL, id uuid NOT NULL, employee_id uuid NOT NULL, location_id uuid NOT NULL,
  week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  zone text NOT NULL, from_at timestamptz NOT NULL, to_at timestamptz NOT NULL CHECK (to_at > from_at),
  current_revision integer NOT NULL CHECK (current_revision > 0),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, employee_id, location_id, week_start),
  FOREIGN KEY (business_id, employee_id, location_id) REFERENCES location_grants
);
CREATE INDEX timesheets_location_week ON timesheets (business_id, location_id, week_start DESC);

CREATE TABLE timesheet_versions (
  business_id uuid NOT NULL, timesheet_id uuid NOT NULL, revision integer NOT NULL CHECK (revision > 0),
  intervals jsonb NOT NULL CHECK (jsonb_typeof(intervals) = 'array' AND jsonb_array_length(intervals) BETWEEN 1 AND 100),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  previous_revision integer,
  PRIMARY KEY (business_id, timesheet_id, revision),
  FOREIGN KEY (business_id, timesheet_id) REFERENCES timesheets,
  FOREIGN KEY (business_id, timesheet_id, previous_revision) REFERENCES timesheet_versions,
  CHECK ((revision = 1 AND previous_revision IS NULL) OR (previous_revision IS NOT NULL AND previous_revision = revision - 1))
);
ALTER TABLE timesheets ADD FOREIGN KEY (business_id, id, current_revision)
  REFERENCES timesheet_versions DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE timesheet_reviews (
  business_id uuid NOT NULL, timesheet_id uuid NOT NULL, revision integer NOT NULL,
  reviewer_id uuid NOT NULL, decision text NOT NULL CHECK (decision IN ('approved','returned')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, timesheet_id, revision),
  FOREIGN KEY (business_id, timesheet_id, revision) REFERENCES timesheet_versions,
  FOREIGN KEY (business_id, reviewer_id) REFERENCES memberships
);

CREATE TABLE timesheet_corrections (
  business_id uuid NOT NULL, timesheet_id uuid NOT NULL, id uuid NOT NULL, revision integer NOT NULL,
  entry_id uuid NOT NULL, proposer_id uuid NOT NULL,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL CHECK (end_at > start_at),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  PRIMARY KEY (business_id, timesheet_id, id),
  UNIQUE (business_id, timesheet_id, id, proposer_id),
  FOREIGN KEY (business_id, timesheet_id, revision) REFERENCES timesheet_versions,
  FOREIGN KEY (business_id, entry_id) REFERENCES time_entries,
  FOREIGN KEY (business_id, proposer_id) REFERENCES memberships
);
CREATE TABLE timesheet_correction_reviews (
  business_id uuid NOT NULL, timesheet_id uuid NOT NULL, correction_id uuid NOT NULL,
  proposer_id uuid NOT NULL, reviewer_id uuid NOT NULL CHECK (reviewer_id <> proposer_id),
  decision text NOT NULL CHECK (decision IN ('approved','returned')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, timesheet_id, correction_id),
  FOREIGN KEY (business_id, timesheet_id, correction_id, proposer_id)
    REFERENCES timesheet_corrections (business_id, timesheet_id, id, proposer_id),
  FOREIGN KEY (business_id, reviewer_id) REFERENCES memberships
);

CREATE POLICY entries_review_read ON time_entries FOR SELECT TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND current_setting('teamflow.role', true) = 'supervisor'
  AND EXISTS (SELECT 1 FROM location_grants g
    WHERE (g.business_id, g.location_id) = (time_entries.business_id, time_entries.location_id)
    AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid)
);

ALTER TABLE timesheets ENABLE ROW LEVEL SECURITY;
CREATE POLICY periods_read ON timesheets FOR SELECT TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND (current_setting('teamflow.role', true) = 'admin'
    OR employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
    OR (current_setting('teamflow.role', true) = 'supervisor' AND EXISTS (
      SELECT 1 FROM location_grants g WHERE (g.business_id, g.location_id) = (timesheets.business_id, timesheets.location_id)
      AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid)))
);
CREATE POLICY periods_insert ON timesheets FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'staff'
  AND business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
);
CREATE POLICY periods_update ON timesheets FOR UPDATE TO teamflow_app USING (
  current_setting('teamflow.role', true) IN ('staff','supervisor')
);

DO $policies$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['timesheet_versions', 'timesheet_reviews',
    'timesheet_corrections', 'timesheet_correction_reviews']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY child_scope ON %1$I FOR SELECT TO teamflow_app USING (
      EXISTS (SELECT 1 FROM timesheets p WHERE (p.business_id, p.id) = (%1$I.business_id, %1$I.timesheet_id)))',
      table_name);
    EXECUTE format('CREATE POLICY child_write ON %1$I FOR INSERT TO teamflow_app WITH CHECK (
      current_setting(''teamflow.role'', true) %2$s AND
      EXISTS (SELECT 1 FROM timesheets p WHERE (p.business_id, p.id) = (%1$I.business_id, %1$I.timesheet_id)))',
      table_name, CASE WHEN table_name IN ('timesheet_reviews', 'timesheet_correction_reviews')
        THEN '= ''supervisor''' ELSE 'IN (''staff'', ''supervisor'')' END);
  END LOOP;
END $policies$;

GRANT SELECT, INSERT ON timesheets, timesheet_versions, timesheet_reviews, timesheet_corrections,
  timesheet_correction_reviews TO teamflow_app;
GRANT UPDATE (current_revision) ON timesheets TO teamflow_app;
