-- Keep legacy acknowledgements and receipts for history. Only an explicit resolution clears a punch.
CREATE TABLE time_observation_resolutions (
  business_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  counterpart_id uuid,
  reviewer_id uuid NOT NULL,
  resolution text NOT NULL CHECK (resolution IN ('accepted', 'excluded')),
  interval_id uuid,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  decided_at timestamptz NOT NULL,
  PRIMARY KEY (business_id, observation_id),
  FOREIGN KEY (business_id, observation_id) REFERENCES time_observations,
  FOREIGN KEY (business_id, counterpart_id) REFERENCES time_observations,
  FOREIGN KEY (business_id, reviewer_id) REFERENCES memberships,
  FOREIGN KEY (business_id, interval_id) REFERENCES time_entries,
  CHECK (counterpart_id IS DISTINCT FROM observation_id),
  CHECK ((resolution = 'accepted' AND interval_id IS NOT NULL AND counterpart_id IS NOT NULL)
    OR (resolution = 'excluded' AND interval_id IS NULL))
);
CREATE INDEX observation_resolutions_interval
  ON time_observation_resolutions (business_id, interval_id) WHERE interval_id IS NOT NULL;
CREATE INDEX observations_by_dependency
  ON time_observations (business_id, employee_id, location_id, depends_on) WHERE depends_on IS NOT NULL;

ALTER TABLE time_observation_resolutions ENABLE ROW LEVEL SECURITY;
CREATE POLICY resolutions_read ON time_observation_resolutions FOR SELECT TO teamflow_app USING (
  EXISTS (SELECT 1 FROM time_observations o
    WHERE (o.business_id, o.id) = (time_observation_resolutions.business_id, time_observation_resolutions.observation_id))
);
CREATE POLICY resolutions_insert ON time_observation_resolutions FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'supervisor'
  AND reviewer_id = nullif(current_setting('teamflow.member', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM time_observations o
    WHERE (o.business_id, o.id) = (time_observation_resolutions.business_id, time_observation_resolutions.observation_id)
      AND o.employee_id <> time_observation_resolutions.reviewer_id
      AND (time_observation_resolutions.counterpart_id IS NULL OR EXISTS (
        SELECT 1 FROM time_observations p
        WHERE (p.business_id, p.employee_id, p.location_id, p.id) =
          (o.business_id, o.employee_id, o.location_id, time_observation_resolutions.counterpart_id)
          AND ((o.kind = 'clock_out' AND p.kind = 'clock_in' AND o.depends_on = p.operation_id)
            OR (o.kind = 'clock_in' AND p.kind = 'clock_out' AND p.depends_on = o.operation_id))
      ))
      AND (time_observation_resolutions.interval_id IS NULL OR EXISTS (
        SELECT 1 FROM time_entries t
        WHERE (t.business_id, t.employee_id, t.location_id, t.id) =
          (o.business_id, o.employee_id, o.location_id, time_observation_resolutions.interval_id)
          AND ((o.kind = 'clock_in' AND o.operation_id = t.start_operation_id)
            OR (o.kind = 'clock_out' AND o.operation_id = t.end_operation_id))
      ))
  )
);

-- A supervisor may only insert a closed interval backed by two scoped, linked device captures.
-- Observation RLS supplies the business/location check. Existing time-entry exclusion still applies.
CREATE POLICY entries_reconcile_insert ON time_entries FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'supervisor'
  AND employee_id <> nullif(current_setting('teamflow.member', true), '')::uuid
  AND version = 2 AND shift_id IS NULL AND shift_revision IS NULL
  AND started_at = start_captured_at AND ended_at = end_captured_at
  AND EXISTS (
    SELECT 1 FROM time_observations i
    JOIN time_observations o ON (o.business_id, o.employee_id, o.location_id, o.depends_on) =
      (i.business_id, i.employee_id, i.location_id, i.operation_id)
    WHERE (i.business_id, i.employee_id, i.location_id, i.operation_id, i.captured_at) =
      (time_entries.business_id, time_entries.employee_id, time_entries.location_id,
       time_entries.start_operation_id, time_entries.started_at)
      AND i.kind = 'clock_in' AND o.kind = 'clock_out'
      AND (o.operation_id, o.captured_at) = (time_entries.end_operation_id, time_entries.ended_at)
  )
);
GRANT SELECT, INSERT ON time_observation_resolutions TO teamflow_app;
REVOKE INSERT ON time_observation_decisions FROM teamflow_app;
