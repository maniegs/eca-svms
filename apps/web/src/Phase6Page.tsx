import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { Download, FileText, Printer, Search, Ticket } from "lucide-react";
import { apiRequest } from "./api";

type VoucherStatus = "issued" | "registered" | "verified" | "redeemed" | "cancelled";

interface ReportFilters {
  school: string;
  academicYear: string;
  program: string;
  category: string;
  status: "" | VoucherStatus;
  from: string;
  to: string;
}

interface VoucherReport {
  total: number;
  statusCounts: Record<VoucherStatus, number>;
  groups: Array<{
    schoolId: string;
    schoolName: string;
    academicYear: string;
    program: string;
    category: string;
    status: VoucherStatus;
    count: number;
  }>;
  voucherDetails: Array<{
    schoolId: string;
    academicYear: string;
    program: string;
    category: string;
    status: "issued" | "redeemed";
    voucherCode: string;
    beneficiaryName: string;
    voucherType: string;
  }>;
  generatedAt: string;
}

interface RedeemableVoucher {
  id: string;
  serial: string;
  beneficiaryName: string;
  schoolName: string;
  programName: string;
  categoryName: string;
  expiresAt: string;
}

interface ReportSection {
  schoolId: string;
  schoolName: string;
  voucherCount: number;
  rows: Array<{
    program: string;
    category: string;
    status: VoucherStatus;
    count: number;
    details: Array<{
      voucherCode: string;
      beneficiaryName: string;
      voucherType: string;
    }>;
  }>;
}

const emptyFilters: ReportFilters = {
  school: "",
  academicYear: "",
  program: "",
  category: "",
  status: "",
  from: "",
  to: "",
};

const statuses: VoucherStatus[] = ["issued", "registered", "verified", "redeemed", "cancelled"];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium" }).format(new Date(value));
}

function dateTimeLabel(value: Date): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(value);
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@]/.test(text.trimStart())) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function reportQuery(filters: ReportFilters): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return query.toString();
}

function reportSections(report: VoucherReport): ReportSection[] {
  const detailsByRow = new Map<string, VoucherReport["voucherDetails"]>();
  for (const detail of report.voucherDetails) {
    const key = JSON.stringify([detail.schoolId, detail.program, detail.category, detail.status]);
    const details = detailsByRow.get(key) ?? [];
    details.push(detail);
    detailsByRow.set(key, details);
  }
  const schools = new Map<string, {
    schoolId: string;
    schoolName: string;
    rows: Map<string, ReportSection["rows"][number]>;
  }>();
  for (const group of report.groups) {
    let school = schools.get(group.schoolId);
    if (!school) {
      school = { schoolId: group.schoolId, schoolName: group.schoolName, rows: new Map() };
      schools.set(group.schoolId, school);
    }
    const rowKey = JSON.stringify([group.program, group.category, group.status]);
    const current = school.rows.get(rowKey);
    if (current) current.count += group.count;
    else {
      school.rows.set(rowKey, {
        program: group.program,
        category: group.category,
        status: group.status,
        count: group.count,
        details: [],
      });
    }
  }
  return [...schools.values()]
    .map((school) => {
      const rows = [...school.rows.values()].sort((left, right) =>
        left.program.localeCompare(right.program) ||
        left.category.localeCompare(right.category) ||
        statuses.indexOf(left.status) - statuses.indexOf(right.status),
      );
      for (const row of rows) {
        const key = JSON.stringify([school.schoolId, row.program, row.category, row.status]);
        row.details = detailsByRow.get(key) ?? [];
      }
      return {
        schoolId: school.schoolId,
        schoolName: school.schoolName,
        voucherCount: rows.reduce((total, row) => total + row.count, 0),
        rows,
      };
    })
    .sort((left, right) => left.schoolName.localeCompare(right.schoolName));
}

