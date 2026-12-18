import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowUpRight, CircleHelp, FileText, Printer, Search, Ticket } from "lucide-react";
import { apiRequest } from "./api";

interface School {
  id: string;
  name: string;
  email: string;
  status: "active" | "inactive";
}

interface AcademicYear {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  status: "active" | "inactive";
}

interface Program {
  id: string;
  code: string;
  name: string;
  status: "active" | "inactive";
  readyForVoucherGeneration: boolean;
}

interface Category {
  id: string;
  code: string;
  name: string;
  discountPercentage: number;
  status: "active" | "inactive";
}

interface Preview {
  school: { id: string; name: string };
  academicYear: { id: string; name: string; endsAt: string };
  program: { id: string; code: string; name: string; configVersion: number };
  category: { id: string; code: string; name: string; discountPercentage: number };
  tuitionFee: number;
  allocation: {
    allocatedQuantity: number;
    generatedQuantity: number;
    availableQuantity: number;
    revision: number | null;
  };
  quantity: number;
  expiresAt: string;
}

interface Batch {
  id: string;
  schoolId: string;
  schoolName: string;
  academicYearId: string;
  programId: string;
  programCode: string;
  programName: string;
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  configVersion: number;
  quantity: number;
  voucherCount: number;
  expiresAt: string;
  createdAt: string;
}

interface Voucher {
  id: string;
  serial: string;
  batchId: string;
  schoolId: string;
  programCode: string;
  programName: string;
  academicYear: string;
  categoryCode: string;
  categoryName: string;
  discountPercentage: number;
  tuitionFee: number;
  status: "issued" | "registered" | "verified" | "redeemed" | "cancelled";
  expiresAt: string;
  createdAt: string;
}

interface PrintableVoucher {
  id: string;
  serial: string;
  schoolName: string;
  academicYear: string;
  programCode: string;
  programName: string;
  categoryCode: string;
  categoryName: string;
  discountPercentage: number;
  tuitionFee: number;
  expiresAt: string;
  qrCode: string;
  registrationKey: string;
  secretRevision: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium" }).format(new Date(value));
}

function dateTimeLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function currency(value: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
  }).format(value);
}

function discountAmount(tuitionFee: number, discountPercentage: number): number {
  return Math.round(tuitionFee * 100 * discountPercentage / 100) / 100;
}

