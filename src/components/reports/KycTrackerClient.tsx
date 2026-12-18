"use client";

/**
 * KYC tracker — client-side filtering, header sorting, Excel / CSV export and
 * a KYC-status chart. Same traffic-light pattern as the ARN/EUIN tracker —
 * CKYC expiry gets a coloured chip (green > 90d, amber 30-90d, rose < 30d).
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { formatDate } from "@/lib/format";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { nextSort, sortRows, type SortDir, type SortValue } from "@/components/reports/worklist/sort";

type Row = {
  id: string;
  name: string;
  nameAsPerPan: string | null;
  pan: string;
  email: string | null;
  phone: string | null;
  kycStatus: string;
  panAadhaarLinkStatus: string | null;
  residencyStatus: string | null;
  investorCategory: string;
  aadhaarLast4: string | null;
  kycValidatedAt: string | null;
  ckycNumber: string | null;
  ckycExpiryAt: string | null;
  kycLastUpdatedBy: string | null;
  kycLastUpdatedByName: string | null;
  rmId: string | null;
  rmName: string | null;
  status: string;
  notes: string | null;
  updatedAt: string | null;
};

const KYC_LABELS: Record<string, string> = {
  pending: "Pending",
  registered: "KYC Registered",
  verified: "KYC Verified",
  validated: "KYC Validated",
  hold: "On Hold",
  rejected: "Rejected",
  expired: "Expired",
  re_kyc_required: "Re-KYC Required",
};

const KYC_TONE: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700",
  registered: "bg-blue-50 text-blue-700",
  verified: "bg-emerald-50 text-emerald-700",
  validated: "bg-emerald-50 text-emerald-700",
  hold: "bg-amber-50 text-amber-700",
  rejected: "bg-rose-100 text-rose-800",
  expired: "bg-rose-50 text-rose-700",
  re_kyc_required: "bg-rose-50 text-rose-700",
};

const LINK_LABELS: Record<string, string> = {
  linked: "Linked",
  not_linked: "Not Linked",
  pending: "Pending",
  not_applicable: "N/A",
};
const LINK_TONE: Record<string, string> = {
  linked: "bg-emerald-50 text-emerald-700",
  not_linked: "bg-rose-50 text-rose-700",
  pending: "bg-amber-50 text-amber-700",
  not_applicable: "bg-secondary text-muted-foreground",
};

const RESIDENCY_LABELS: Record<string, string> = {
  indian_resident: "Indian Resident",
  nri: "NRI",
  oci: "OCI",
  pio: "PIO",
  foreign_national: "Foreign National",
};

type SortKey = "name" | "pan" | "kyc" | "link" | "residency" | "ckyc" | "ckycExpiry" | "validated" | "updatedBy";

const SORT_VALUE: Record<SortKey, (r: Row) => SortValue> = {
  name: (r) => r.name,
  pan: (r) => r.pan,
  kyc: (r) => KYC_LABELS[r.kycStatus] ?? r.kycStatus,
  link: (r) => (r.panAadhaarLinkStatus ? LINK_LABELS[r.panAadhaarLinkStatus] ?? r.panAadhaarLinkStatus : null),
  residency: (r) => (r.residencyStatus ? RESIDENCY_LABELS[r.residencyStatus] ?? r.residencyStatus : null),
  ckyc: (r) => r.ckycNumber,
  ckycExpiry: (r) => r.ckycExpiryAt,
  validated: (r) => r.kycValidatedAt,
  updatedBy: (r) => r.kycLastUpdatedByName,
};

const EXPORT_COLUMNS = [
  { key: "sr", label: "Sr No" },
  { key: "name", label: "Client Name (Display)" },
  { key: "nameAsPerPan", label: "Client Name (as per PAN)" },
  { key: "pan", label: "PAN" },
  { key: "aadhaar", label: "Aadhaar Last4" },
  { key: "kyc", label: "KYC Status" },
  { key: "link", label: "PAN-Aadhaar Link" },
  { key: "residency", label: "Residency" },
  { key: "category", label: "Category" },
  { key: "ckyc", label: "CKYC No" },
  { key: "ckycExpiry", label: "CKYC Expiry" },
  { key: "validated", label: "KYC Validated On" },
  { key: "rm", label: "RM" },
  { key: "updatedBy", label: "Last Updated By" },
  { key: "notes", label: "Notes" },
];

export function KycTrackerClient({
  initialRows,
  summary,
}: {
  initialRows: Row[];
  summary: Record<string, number>;
}) {
  const [q, setQ] = useState("");
  const [kycFilter, setKycFilter] = useState<string>("all");
  const [linkFilter, setLinkFilter] = useState<string>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(null);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return initialRows.filter((r) => {
      if (kycFilter !== "all" && r.kycStatus !== kycFilter) return false;
      if (linkFilter !== "all") {
        const v = r.panAadhaarLinkStatus ?? "pending";
        if (linkFilter === "linked" && v !== "linked") return false;
        if (linkFilter === "not_linked" && v !== "not_linked") return false;
        if (linkFilter === "unknown" && v !== "pending" && v !== null)
          return false;
      }
      if (term) {
        const hay = [
          r.name,
          r.nameAsPerPan,
          r.pan,
          r.email,
          r.phone,
          r.ckycNumber,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [initialRows, q, kycFilter, linkFilter]);

  const sorted = useMemo(() => (sort ? sortRows(filtered, SORT_VALUE[sort.key], sort.dir) : filtered), [filtered, sort]);

  const exportRows = useMemo(
    () =>
      sorted.map((r, i) => ({
        sr: i + 1,
        name: r.name,
        nameAsPerPan: r.nameAsPerPan ?? "",
        pan: r.pan,
        aadhaar: r.aadhaarLast4 ? `XXXX${r.aadhaarLast4}` : "",
        kyc: KYC_LABELS[r.kycStatus] ?? r.kycStatus,
        link: r.panAadhaarLinkStatus ? LINK_LABELS[r.panAadhaarLinkStatus] ?? r.panAadhaarLinkStatus : "",
        residency: r.residencyStatus ? RESIDENCY_LABELS[r.residencyStatus] ?? r.residencyStatus : "",
        category: r.investorCategory,
        ckyc: r.ckycNumber ?? "",
        ckycExpiry: r.ckycExpiryAt ?? "",
        validated: r.kycValidatedAt ?? "",
        rm: r.rmName ?? "",
        updatedBy: r.kycLastUpdatedByName ?? "",
        notes: r.notes ?? "",
      })),
    [sorted]
  );

  // KYC status split over the whole list (the chips do not change it), largest first.
  const statusRows = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of initialRows) {
      const label = KYC_LABELS[r.kycStatus] ?? r.kycStatus;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].map(([status, clients]) => ({ status, clients })).sort((a, b) => b.clients - a.clients);
  }, [initialRows]);

  const header = (key: SortKey, label: ReactNode) => {
    const active = sort?.key === key;
    return (
      <th className="px-3 py-2 text-left" aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}>
        <button
          type="button"
          onClick={() => setSort((s) => ({ key, dir: nextSort(s, key, "asc").dir }))}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          {label}
          {active ? (
            sort!.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
          ) : (
            <ArrowUpDown className="size-3 opacity-30" aria-hidden />
          )}
        </button>
      </th>
    );
  };

  return (
    <>
      {/* Summary tiles */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <Tile label="Total active" value={summary.total} />
        <Tile
          label="KYC Validated"
          value={summary.validated}
          pct={pct(summary.validated, summary.total)}
          tone="emerald"
        />
        <Tile
          label="KYC Registered"
          value={summary.registered}
          pct={pct(summary.registered, summary.total)}
        />
        <Tile
          label="KYC Pending/Hold"
          value={summary.pending}
          tone={summary.pending > 0 ? "amber" : undefined}
        />
        <Tile
          label="PAN-Aadhaar linked"
          value={summary.pan_aadhaar_linked}
          pct={pct(summary.pan_aadhaar_linked, summary.total)}
          tone="emerald"
        />
        <Tile
          label="Aadhaar not linked"
          value={summary.pan_aadhaar_not_linked}
          tone={summary.pan_aadhaar_not_linked > 0 ? "rose" : undefined}
        />
      </div>

      {/* Filter bar */}
      <div className="card-surface p-4 flex items-center gap-3 flex-wrap">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name / PAN / CKYC / mobile…"
          className="input-base flex-1 min-w-[240px]"
        />
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-muted-foreground mr-1">KYC:</span>
          <ChipBtn
            on={kycFilter === "all"}
            onClick={() => setKycFilter("all")}
          >
            All
          </ChipBtn>
          {Object.entries(KYC_LABELS).map(([k, label]) => (
            <ChipBtn
              key={k}
              on={kycFilter === k}
              onClick={() => setKycFilter(k)}
            >
              {label}
            </ChipBtn>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-muted-foreground mr-1">Link:</span>
          {[
            { v: "all", l: "All" },
            { v: "linked", l: "Linked" },
            { v: "not_linked", l: "Not Linked" },
            { v: "unknown", l: "Unknown" },
          ].map((o) => (
            <ChipBtn
              key={o.v}
              on={linkFilter === o.v}
              onClick={() => setLinkFilter(o.v)}
            >
              {o.l}
            </ChipBtn>
          ))}
        </div>
        <div className="ml-auto">
          <ReportExportButtons rows={exportRows} columns={EXPORT_COLUMNS} filename="kyc-tracker" />
        </div>
      </div>

      <ReportRowsChart rows={statusRows} x="status" series={[{ key: "clients", label: "Clients" }]} type="bar" />

      {/* Table */}
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-xs min-w-[1200px]">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              {header("name", "Client")}
              {header("pan", "PAN")}
              {header("kyc", "KYC Status")}
              {header("link", "PAN-Aadhaar")}
              {header("residency", "Residency")}
              {header("ckyc", "CKYC No")}
              {header("ckycExpiry", "CKYC Expiry")}
              {header("validated", "Validated")}
              {header("updatedBy", "Updated By")}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  className="py-8 text-center text-sm text-muted-foreground"
                >
                  No matching clients.
                </td>
              </tr>
            ) : (
              sorted.map((r) => (
                <tr key={r.id} className="border-t hover:bg-secondary/60">
                  <td className="px-3 py-2 align-top">
                    <Link
                      href={`/dashboard/investors/${r.id}`}
                      className="font-medium hover:underline"
                    >
                      {r.name}
                    </Link>
                    {r.nameAsPerPan && r.nameAsPerPan !== r.name && (
                      <div className="text-2xs text-muted-foreground">
                        PAN name: {r.nameAsPerPan}
                      </div>
                    )}
                    <div className="text-2xs text-muted-foreground">
                      {r.email ?? ""}
                      {r.email && r.phone && " · "}
                      {r.phone ?? ""}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono">{r.pan}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`chip text-2xs ${
                        KYC_TONE[r.kycStatus] ?? "bg-secondary"
                      }`}
                    >
                      {KYC_LABELS[r.kycStatus] ?? r.kycStatus}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    {r.panAadhaarLinkStatus ? (
                      <span
                        className={`chip text-2xs ${
                          LINK_TONE[r.panAadhaarLinkStatus] ?? "bg-secondary"
                        }`}
                      >
                        {LINK_LABELS[r.panAadhaarLinkStatus] ??
                          r.panAadhaarLinkStatus}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-2xs">
                        Unknown
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {r.residencyStatus
                      ? RESIDENCY_LABELS[r.residencyStatus] ??
                        r.residencyStatus
                      : r.investorCategory === "nri"
                        ? "NRI"
                        : "—"}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {r.ckycNumber ?? "—"}
                  </td>
                  <td className="px-3 py-2">
                    <ExpiryBadge date={r.ckycExpiryAt} />
                  </td>
                  <td className="px-3 py-2">
                    {r.kycValidatedAt
                      ? formatDate(new Date(r.kycValidatedAt))
                      : "—"}
                  </td>
                  <td className="px-3 py-2">
                    {r.kycLastUpdatedByName ?? "—"}
                    {r.updatedAt && (
                      <div className="text-2xs text-muted-foreground">
                        {formatDate(new Date(r.updatedAt))}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Tile({
  label,
  value,
  pct,
  tone,
}: {
  label: string;
  value: number;
  pct?: string;
  tone?: "emerald" | "amber" | "rose";
}) {
  const cardTone =
    value > 0 && tone === "rose"
      ? "border-rose-200 bg-rose-50/40"
      : value > 0 && tone === "amber"
        ? "border-amber-200 bg-amber-50/40"
        : value > 0 && tone === "emerald"
          ? "border-emerald-200 bg-emerald-50/40"
          : "";
  return (
    <div className={`card-surface p-3 ${cardTone}`}>
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">
        {value}
        {pct && (
          <span className="text-xs text-muted-foreground ml-1 font-normal">
            ({pct})
          </span>
        )}
      </div>
    </div>
  );
}

function ChipBtn({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`chip text-xs ${
        on ? "bg-slate-900 text-white" : "bg-secondary"
      }`}
    >
      {children}
    </button>
  );
}

function ExpiryBadge({ date }: { date: string | null }) {
  if (!date) return <span className="text-muted-foreground">—</span>;
  const d = new Date(date);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  const tone =
    days < 0
      ? "bg-rose-100 text-rose-800 line-through"
      : days < 30
        ? "bg-rose-50 text-rose-700"
        : days < 90
          ? "bg-amber-50 text-amber-700"
          : "bg-emerald-50 text-emerald-700";
  return (
    <span className={`chip text-2xs ${tone}`}>
      {formatDate(new Date(date))}
    </span>
  );
}

function pct(n: number, total: number): string {
  if (!total) return "0%";
  return `${Math.round((n / total) * 100)}%`;
}