export default function Phase6Page({
  csrfToken,
  isAdmin,
  onNotice,
}: {
  csrfToken: string;
  isAdmin: boolean;
  onNotice: (message: string) => void;
}) {
  const [filters, setFilters] = useState<ReportFilters>(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState<ReportFilters>(emptyFilters);
  const [report, setReport] = useState<VoucherReport | null>(null);
  const [filterGroups, setFilterGroups] = useState<VoucherReport["groups"]>([]);
  const [reportLoading, setReportLoading] = useState(true);
  const [reportError, setReportError] = useState("");
  const [redeemableVouchers, setRedeemableVouchers] = useState<RedeemableVoucher[]>([]);
  const [redemptionPage, setRedemptionPage] = useState(1);
  const [redemptionLimit, setRedemptionLimit] = useState(20);
  const [redemptionTotal, setRedemptionTotal] = useState(0);
  const [redemptionListLoading, setRedemptionListLoading] = useState(true);
  const [redeemingVoucherId, setRedeemingVoucherId] = useState<string | null>(null);
  const [redemptionError, setRedemptionError] = useState("");
  const [printTimestamp, setPrintTimestamp] = useState(() => dateTimeLabel(new Date()));
  const [printRequested, setPrintRequested] = useState(false);

  const endpoint = isAdmin ? "/admin/reports/vouchers" : "/school/reports/vouchers";
  const loadReport = useCallback(async (nextFilters: ReportFilters) => {
    setReportLoading(true);
    setReportError("");
    try {
      const query = reportQuery(nextFilters);
      const result = await apiRequest<VoucherReport>(`${endpoint}${query ? `?${query}` : ""}`);
      setReport(result);
      setAppliedFilters(nextFilters);
      if (!Object.values(nextFilters).some(Boolean)) setFilterGroups(result.groups);
    } catch (requestError) {
      setReportError(messageOf(requestError));
    } finally {
      setReportLoading(false);
    }
  }, [endpoint]);

  const loadRedeemableVouchers = useCallback(async (page: number) => {
    setRedemptionListLoading(true);
    setRedemptionError("");
    try {
      const result = await apiRequest<{
        vouchers: RedeemableVoucher[];
        pagination: { page: number; limit: number; total: number };
      }>(`/admin/vouchers/ready-for-redemption?page=${page}&limit=20`);
      setRedeemableVouchers(result.vouchers);
      setRedemptionPage(result.pagination.page);
      setRedemptionLimit(result.pagination.limit);
      setRedemptionTotal(result.pagination.total);
    } catch (requestError) {
      setRedemptionError(messageOf(requestError));
    } finally {
      setRedemptionListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(emptyFilters);
  }, [loadReport]);

  useEffect(() => {
    if (isAdmin) void loadRedeemableVouchers(1);
  }, [isAdmin, loadRedeemableVouchers]);

  useEffect(() => {
    if (!printRequested) return;
    window.print();
    setPrintRequested(false);
  }, [printRequested]);

  const updateFilter = (key: keyof ReportFilters, value: string) => {
    setFilters((current) => ({
      ...current,
      [key]: value,
      ...(key === "academicYear" || key === "school" ? { program: "", category: "" } : {}),
      ...(key === "program" ? { category: "" } : {}),
    }));
  };

  const applyFilters = (event: FormEvent) => {
    event.preventDefault();
    void loadReport(filters);
  };

  const resetFilters = () => {
    setFilters(emptyFilters);
    void loadReport(emptyFilters);
  };

  const exportCsv = () => {
    if (!report) return;
    const sections = reportSections(report);
    const rows: Array<Array<string | number>> = [];
    const headers = [
      "Voucher count",
      "Program",
      "Category",
      "Status",
      "Voucher count",
      "Voucher code",
      "Name of beneficiary",
      "Type of voucher",
    ];
    if (sections.length === 0) {
      rows.push(["School"], ["No matching vouchers"], headers);
    }
    for (const [sectionIndex, section] of sections.entries()) {
      if (sectionIndex > 0) rows.push(["", "", "", "", ""]);
      rows.push(
        ["School"],
        [section.schoolName],
        headers,
      );
      for (const [rowIndex, row] of section.rows.entries()) {
        rows.push([
          rowIndex === 0 ? section.voucherCount : "",
          row.program,
          row.category,
          row.status,
          row.count,
          "",
          "",
          "",
        ]);
        if (row.status === "issued" || row.status === "redeemed") {
          for (const detail of row.details) {
            rows.push(["", "", "", "", "", `  ${detail.voucherCode}`, detail.beneficiaryName, detail.voucherType]);
          }
        }
      }
    }
    const content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "eca-voucher-report.csv";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const redeemVoucher = async (voucher: RedeemableVoucher) => {
    if (redeemingVoucherId) return;
    if (!window.confirm(`Redeem and allocate voucher ${voucher.serial}? This action cannot be undone.`)) return;
    setRedeemingVoucherId(voucher.id);
    setRedemptionError("");
    try {
      const result = await apiRequest<{ voucher: { status: VoucherStatus } }>(
        `/admin/vouchers/${voucher.id}/redeem`,
        { method: "POST", csrfToken, body: {} },
      );
      if (result.voucher.status !== "redeemed") {
        throw new Error("The voucher was not marked as redeemed.");
      }
      onNotice(`Voucher ${voucher.serial} was redeemed.`);
      await loadRedeemableVouchers(1);
      await loadReport(appliedFilters);
    } catch (requestError) {
      setRedemptionError(messageOf(requestError));
    } finally {
      setRedeemingVoucherId(null);
    }
  };

  const setStatusFilter = (status: string) => {
    if (status === "" || statuses.includes(status as VoucherStatus)) {
      updateFilter("status", status);
    }
  };

  const schoolOptions = [...new Set(filterGroups.map((group) => group.schoolName))].sort((a, b) => a.localeCompare(b));
  const academicYearOptions = [...new Set(filterGroups.map((group) => group.academicYear))].sort((a, b) => a.localeCompare(b));
  const matchingFilterGroups = filterGroups.filter((group) =>
    (!filters.school || group.schoolName === filters.school) &&
    (!filters.academicYear || group.academicYear === filters.academicYear),
  );
  const programOptions = [...new Set(matchingFilterGroups.map((group) => group.program))].sort((a, b) => a.localeCompare(b));
  const categoryOptions = [...new Set(
    matchingFilterGroups
      .filter((group) => !filters.program || group.program === filters.program)
      .map((group) => group.category),
  )].sort((a, b) => a.localeCompare(b));
  const filtersMatchReport = (
    filters.school === appliedFilters.school &&
    filters.academicYear === appliedFilters.academicYear &&
    filters.program === appliedFilters.program &&
    filters.category === appliedFilters.category &&
    filters.status === appliedFilters.status &&
    filters.from === appliedFilters.from &&
    filters.to === appliedFilters.to
  );
  const printSections = report ? reportSections(report) : [];
  const printReport = () => {
    if (!isAdmin) {
      window.print();
      return;
    }
    setPrintTimestamp(dateTimeLabel(new Date()));
    setPrintRequested(true);
  };

  return (
    <div className="phase6-page">
      <div className="page-heading phase6-heading">
        <div>
          <div className="eyebrow">PHASE 6 · OPERATIONS</div>
          <h1>Voucher Reports</h1>
          <p>Review voucher totals by school, academic year, program, category, and status.</p>
        </div>
      </div>

      <section className="metrics-grid phase6-metrics" aria-label="Voucher status totals">
        {reportLoading ? (
          <div className="table-state"><div className="spinner small-spinner" /> Loading report...</div>
        ) : report ? (
          <>
            <Metric label="Total vouchers" value={report.total} />
            {statuses.map((status) => (
              <Metric key={status} label={status} value={report.statusCounts[status]} />
            ))}
          </>
        ) : null}
      </section>

      {reportError && <div className="inline-error page-error" role="alert">{reportError}</div>}

      {isAdmin && (
        <section className="panel phase6-redemption-panel phase6-no-print">
          <div className="phase6-panel-heading">
            <div><Ticket size={17} /><h2>Redeem and allocate</h2></div>
            <span>Host Admin only · approved, verified, unexpired vouchers.</span>
          </div>
          {redemptionError && <div className="inline-error phase6-inline-error" role="alert">{redemptionError}</div>}
          {redemptionListLoading ? (
            <div className="table-state">Loading verified vouchers...</div>
          ) : redeemableVouchers.length === 0 ? (
            <div className="empty-state"><h3>No vouchers ready</h3><p>Approved, verified, unexpired vouchers will appear here.</p></div>
          ) : (
            <>
              <div className="table-scroll phase6-redemption-table">
                <table>
                  <thead>
                    <tr>
                      <th>Voucher code</th>
                      <th>Name of beneficiary</th>
                      <th>Beneficiary school</th>
                      <th>Type of voucher</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {redeemableVouchers.map((voucher) => (
                      <tr key={voucher.id}>
                        <td><strong>{voucher.serial}</strong></td>
                        <td>{voucher.beneficiaryName}</td>
                        <td>{voucher.schoolName}</td>
                        <td>{voucher.programName} - {voucher.categoryName}</td>
                        <td>
                          <button
                            className="primary-button"
                            type="button"
                            onClick={() => void redeemVoucher(voucher)}
                            disabled={redeemingVoucherId !== null}
                          >
                            {redeemingVoucherId === voucher.id ? "Processing..." : "Redeem and allocate"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="phase6-redemption-pagination">
                <span>
                  {redemptionTotal} verified vouchers · page {redemptionPage} of {Math.max(1, Math.ceil(redemptionTotal / redemptionLimit))}
                </span>
                <div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void loadRedeemableVouchers(redemptionPage - 1)}
                    disabled={redemptionPage <= 1 || redeemingVoucherId !== null}
                  >
                    Previous
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void loadRedeemableVouchers(redemptionPage + 1)}
                    disabled={redemptionPage >= Math.ceil(redemptionTotal / redemptionLimit) || redeemingVoucherId !== null}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      <section className="panel phase6-filters-panel phase6-no-print">
        <div className="phase6-panel-heading phase6-filter-heading">
          <div><FileText size={17} /><h2>Report filters</h2></div>
          <div className="phase6-filter-tools">
            <span className="phase6-report-preview">
              {reportLoading
                ? "Refreshing report preview..."
                : filtersMatchReport && report
                  ? `Export preview: ${report.total.toLocaleString("en-PH")} vouchers`
                  : "Apply selected filters to refresh the export preview"}
            </span>
            <div className="phase6-export-actions">
              <button
                className="secondary-button"
                type="button"
                onClick={exportCsv}
                disabled={!report || reportLoading || !filtersMatchReport}
              >
                <Download size={15} /> Export CSV
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={printReport}
                disabled={!report || reportLoading || !filtersMatchReport}
              >
                <Printer size={15} /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
        <form className="phase6-filter-form" onSubmit={applyFilters}>
          <label>
            Academic year
            <select value={filters.academicYear} onChange={(event) => updateFilter("academicYear", event.target.value)}>
              <option value="">All academic years</option>
              {academicYearOptions.map((academicYear) => <option key={academicYear} value={academicYear}>{academicYear}</option>)}
            </select>
          </label>
          {isAdmin && (
            <label>
              School
              <select value={filters.school} onChange={(event) => updateFilter("school", event.target.value)}>
                <option value="">All schools</option>
                {schoolOptions.map((school) => <option key={school} value={school}>{school}</option>)}
              </select>
            </label>
          )}
          <label>
            Program
            <select value={filters.program} onChange={(event) => updateFilter("program", event.target.value)}>
              <option value="">All programs</option>
              {programOptions.map((program) => <option key={program} value={program}>{program}</option>)}
            </select>
          </label>
          <label>
            Category
            <select value={filters.category} onChange={(event) => updateFilter("category", event.target.value)}>
              <option value="">All categories</option>
              {categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label>
            Status
            <select value={filters.status} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
          </label>
          <label>
            Generated from
            <input type="date" value={filters.from} onChange={(event) => updateFilter("from", event.target.value)} />
          </label>
          <label>
            Generated to
            <input type="date" value={filters.to} onChange={(event) => updateFilter("to", event.target.value)} />
          </label>
          <div className="phase6-filter-actions">
            <button className="primary-button" type="submit" disabled={reportLoading}>
              <Search size={15} /> Apply filters
            </button>
            <button className="secondary-button" type="button" onClick={resetFilters} disabled={reportLoading}>
              Reset
            </button>
          </div>
        </form>
      </section>

      <section className="panel directory-panel phase6-report-table">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><FileText size={18} /></div>
            <div><h2>Voucher totals</h2><span>{report?.groups.length ?? 0} grouped rows</span></div>
          </div>
          {report && <span className="phase6-generated-at">Generated {dateLabel(report.generatedAt)}</span>}
        </div>
        {reportLoading ? (
          <div className="table-state">Loading report...</div>
        ) : !report || report.groups.length === 0 ? (
          <div className="empty-state"><h3>No matching vouchers</h3><p>Change the filters and try again.</p></div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {isAdmin && <th>School</th>}
                  <th>Academic year</th>
                  <th>Program</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Vouchers</th>
                </tr>
              </thead>
              <tbody>
                {report.groups.map((group) => (
                  <tr key={`${group.schoolId}-${group.academicYear}-${group.program}-${group.category}-${group.status}`}>
                    {isAdmin && <td>{group.schoolName}</td>}
                    <td>{group.academicYear}</td>
                    <td>{group.program}</td>
                    <td>{group.category}</td>
                    <td><span className={`phase6-status ${group.status}`}>{group.status}</span></td>
                    <td>{group.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {report && (
        <div className="phase6-print-only">
          {isAdmin && (
            <header className="phase6-print-header">
              <div className="phase6-print-brand">
                <img className="phase6-print-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
                <div className="phase6-print-brand-copy">
                  <strong className="phase6-print-brand-name">EXACT COLLEGES OF ASIA</strong>
                  <div className="phase6-print-department">Marketing Department</div>
                </div>
              </div>
              <div className="phase6-print-divider" />
              <div className="phase6-print-title">
                Scholarship Report of {appliedFilters.school || "All Schools"} for {appliedFilters.academicYear || "All Academic Years"}
              </div>
            </header>
          )}
          {printSections.length === 0 ? (
            <p>No matching vouchers.</p>
          ) : printSections.map((section) => (
            <section className="phase6-print-school" key={section.schoolId}>
              <strong className="phase6-print-school-label">School</strong>
              <div className="phase6-print-school-name">{section.schoolName}</div>
              <table className="phase6-print-table">
                <thead>
                  <tr>
                    <th>Voucher count</th>
                    <th>Program</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Voucher count</th>
                  </tr>
                </thead>
                <tbody>
                  {section.rows.map((row, rowIndex) => (
                    <Fragment key={`${row.program}-${row.category}-${row.status}`}>
                      <tr>
                        <td>{rowIndex === 0 ? section.voucherCount : ""}</td>
                        <td>{row.program}</td>
                        <td>{row.category}</td>
                        <td>{row.status}</td>
                        <td>{row.count}</td>
                      </tr>
                      {(row.status === "issued" || row.status === "redeemed") && row.details.length > 0 && (
                        <tr className="phase6-detail-row">
                          <td colSpan={5}>
                            <div className="phase6-detail-indent">
                              <table className="phase6-detail-table">
                                <thead>
                                  <tr>
                                    <th>Voucher code</th>
                                    <th>Name of beneficiary</th>
                                    <th>Type of voucher</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {row.details.map((detail) => (
                                    <tr key={detail.voucherCode}>
                                      <td>{detail.voucherCode}</td>
                                      <td>{detail.beneficiaryName}</td>
                                      <td>{detail.voucherType}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
          {isAdmin && (
            <footer className="phase6-print-footer">
              <div className="phase6-print-timestamp">Printed: {printTimestamp}</div>
              <div className="phase6-print-prepared">
                <div>Prepared by:</div>
                <div className="phase6-print-signature-line" />
                <div>Kevin T. Basal</div>
                <div>Marketing Head</div>
                <div>Scholarship Disbursment Officer</div>
              </div>
            </footer>
          )}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="metric-card phase6-metric-card">
      <div className="metric-top">{label}</div>
      <div className="metric-value">{value.toLocaleString("en-PH")}</div>
    </article>
  );
}