export default function Phase4Page({
  csrfToken,
  onNotice,
}: {
  csrfToken: string;
  onNotice: (message: string) => void;
}) {
  const [schools, setSchools] = useState<School[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [yearId, setYearId] = useState("");
  const [programId, setProgramId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [expiresAt, setExpiresAt] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [voucherSearch, setVoucherSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingPrograms, setLoadingPrograms] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [printItems, setPrintItems] = useState<PrintableVoucher[]>([]);

  const loadBatchesAndVouchers = useCallback(async () => {
    const [batchResult, voucherResult] = await Promise.all([
      apiRequest<{ batches: Batch[] }>("/admin/voucher-batches?page=1&limit=50"),
      apiRequest<{ vouchers: Voucher[] }>("/admin/vouchers?page=1&limit=50"),
    ]);
    setBatches(batchResult.batches);
    setVouchers(voucherResult.vouchers);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ schools: School[] }>("/admin/schools?limit=100"),
      apiRequest<{ academicYears: AcademicYear[] }>("/admin/academic-years"),
      loadBatchesAndVouchers(),
    ])
      .then(([schoolResult, yearResult]) => {
        if (!active) return;
        setSchools(schoolResult.schools.filter((school) => school.status === "active"));
        const activeYears = yearResult.academicYears.filter((year) => year.status === "active");
        setYears(activeYears);
        setSchoolId(schoolResult.schools.find((school) => school.status === "active")?.id ?? "");
        setYearId(activeYears[0]?.id ?? "");
        setExpiresAt(activeYears[0]?.endsAt ?? "");
      })
      .catch((requestError: unknown) => {
        if (active) setError(messageOf(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadBatchesAndVouchers]);

  useEffect(() => {
    if (!yearId) {
      setPrograms([]);
      setProgramId("");
      return;
    }
    let active = true;
    setLoadingPrograms(true);
    apiRequest<{ programs: Program[] }>(`/admin/academic-years/${yearId}/programs`)
      .then((result) => {
        if (!active) return;
        const activePrograms = result.programs.filter((program) => program.status === "active");
        setPrograms(activePrograms);
        setProgramId((current) =>
          activePrograms.some((program) => program.id === current)
            ? current
            : activePrograms.find((program) => program.readyForVoucherGeneration)?.id ?? "",
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(messageOf(requestError));
      })
      .finally(() => {
        if (active) setLoadingPrograms(false);
      });
    return () => {
      active = false;
    };
  }, [yearId]);

  useEffect(() => {
    if (!programId) {
      setCategories([]);
      setCategoryId("");
      return;
    }
    let active = true;
    setLoadingCategories(true);
    apiRequest<{ categories: Category[] }>(`/admin/programs/${programId}/categories`)
      .then((result) => {
        if (!active) return;
        const activeCategories = result.categories.filter((category) => category.status === "active");
        setCategories(activeCategories);
        setCategoryId((current) =>
          activeCategories.some((category) => category.id === current)
            ? current
            : activeCategories[0]?.id ?? "",
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(messageOf(requestError));
      })
      .finally(() => {
        if (active) setLoadingCategories(false);
      });
    return () => {
      active = false;
    };
  }, [programId]);

  useEffect(() => {
    if (printItems.length === 0) return;
    const timer = window.setTimeout(() => window.print(), 250);
    const afterPrint = () => setPrintItems([]);
    window.addEventListener("afterprint", afterPrint, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [printItems]);

  const selectedSchool = schools.find((school) => school.id === schoolId);
  const selectedYear = years.find((year) => year.id === yearId);
  const selectedProgram = programs.find((program) => program.id === programId);
  const selectedCategory = categories.find((category) => category.id === categoryId);
  const filteredVouchers = useMemo(() => {
    const needle = voucherSearch.trim().toLowerCase();
    return needle
      ? vouchers.filter((voucher) =>
          [voucher.serial, voucher.schoolId, voucher.programName, voucher.categoryName]
            .some((value) => value.toLowerCase().includes(needle)),
        )
      : vouchers;
  }, [voucherSearch, vouchers]);

  const requestBody = () => ({
    schoolId,
    programId,
    categoryId,
    quantity: Number(quantity),
    expiresAt,
  });

  const requestPreview = async () => {
    setSaving(true);
    setError("");
    setPreview(null);
    try {
      const result = await apiRequest<{ preview: Preview }>("/admin/voucher-batches/preview", {
        method: "POST",
        csrfToken,
        body: requestBody(),
      });
      setPreview(result.preview);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSaving(false);
    }
  };

  const createBatch = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest<{ batch: Batch }>("/admin/voucher-batches", {
        method: "POST",
        csrfToken,
        body: requestBody(),
      });
      setPreview(null);
      onNotice(`Generated ${result.batch.quantity} vouchers for ${selectedSchool?.name ?? "the selected school"}.`);
      await loadBatchesAndVouchers();
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSaving(false);
    }
  };

  const printBatch = async (batch: Batch) => {
    setError("");
    try {
      const result = await apiRequest<{ vouchers: PrintableVoucher[] }>(
        `/admin/voucher-batches/${batch.id}/print`,
        { method: "POST", csrfToken },
      );
      setPrintItems(result.vouchers);
      onNotice(`Prepared ${result.vouchers.length} vouchers for printing. Older copies of these keys are now invalid.`);
      await loadBatchesAndVouchers();
    } catch (requestError) {
      setError(messageOf(requestError));
    }
  };

  const printOriginal = async (voucher: Voucher) => {
    setError("");
    try {
      const result = await apiRequest<{ voucher: PrintableVoucher }>(
        `/admin/vouchers/${voucher.id}/original-print`,
        { method: "POST", csrfToken },
      );
      setPrintItems([result.voucher]);
      onNotice(`Prepared ${voucher.serial} for printing. Its previous QR and registration key are now invalid.`);
      await loadBatchesAndVouchers();
    } catch (requestError) {
      setError(messageOf(requestError));
    }
  };

  const submitPreview = (event: FormEvent) => {
    event.preventDefault();
    void requestPreview();
  };

  if (loading) {
    return <div className="table-state"><div className="spinner small-spinner" /> Loading voucher generation...</div>;
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PHASE 4 · GENERATION AND ORIGINAL VOUCHERS</div>
          <h1>Voucher Generation</h1>
          <p>Preview the current allocation, then generate and print immutable voucher batches.</p>
        </div>
      </div>
      {error && <div className="inline-error page-error" role="alert">{error}</div>}

      <section className="panel generation-panel">
        <div className="panel-heading">
          <div><div className="eyebrow">NEW VOUCHER BATCH</div><h2>Configure generation</h2></div>
          <span className="revision-badge">Limit: 500 per batch</span>
        </div>
        {schools.length === 0 || years.length === 0 ? (
          <div className="empty-state generation-empty">
            <div className="empty-icon"><Ticket size={21} /></div>
            <h3>{schools.length === 0 ? "No active schools available" : "No active academic years available"}</h3>
            <p>Activate a school and academic year before generating vouchers.</p>
          </div>
        ) : (
          <form className="form-stack generation-form" onSubmit={submitPreview}>
            <div className="generation-fields">
              <label>
                Beneficiary school
                <select required value={schoolId} onChange={(event) => { setSchoolId(event.target.value); setPreview(null); }}>
                  {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
                </select>
              </label>
              <label>
                Academic year
                <select required value={yearId} onChange={(event) => {
                  const nextId = event.target.value;
                  setYearId(nextId);
                  setExpiresAt(years.find((year) => year.id === nextId)?.endsAt ?? "");
                  setPreview(null);
                }}>
                  {years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
                </select>
              </label>
              <label>
                Scholarship program
                <select required value={programId} disabled={loadingPrograms} onChange={(event) => { setProgramId(event.target.value); setPreview(null); }}>
                  <option value="">{loadingPrograms ? "Loading programs..." : "Select a program"}</option>
                  {programs.map((program) => <option key={program.id} value={program.id}>{program.code} · {program.name}{program.readyForVoucherGeneration ? "" : " · Incomplete"}</option>)}
                </select>
              </label>
              <label>
                Scholarship category
                <select required value={categoryId} disabled={!programId || loadingCategories} onChange={(event) => { setCategoryId(event.target.value); setPreview(null); }}>
                  <option value="">{loadingCategories ? "Loading categories..." : "Select a category"}</option>
                  {categories.map((category) => <option key={category.id} value={category.id}>{category.code} · {category.name} · {category.discountPercentage}%</option>)}
                </select>
              </label>
              <label>
                Voucher quantity
                <input type="number" min="1" max="500" step="1" required value={quantity} onChange={(event) => { setQuantity(event.target.value); setPreview(null); }} />
              </label>
              <label>
                Expiration date
                <input type="date" required min={selectedYear?.startsAt} max={selectedYear?.endsAt} value={expiresAt} onChange={(event) => { setExpiresAt(event.target.value); setPreview(null); }} />
              </label>
            </div>
            {selectedProgram && !selectedProgram.readyForVoucherGeneration && (
              <div className="inline-error">This program configuration is incomplete. Finish category and tuition-fee setup before generating vouchers.</div>
            )}
            {selectedCategory && (
              <div className="generation-category-note">
                <span>{selectedCategory.name} discount</span>
                <strong>{selectedCategory.discountPercentage}%</strong>
                <span>applies to tuition only</span>
              </div>
            )}
            <div className="generation-actions">
              <button className="primary-button" disabled={saving || !programId || !categoryId}>
                {saving ? "Checking allocation..." : "Preview batch"} <ArrowUpRight size={16} />
              </button>
            </div>
          </form>
        )}
      </section>

      {preview && (
        <section className="panel preview-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">TRANSACTIONAL PREVIEW</div><h2>Confirm voucher batch</h2></div>
            <span className="revision-badge">Allocation revision {preview.allocation.revision}</span>
          </div>
          <div className="preview-grid">
            <div><span>School</span><strong>{preview.school.name}</strong></div>
            <div><span>Program</span><strong>{preview.program.code} · {preview.program.name}</strong></div>
            <div><span>Academic year</span><strong>{preview.academicYear.name}</strong></div>
            <div><span>Category and discount</span><strong>{preview.category.code} · {preview.category.discountPercentage}%</strong></div>
            <div><span>Tuition fee basis</span><strong>{currency(preview.tuitionFee)}</strong></div>
            <div><span>Configuration snapshot</span><strong>Version {preview.program.configVersion}</strong></div>
            <div><span>Quantity requested</span><strong>{preview.quantity}</strong></div>
            <div><span>Allocation remaining after generation</span><strong>{preview.allocation.availableQuantity - preview.quantity}</strong></div>
            <div><span>Expires</span><strong>{dateLabel(preview.expiresAt)}</strong></div>
          </div>
          <div className="generation-actions">
            <button className="secondary-button" onClick={() => setPreview(null)}>Edit batch</button>
            <button className="primary-button" disabled={saving} onClick={() => void createBatch()}>
              {saving ? "Generating..." : "Generate vouchers"} <Ticket size={16} />
            </button>
          </div>
          <p className="preview-warning">Generation reserves the school allocation immediately. It cannot be undone by changing the allocation later.</p>
        </section>
      )}

      <section className="panel directory-panel phase4-table-panel">
        <div className="directory-toolbar">
          <div className="directory-title"><div className="table-icon"><FileText size={18} /></div><div><h2>Generated batches</h2><span>Newest 50 batches</span></div></div>
        </div>
        {batches.length === 0 ? (
          <div className="empty-state"><div className="empty-icon"><FileText size={21} /></div><h3>No batches generated</h3><p>Generated voucher batches will appear here.</p></div>
        ) : (
          <div className="table-scroll">
            <table className="phase4-table">
              <thead><tr><th>SCHOOL</th><th>PROGRAM / CATEGORY</th><th>QUANTITY</th><th>CONFIG</th><th>EXPIRES</th><th>CREATED</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.id}>
                    <td><strong>{batch.schoolName}</strong></td>
                    <td><strong>{batch.programCode}</strong><span className="table-subline">{batch.categoryCode} · {batch.categoryName}</span></td>
                    <td>{batch.voucherCount} vouchers</td>
                    <td>v{batch.configVersion}</td>
                    <td>{dateLabel(batch.expiresAt)}</td>
                    <td>{dateTimeLabel(batch.createdAt)}</td>
                    <td><button className="action-button" onClick={() => void printBatch(batch)}><Printer size={14} /> Print batch</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel directory-panel phase4-table-panel">
        <div className="directory-toolbar">
          <div className="directory-title"><div className="table-icon"><Ticket size={18} /></div><div><h2>Voucher serials</h2><span>Newest 50 vouchers</span></div></div>
          <label className="search-field"><Search size={16} /><input value={voucherSearch} onChange={(event) => setVoucherSearch(event.target.value)} placeholder="Search serials..." /></label>
        </div>
        {filteredVouchers.length === 0 ? (
          <div className="empty-state"><div className="empty-icon"><Ticket size={21} /></div><h3>{voucherSearch ? "No matching vouchers" : "No vouchers available"}</h3><p>{voucherSearch ? "Try a different search term." : "Create a voucher batch to see generated serials."}</p></div>
        ) : (
          <div className="table-scroll">
            <table className="phase4-table">
              <thead><tr><th>SERIAL</th><th>SCHOOL</th><th>PROGRAM / CATEGORY</th><th>STATUS</th><th>EXPIRES</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {filteredVouchers.map((voucher) => (
                  <tr key={voucher.id}>
                    <td><strong className="voucher-serial">{voucher.serial}</strong></td>
                    <td>{batches.find((batch) => batch.schoolId === voucher.schoolId)?.schoolName ?? "School"}</td>
                    <td><strong>{voucher.programCode}</strong><span className="table-subline">{voucher.categoryCode} · {voucher.discountPercentage}%</span></td>
                    <td><span className={`status-badge ${voucher.status === "issued" ? "active" : voucher.status === "cancelled" ? "inactive" : "pending-status"}`}><span className="status-dot" />{voucher.status}</span></td>
                    <td>{dateLabel(voucher.expiresAt)}</td>
                    <td>{voucher.status === "issued" && <button className="action-button" onClick={() => void printOriginal(voucher)}><Printer size={14} /> Original print</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="phase-note"><CircleHelp size={16} /><span>The QR code opens a public status page that shows the school-assigned beneficiary name, or the unassigned message. Anyone with the QR link can see that name. Each print rotates the QR and registration key, invalidating prior copies.</span></div>

      {printItems.length > 0 && (
        <section className="print-sheet" aria-label="Printable scholarship vouchers">
          <header className="print-sheet-heading">
            <div className="print-sheet-brand">
              <img className="print-sheet-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
              <div className="print-sheet-brand-copy">
                <strong>EXACT Colleges of Asia</strong>
                <span>Scholarship Voucher Management System</span>
              </div>
            </div>
            <button className="secondary-button no-print" onClick={() => window.print()}><Printer size={15} /> Print</button>
          </header>
          <div className="print-voucher-grid">
            {printItems.map((voucher) => (
              <article className="print-voucher" key={`${voucher.id}-${voucher.secretRevision}`}>
                <div className="print-voucher-brand">
                  <span className="print-voucher-brand-label"><img className="print-voucher-logo" src="/eca-logo.png" alt="" />ECA SCHOLARSHIP VOUCHER</span>
                  <strong>{voucher.academicYear}</strong>
                </div>
                <div className="print-voucher-serial">{voucher.serial}</div>
                <div className="print-voucher-content">
                  <div className="print-voucher-details">
                    <div className="eyebrow">BENEFICIARY SCHOOL</div><strong>{voucher.schoolName}</strong>
                    <div className="eyebrow print-spaced">SCHOLARSHIP PROGRAM</div><strong>{voucher.programCode} · {voucher.programName}</strong>
                    <div className="eyebrow print-spaced">CATEGORY</div><strong>{voucher.categoryCode} · {voucher.categoryName}</strong>
                    <div className="print-voucher-facts"><span>Tuition fee<strong>{currency(voucher.tuitionFee)}</strong></span><span>Tuition discount<strong>{voucher.discountPercentage}%</strong></span><span>Discount value<strong>{currency(discountAmount(voucher.tuitionFee, voucher.discountPercentage))}</strong></span></div>
                    <div className="print-voucher-expiry">Valid through <strong>{dateLabel(voucher.expiresAt)}</strong></div>
                  </div>
                  <img className="print-qr" src={voucher.qrCode} alt={`QR code for ${voucher.serial}`} />
                </div>
                <div className="print-registration-key"><span>ONE-TIME REGISTRATION KEY</span><code>{voucher.registrationKey}</code></div>
                <footer>The QR page shows the assigned beneficiary name publicly. Keep this voucher and registration key secure. A reprint invalidates earlier copies.</footer>
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
