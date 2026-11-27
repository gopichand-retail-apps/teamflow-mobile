export type Routes = {
  SignIn: undefined
  Today: undefined
  Tasks: undefined
  Task: { id: string }
  TaskEditor: { mode: "create" } | { mode: "edit" | "reassign"; id: string }
  ClockReview: undefined
  Timesheets: undefined
  Timesheet: { id: string; revision?: number }
  Schedule: undefined
  Setup: undefined
  Account: undefined
  Shift: { id: string }
  EditShift: { id?: string }
}
