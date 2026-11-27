CREATE TABLE tasks (
  business_id uuid NOT NULL, id uuid NOT NULL, location_id uuid NOT NULL, assignee_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  details text CHECK (length(details) BETWEEN 3 AND 240),
  priority text NOT NULL CHECK (priority IN ('low','normal','high')),
  due_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('assigned','in_progress','completed','cancelled')),
  version integer NOT NULL CHECK (version > 0),
  completion_note text CHECK (length(completion_note) BETWEEN 3 AND 240),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, assignee_id, location_id) REFERENCES location_grants
);
CREATE INDEX tasks_location_due ON tasks (business_id, location_id, due_at, id);
CREATE INDEX tasks_assignee_due ON tasks (business_id, assignee_id, due_at, id);

CREATE TABLE task_versions (
  business_id uuid NOT NULL, task_id uuid NOT NULL, version integer NOT NULL,
  location_id uuid NOT NULL, assignee_id uuid NOT NULL, state text NOT NULL,
  snapshot jsonb NOT NULL, reason text,
  PRIMARY KEY (business_id, task_id, version),
  FOREIGN KEY (business_id, task_id) REFERENCES tasks,
  FOREIGN KEY (business_id, assignee_id, location_id) REFERENCES location_grants
);

CREATE TABLE task_conflicts (
  business_id uuid NOT NULL, id uuid NOT NULL, task_id uuid NOT NULL, version integer NOT NULL,
  location_id uuid NOT NULL, employee_id uuid NOT NULL, operation_id uuid NOT NULL,
  captured_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (length(note) BETWEEN 3 AND 240),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, employee_id, operation_id),
  FOREIGN KEY (business_id, task_id, version) REFERENCES task_versions,
  FOREIGN KEY (business_id, employee_id, location_id) REFERENCES location_grants
);
CREATE INDEX task_conflicts_location ON task_conflicts (business_id, location_id, received_at);
CREATE TABLE task_conflict_reviews (
  business_id uuid NOT NULL, conflict_id uuid NOT NULL, reviewer_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 240),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, conflict_id),
  FOREIGN KEY (business_id, conflict_id) REFERENCES task_conflicts,
  FOREIGN KEY (business_id, reviewer_id) REFERENCES memberships
);

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_conflicts ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_conflict_reviews ENABLE ROW LEVEL SECURITY;

DO $policies$
DECLARE
  row_table text;
  subject text;
BEGIN
  FOREACH row_table IN ARRAY ARRAY['tasks','task_versions','task_conflicts']
  LOOP
    subject := CASE WHEN row_table = 'task_conflicts' THEN 'employee_id' ELSE 'assignee_id' END;
    EXECUTE format('CREATE POLICY task_scope ON %1$I FOR SELECT TO teamflow_app USING (
      business_id = nullif(current_setting(''teamflow.business'',true), '''')::uuid AND (
       (current_setting(''teamflow.role'',true) = ''staff'' AND
        %2$I = nullif(current_setting(''teamflow.member'',true), '''')::uuid)
       OR (current_setting(''teamflow.role'',true) = ''supervisor'' AND EXISTS (
        SELECT 1 FROM location_grants g
         WHERE (g.business_id,g.location_id) = (%1$I.business_id,%1$I.location_id)
           AND g.member_id = nullif(current_setting(''teamflow.member'',true), '''')::uuid))))',
       row_table, subject);
  END LOOP;
END $policies$;

CREATE POLICY task_create ON tasks FOR INSERT TO teamflow_app WITH CHECK (
  business_id = nullif(current_setting('teamflow.business',true),'')::uuid
  AND current_setting('teamflow.role',true) = 'supervisor'
  AND EXISTS (SELECT 1 FROM location_grants g WHERE (g.business_id,g.location_id) = (tasks.business_id,tasks.location_id)
    AND g.member_id = nullif(current_setting('teamflow.member',true),'')::uuid)
);
CREATE POLICY task_change ON tasks FOR UPDATE TO teamflow_app USING (
  current_setting('teamflow.role',true) IN ('staff','supervisor')
) WITH CHECK (
  business_id = nullif(current_setting('teamflow.business',true),'')::uuid
  AND (current_setting('teamflow.role',true) = 'supervisor'
    OR assignee_id = nullif(current_setting('teamflow.member',true),'')::uuid)
);
CREATE POLICY task_version_append ON task_versions FOR INSERT TO teamflow_app WITH CHECK (
  EXISTS (SELECT 1 FROM tasks t WHERE (t.business_id,t.id,t.version) =
    (task_versions.business_id,task_versions.task_id,task_versions.version))
);
CREATE POLICY task_conflict_append ON task_conflicts FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role',true) = 'staff'
  AND employee_id = nullif(current_setting('teamflow.member',true),'')::uuid
  AND EXISTS (SELECT 1 FROM task_versions v WHERE (v.business_id,v.task_id,v.version,v.assignee_id,v.location_id) =
    (task_conflicts.business_id,task_conflicts.task_id,task_conflicts.version,task_conflicts.employee_id,task_conflicts.location_id))
);
CREATE POLICY task_decision_read ON task_conflict_reviews FOR SELECT TO teamflow_app USING (
  EXISTS (SELECT 1 FROM task_conflicts c WHERE (c.business_id,c.id) = (task_conflict_reviews.business_id,task_conflict_reviews.conflict_id))
);
CREATE POLICY task_decision_write ON task_conflict_reviews FOR INSERT TO teamflow_app WITH CHECK (
  current_setting('teamflow.role',true) = 'supervisor'
  AND reviewer_id = nullif(current_setting('teamflow.member',true),'')::uuid
  AND EXISTS (SELECT 1 FROM task_conflicts c WHERE (c.business_id,c.id) = (task_conflict_reviews.business_id,task_conflict_reviews.conflict_id))
);

GRANT SELECT, INSERT ON tasks, task_versions, task_conflicts, task_conflict_reviews TO teamflow_app;
GRANT UPDATE (version, assignee_id, state, completion_note, title, details, due_at, priority) ON tasks TO teamflow_app;
