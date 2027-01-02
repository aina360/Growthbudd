/**
 * Export — Team Trainings (/dashboard/trainings): the training register, one
 * row for each person on each training the list shows. This is the sheet an
 * AMFI due-diligence audit asks for.
 */
import { sql, type SQL } from "drizzle-orm";
import { canManageTrainings, personVisible, trainingScope } from "@/lib/trainings/access";
import { ATTENDANCE, REPEATS, TRAINING_CATEGORIES, TRAINING_MODES, TRAINING_STATUSES } from "@/lib/trainings/entry";
import { heldOn, nextDue, trainingConditions } from "@/lib/trainings/list-filter";
import { d, dt } from "../helpers";
import type { ExportColumn, ExportModule } from "../types";

const words = (col: SQL, list: readonly { value: string; label: string }[]) =>
  sql`CASE ${col}::text ${sql.join(list.map((o) => sql`WHEN ${o.value} THEN ${o.label}::text`), sql` `)} END`;
const col = (key: string, label: string, group: string, value: SQL, extra: Partial<ExportColumn> = {}): ExportColumn =>
  ({ key, label, group, sql: value, default: true, ...extra });

export const trainingsExport: ExportModule = {
  key: "trainings",
  label: "Team trainings",
  fileName: "team-trainings",
  recordId: sql`team_trainings.id`,
  canView: canManageTrainings,
  piiGated: false,
  from: sql`team_trainings
    JOIN team_training_attendees a ON a.training_id = team_trainings.id
    JOIN users u ON u.id = a.user_id
    LEFT JOIN branches b ON b.id = u.branch_id`,
  async where(_tx, session, params) {
    const scope = trainingScope(session);
    const conds = [...trainingConditions(session.tenantId, scope, params), personVisible(scope, sql`a.user_id`)];
    // Filtered to one person, the sheet holds their rows only.
    const person = params.get("person");
    if (person && /^[0-9a-f-]{36}$/i.test(person)) conds.push(sql`a.user_id = ${person}::uuid`);
    return conds;
  },
  orderBy: sql`team_trainings.starts_at DESC, team_trainings.id, lower(u.name)`,
  columns: [
    col("date", "Date", "Training", d(heldOn), { kind: "date" }),
    col("title", "Topic", "Training", sql`team_trainings.title`),
    col("category", "Type", "Training", words(sql`team_trainings.category`, TRAINING_CATEGORIES)),
    col("mode", "Held", "Training", words(sql`team_trainings.mode`, TRAINING_MODES)),
    col("hours", "Duration (hours)", "Training", sql`round(team_trainings.duration_minutes / 60.0, 2)`, { kind: "number" }),
    col("trainer", "Trainer", "Training", sql`team_trainings.trainer`),
    col("organisation", "Organisation", "Training", sql`team_trainings.organisation`),
    col("status", "Status", "Training", words(sql`team_trainings.status`, TRAINING_STATUSES)),
    col("person", "Team member", "Person", sql`u.name`),
    col("branch", "Branch", "Person", sql`b.name`, { default: false }),
    col("euin", "EUIN", "Person", sql`u.euin`, { default: false }),
    col("attendance", "Attendance", "Person", words(sql`a.attendance`, ATTENDANCE)),
    col("score", "Score (%)", "Person", sql`a.score`, { kind: "number" }),
    col("certificateNo", "Certificate no", "Person", sql`a.certificate_no`),
    col("remarks", "Remarks", "Person", sql`a.remarks`),
    col("venue", "Place or link", "More", sql`team_trainings.venue`, { default: false }),
    col("mandatory", "Compulsory", "More", sql`CASE WHEN team_trainings.is_mandatory THEN 'Yes' ELSE 'No' END`, { default: false }),
    col("repeats", "Repeats", "More", words(sql`team_trainings.repeat_months`, REPEATS), { default: false }),
    col("nextDue", "Due again", "More", d(nextDue), { kind: "date", default: false }),
    col("notes", "Notes", "More", sql`team_trainings.notes`, { default: false }),
    col("addedOn", "Added on", "More", dt(sql`team_trainings.created_at`), { kind: "datetime", default: false }),
  ],
};
