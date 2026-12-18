/** Team Usage shapes and labels — plain, so the client table can import them (lib/team-usage/load.ts). */

export const USAGE_PERIODS = [7, 30, 90] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];

export const GAP_KEYS = ["phone", "email", "pan", "dob", "nominee"] as const;
export type GapKey = (typeof GAP_KEYS)[number];
export const GAP_LABELS: Record<GapKey, string> = {
  phone: "Mobile",
  email: "Email",
  pan: "PAN",
  dob: "Date of birth",
  nominee: "Nominee",
};

export type UsageRow = {
  id: string;
  name: string;
  roles: string[];
  role: string;
  branch: string | null;
  /** Last sign of use, ISO; null = never. */
  lastSeen: string | null;
  /** Whole India days since lastSeen (0 = today); null = never. */
  daysSince: number | null;
  activeDays: number;
  changes: number;
  logged: number;
  openTasks: number;
  overdueTasks: number;
  oldestOverdueDays: number | null;
  doneTasks: number;
  clients: number;
  incomplete: number;
  gaps: Record<GapKey, number>;
};

