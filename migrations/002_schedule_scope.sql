ALTER TABLE shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shift_revisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY shift_read ON shifts FOR SELECT TO teamflow_app USING (
  business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND (
    current_setting('teamflow.role', true) = 'supervisor'
    OR (current_setting('teamflow.role', true) = 'staff'
      AND employee_id = nullif(current_setting('teamflow.member', true), '')::uuid
      AND visible_revision IS NOT NULL)
  )
  AND EXISTS (
    SELECT 1 FROM location_grants g
    WHERE (g.business_id, g.location_id) = (shifts.business_id, shifts.location_id)
      AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid
  )
);

CREATE POLICY shift_insert ON shifts FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'supervisor'
  AND business_id = nullif(current_setting('teamflow.business', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM location_grants g
    WHERE (g.business_id, g.location_id) = (shifts.business_id, shifts.location_id)
      AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid
  )
);

CREATE POLICY shift_update ON shifts FOR UPDATE TO teamflow_app
  USING (current_setting('teamflow.role', true) = 'supervisor')
  WITH CHECK (
    current_setting('teamflow.role', true) = 'supervisor'
    AND business_id = nullif(current_setting('teamflow.business', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM location_grants g
      WHERE (g.business_id, g.location_id) = (shifts.business_id, shifts.location_id)
        AND g.member_id = nullif(current_setting('teamflow.member', true), '')::uuid
    )
  );

-- The parent lookup also applies the caller's shift policy.
CREATE POLICY revision_read ON shift_revisions FOR SELECT TO teamflow_app USING (
  EXISTS (SELECT 1 FROM shifts s WHERE (s.business_id, s.id) = (shift_revisions.business_id, shift_revisions.shift_id))
  AND (current_setting('teamflow.role', true) = 'supervisor' OR status IN ('published', 'cancelled'))
);

CREATE POLICY revision_insert ON shift_revisions FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role', true) = 'supervisor'
  AND EXISTS (SELECT 1 FROM shifts s WHERE (s.business_id, s.id) = (shift_revisions.business_id, shift_revisions.shift_id))
);
