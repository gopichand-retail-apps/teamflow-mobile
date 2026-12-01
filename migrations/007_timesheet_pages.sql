CREATE INDEX timesheets_business_week_id
  ON timesheets (business_id, week_start DESC, id);

CREATE INDEX timesheet_corrections_history
  ON timesheet_corrections (business_id, timesheet_id, revision DESC, id);
