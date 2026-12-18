import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  CircleHelp,
  GraduationCap,
  Percent,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import { apiRequest } from "./api";
import type { ReactNode } from "react";

type Tab = "years" | "programs" | "categories" | "tuition";

interface AcademicYear {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  status: "active" | "inactive";
  programCount: number;
}

interface Program {
  id: string;
  academicYearId: string;
  code: string;
  name: string;
  description: string;
  status: "active" | "inactive";
  currentConfigVersion: number;
  currentSnapshotId: string | null;
  readyForVoucherGeneration?: boolean;
}

interface Category {
  id: string;
  programId: string;
  code: string;
  name: string;
  discountPercentage: number;
  status: "active" | "inactive";
}

interface TuitionConfig {
  revision: number;
  mode: "common" | "category_specific";
  commonTuitionFee: number | null;
  categoryFees: Array<{ categoryId: string; tuitionFee: number }>;
  readyForVoucherGeneration: boolean;
  createdAt: string;
}

interface ConfigSnapshot {
  id: string;
  version: number;
  program: { code: string; name: string; status: string };
  categories: Array<{
    id: string;
    code: string;
    name: string;
    discountPercentage: number;
    status: string;
  }>;
  tuitionFee: {
    mode: string;
    commonTuitionFee: number | null;
    categoryFees: Array<{ categoryId: string; tuitionFee: number }>;
  } | null;
  readyForVoucherGeneration: boolean;
  createdAt: string;
}

const tabItems: Array<{ id: Tab; label: string; icon: typeof CalendarDays }> = [
  { id: "years", label: "Academic Years", icon: CalendarDays },
  { id: "programs", label: "Scholarship Programs", icon: GraduationCap },
  { id: "categories", label: "Categories & Discounts", icon: Percent },
  { id: "tuition", label: "Tuition Fees", icon: Wallet },
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function dateLabel(date: string): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium" }).format(new Date(date));
}

function isActive(status: "active" | "inactive"): string {
  return `status-badge ${status}`;
}

export default function Phase2Page({
  initialTab,
  csrfToken,
  onNotice,
}: {
  initialTab: Tab;
  csrfToken: string;
  onNotice: (message: string) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedYearId, setSelectedYearId] = useState("");
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [pageError, setPageError] = useState("");
  const [yearsLoading, setYearsLoading] = useState(true);

  const loadYears = useCallback(async (preferredId?: string) => {
    setYearsLoading(true);
    setPageError("");
    try {
      const result = await apiRequest<{ academicYears: AcademicYear[] }>("/admin/academic-years");
      setYears(result.academicYears);
      setSelectedYearId((current) => {
        const desired = preferredId || current;
        if (desired && result.academicYears.some((year) => year.id === desired)) return desired;
        return result.academicYears[0]?.id ?? "";
      });
    } catch (error) {
      setPageError(errorText(error));
    } finally {
      setYearsLoading(false);
    }
  }, []);

  const loadPrograms = useCallback(async (yearId: string, preferredId?: string) => {
    if (!yearId) {
      setPrograms([]);
      setSelectedProgramId("");
      return;
    }
    try {
      const result = await apiRequest<{ programs: Program[] }>(
        `/admin/academic-years/${yearId}/programs`,
      );
      setPrograms(result.programs);
      setSelectedProgramId((current) => {
        const desired = preferredId || current;
        if (desired && result.programs.some((program) => program.id === desired)) return desired;
        return result.programs[0]?.id ?? "";
      });
    } catch (error) {
      setPageError(errorText(error));
    }
  }, []);

  const loadCategories = useCallback(async (programId: string) => {
    if (!programId) {
      setCategories([]);
      return;
    }
    try {
      const result = await apiRequest<{ categories: Category[] }>(
        `/admin/programs/${programId}/categories`,
      );
      setCategories(result.categories);
    } catch (error) {
      setPageError(errorText(error));
    }
  }, []);

  useEffect(() => {
    void loadYears();
  }, [loadYears]);

  useEffect(() => {
    void loadPrograms(selectedYearId);
  }, [loadPrograms, selectedYearId]);

  useEffect(() => {
    void loadCategories(selectedProgramId);
  }, [loadCategories, selectedProgramId]);

  const selectedYear = years.find((year) => year.id === selectedYearId);
  const selectedProgram = programs.find((program) => program.id === selectedProgramId);

  return (
    <>
      <header className="page-heading phase2-heading">
        <div>
          <div className="eyebrow">SCHOLARSHIP CONFIGURATION · PHASE 2</div>
          <h1>Academic years &amp; programs</h1>
          <p>Configure independent scholarship settings for each academic year.</p>
        </div>
        <span className="phase2-lock-note"><Check size={15} /> Changes create preserved configuration versions</span>
      </header>

      <div className="config-tabs" role="tablist" aria-label="Scholarship configuration sections">
        {tabItems.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`config-tab ${tab === id ? "selected" : ""}`}
            onClick={() => setTab(id)}
            role="tab"
            aria-selected={tab === id}
          >
            <Icon size={16} /><span>{label}</span>
          </button>
        ))}
      </div>

      {pageError && <div className="inline-error config-error" role="alert">{pageError}</div>}
      {tab !== "years" && (
        <div className="config-selectors">
          <label>
            Academic year
            <select
              value={selectedYearId}
              onChange={(event) => {
                setSelectedYearId(event.target.value);
                setSelectedProgramId("");
              }}
              disabled={yearsLoading || years.length === 0}
            >
              {years.length === 0 && <option value="">Create an academic year first</option>}
              {years.map((year) => (
                <option key={year.id} value={year.id}>{year.name}</option>
              ))}
            </select>
          </label>
          {tab !== "programs" && (
            <label>
              Scholarship program
              <select
                value={selectedProgramId}
                onChange={(event) => setSelectedProgramId(event.target.value)}
                disabled={!selectedYearId || programs.length === 0}
              >
                {programs.length === 0 && <option value="">Create a program first</option>}
                {programs.map((program) => (
                  <option key={program.id} value={program.id}>
                    {program.code} · {program.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {tab === "years" && (
        <AcademicYearsTab
          years={years}
          loading={yearsLoading}
          csrfToken={csrfToken}
          onRefresh={loadYears}
          onNotice={onNotice}
          onError={setPageError}
        />
      )}
      {tab === "programs" && (
        <ProgramsTab
          year={selectedYear}
          programs={programs}
          csrfToken={csrfToken}
          onRefresh={(preferredId) => loadPrograms(selectedYearId, preferredId)}
          onNotice={onNotice}
          onError={setPageError}
          onConfigureCategories={() => setTab("categories")}
        />
      )}
      {tab === "categories" && (
        <CategoriesTab
          program={selectedProgram}
          categories={categories}
          csrfToken={csrfToken}
          onRefresh={async () => {
            await Promise.all([
              loadCategories(selectedProgramId),
              loadPrograms(selectedYearId, selectedProgramId),
            ]);
          }}
          onNotice={onNotice}
          onError={setPageError}
        />
      )}
      {tab === "tuition" && (
        <TuitionFeesTab
          program={selectedProgram}
          categories={categories}
          csrfToken={csrfToken}
          onRefresh={async () => {
            await loadPrograms(selectedYearId, selectedProgramId);
          }}
          onNotice={onNotice}
          onError={setPageError}
        />
      )}
      <div className="phase-note">
        <CircleHelp size={16} />
        <span>
          Historical configuration snapshots are read-only. Voucher generation will use a specific
          locked snapshot in a later phase.
        </span>
      </div>
    </>
  );
}

function AcademicYearsTab({
  years,
  loading,
  csrfToken,
  onRefresh,
  onNotice,
  onError,
}: {
  years: AcademicYear[];
  loading: boolean;
  csrfToken: string;
  onRefresh: (preferredId?: string) => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<AcademicYear | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const changeStatus = async (year: AcademicYear) => {
    try {
      await apiRequest(`/admin/academic-years/${year.id}`, {
        method: "PATCH",
        csrfToken,
        body: { status: year.status === "active" ? "inactive" : "active" },
      });
      onNotice(`${year.name} was ${year.status === "active" ? "deactivated" : "activated"}.`);
      await onRefresh();
    } catch (error) {
      onError(errorText(error));
    }
  };

  return (
    <>
      <section className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><CalendarDays size={18} /></div>
            <div><h2>Academic year configurations</h2><span>{years.length} configured</span></div>
          </div>
          <button className="primary-button" onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus size={16} /> Add academic year
          </button>
        </div>
        {loading ? <TableLoading /> : years.length === 0 ? (
          <EmptyState
            title="No academic years yet"
            description="Create an academic year to start configuring scholarship programs."
            onAdd={() => { setEditing(null); setDialogOpen(true); }}
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>ACADEMIC YEAR</th><th>DATE RANGE</th><th>PROGRAMS</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {years.map((year) => (
                  <tr key={year.id}>
                    <td><div className="school-cell"><div className="school-avatar"><CalendarDays size={15} /></div><div><strong>{year.name}</strong><span>Independent configuration</span></div></div></td>
                    <td className="date-cell">{dateLabel(year.startsAt)} – {dateLabel(year.endsAt)}</td>
                    <td>{year.programCount}</td>
                    <td><span className={isActive(year.status)}><span className="status-dot" />{year.status}</span></td>
                    <td><div className="row-actions">
                      <button className="action-button" onClick={() => { setEditing(year); setDialogOpen(true); }}>Edit</button>
                      <button className="action-button" onClick={() => void changeStatus(year)}>
                        {year.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {dialogOpen && (
        <YearDialog
          year={editing}
          onClose={() => setDialogOpen(false)}
          onSave={async (values) => {
            try {
              const result = editing
                ? await apiRequest<{ academicYear: AcademicYear }>(
                    `/admin/academic-years/${editing.id}`,
                    { method: "PATCH", csrfToken, body: values },
                  )
                : await apiRequest<{ academicYear: AcademicYear }>("/admin/academic-years", {
                    method: "POST",
                    csrfToken,
                    body: values,
                  });
              await onRefresh(result.academicYear.id);
              onNotice(editing ? "Academic year updated." : "Academic year created.");
              setDialogOpen(false);
            } catch (error) {
              onError(errorText(error));
              throw error;
            }
          }}
        />
      )}
    </>
  );
}

function ProgramsTab({
  year,
  programs,
  csrfToken,
  onRefresh,
  onNotice,
  onError,
  onConfigureCategories,
}: {
  year?: AcademicYear;
  programs: Program[];
  csrfToken: string;
  onRefresh: (preferredId?: string) => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onConfigureCategories: () => void;
}) {
  const [editing, setEditing] = useState<Program | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const changeStatus = async (program: Program) => {
    try {
      await apiRequest(`/admin/programs/${program.id}`, {
        method: "PATCH",
        csrfToken,
        body: { status: program.status === "active" ? "inactive" : "active" },
      });
      onNotice(`${program.name} was ${program.status === "active" ? "deactivated" : "activated"}.`);
      await onRefresh(program.id);
    } catch (error) {
      onError(errorText(error));
    }
  };

  return (
    <>
      <section className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><GraduationCap size={18} /></div>
            <div>
              <h2>Programs {year ? `· ${year.name}` : ""}</h2>
              <span>{programs.length} configured for this year</span>
            </div>
          </div>
          <button className="primary-button" disabled={!year} onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus size={16} /> Add program
          </button>
        </div>
        {!year ? <EmptyState title="Create an academic year first" description="Scholarship programs are configured independently for each year." /> : programs.length === 0 ? (
          <EmptyState
            title="No scholarship programs yet"
            description={`Create the first program for ${year.name}.`}
            onAdd={() => { setEditing(null); setDialogOpen(true); }}
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>PROGRAM</th><th>CONFIGURATION</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {programs.map((program) => (
                  <tr key={program.id}>
                    <td><div className="school-cell"><div className="school-avatar"><GraduationCap size={15} /></div><div><strong>{program.name}</strong><span>{program.code} {program.description ? `· ${program.description}` : ""}</span></div></div></td>
                    <td><span className={`status-badge ${program.readyForVoucherGeneration ? "active" : "inactive"}`}>
                      <span className="status-dot" />{program.readyForVoucherGeneration ? "Ready" : `Version ${program.currentConfigVersion} · Incomplete`}
                    </span></td>
                    <td><span className={isActive(program.status)}><span className="status-dot" />{program.status}</span></td>
                    <td><div className="row-actions">
                      <button className="action-button" onClick={() => { setEditing(program); setDialogOpen(true); }}>Edit</button>
                      <button className="action-button" onClick={onConfigureCategories}>Categories &amp; fees</button>
                      <button className="action-button" onClick={() => void changeStatus(program)}>
                        {program.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {dialogOpen && year && (
        <ProgramDialog
          program={editing}
          onClose={() => setDialogOpen(false)}
          onSave={async (values) => {
            try {
              const result = editing
                ? await apiRequest<{ program: Program }>(`/admin/programs/${editing.id}`, {
                    method: "PATCH",
                    csrfToken,
                    body: values,
                  })
                : await apiRequest<{ program: Program }>(
                    `/admin/academic-years/${year.id}/programs`,
                    { method: "POST", csrfToken, body: values },
                  );
              await onRefresh(result.program.id);
              onNotice(editing ? "Scholarship program updated." : "Scholarship program created.");
              setDialogOpen(false);
            } catch (error) {
              onError(errorText(error));
              throw error;
            }
          }}
        />
      )}
    </>
  );
}

function CategoriesTab({
  program,
  categories,
  csrfToken,
  onRefresh,
  onNotice,
  onError,
}: {
  program?: Program;
  categories: Category[];
  csrfToken: string;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<Category | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const changeStatus = async (category: Category) => {
    try {
      await apiRequest(`/admin/categories/${category.id}`, {
        method: "PATCH",
        csrfToken,
        body: { status: category.status === "active" ? "inactive" : "active" },
      });
      onNotice(`${category.name} was ${category.status === "active" ? "deactivated" : "activated"}.`);
      await onRefresh();
    } catch (error) {
      onError(errorText(error));
    }
  };

  return (
    <>
      <section className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><Percent size={18} /></div>
            <div><h2>Scholarship categories</h2><span>{program ? program.name : "Select a program"}</span></div>
          </div>
          <button className="primary-button" disabled={!program} onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus size={16} /> Add category
          </button>
        </div>
        {!program ? <EmptyState title="Create a scholarship program first" description="Each category and discount rate belongs to one program." /> : categories.length === 0 ? (
          <EmptyState
            title="No categories configured"
            description="Add at least one active category before completing this program configuration."
            onAdd={() => { setEditing(null); setDialogOpen(true); }}
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>CATEGORY</th><th>DISCOUNT</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id}>
                    <td><div className="school-cell"><div className="school-avatar"><Percent size={14} /></div><div><strong>{category.name}</strong><span>{category.code}</span></div></div></td>
                    <td><strong className="discount-number">{category.discountPercentage}%</strong></td>
                    <td><span className={isActive(category.status)}><span className="status-dot" />{category.status}</span></td>
                    <td><div className="row-actions">
                      <button className="action-button" onClick={() => { setEditing(category); setDialogOpen(true); }}>Edit</button>
                      <button className="action-button" onClick={() => void changeStatus(category)}>
                        {category.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="phase-note"><Percent size={16} /><span>Discount percentages apply to tuition fees only, not miscellaneous or laboratory fees.</span></div>
      {dialogOpen && program && (
        <CategoryDialog
          category={editing}
          onClose={() => setDialogOpen(false)}
          onSave={async (values) => {
            try {
              if (editing) {
                await apiRequest(`/admin/categories/${editing.id}`, {
                  method: "PATCH",
                  csrfToken,
                  body: values,
                });
              } else {
                await apiRequest(`/admin/programs/${program.id}/categories`, {
                  method: "POST",
                  csrfToken,
                  body: values,
                });
              }
              await onRefresh();
              onNotice(editing ? "Category and discount updated." : "Scholarship category created.");
              setDialogOpen(false);
            } catch (error) {
              onError(errorText(error));
              throw error;
            }
          }}
        />
      )}
    </>
  );
}

function TuitionFeesTab({
  program,
  categories,
  csrfToken,
  onRefresh,
  onNotice,
  onError,
}: {
  program?: Program;
  categories: Category[];
  csrfToken: string;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [mode, setMode] = useState<"common" | "category_specific">("common");
  const [commonFee, setCommonFee] = useState("");
  const [categoryFees, setCategoryFees] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<TuitionConfig | null>(null);
  const [snapshots, setSnapshots] = useState<ConfigSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadConfig = useCallback(async () => {
    if (!program) {
      setCurrent(null);
      setSnapshots([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [configResult, snapshotResult] = await Promise.all([
        apiRequest<{ config: TuitionConfig | null }>(
          `/admin/programs/${program.id}/tuition-fee-config`,
        ),
        apiRequest<{ snapshots: ConfigSnapshot[] }>(
          `/admin/programs/${program.id}/config-snapshots`,
        ),
      ]);
      const config = configResult.config;
      setCurrent(config);
      setMode(config?.mode ?? "common");
      setCommonFee(config?.commonTuitionFee?.toString() ?? "");
      setCategoryFees(
        Object.fromEntries(
          config?.categoryFees.map((fee) => [fee.categoryId, fee.tuitionFee.toString()]) ?? [],
        ),
      );
      setSnapshots(snapshotResult.snapshots);
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setLoading(false);
    }
  }, [program]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const activeCategories = categories.filter((category) => category.status === "active");
  const updateCategoryFee = (categoryId: string, value: string) => {
    setCategoryFees((currentFees) => ({ ...currentFees, [categoryId]: value }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!program) return;
    setSaving(true);
    setError("");
    const body =
      mode === "common"
        ? { mode, commonTuitionFee: Number(commonFee), categoryFees: [] }
        : {
            mode,
            categoryFees: activeCategories
              .filter((category) => categoryFees[category.id]?.trim())
              .map((category) => ({
                categoryId: category.id,
                tuitionFee: Number(categoryFees[category.id]),
              })),
          };
    try {
      const result = await apiRequest<{ config: TuitionConfig }>(
        `/admin/programs/${program.id}/tuition-fee-config`,
        { method: "PUT", csrfToken, body },
      );
      setCurrent(result.config);
      await loadConfig();
      await onRefresh();
      onNotice("Tuition fee saved as a new immutable configuration revision.");
    } catch (requestError) {
      const message = errorText(requestError);
      setError(message);
      onError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="panel tuition-panel">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><Wallet size={18} /></div>
            <div><h2>Tuition fee basis</h2><span>{program ? `${program.code} · ${program.name}` : "Select a program"}</span></div>
          </div>
          {current && <span className="revision-badge">Revision {current.revision}</span>}
        </div>
        {!program ? (
          <EmptyState title="Create a scholarship program first" description="Tuition fee configuration belongs to a specific program and academic year." />
        ) : (
          <form className="tuition-form" onSubmit={(event) => void submit(event)}>
            <p className="tuition-intro">Choose one fee model. Amounts are stored in centavos and included in immutable program snapshots.</p>
            <div className="fee-mode-grid">
              <label className={`fee-mode-card ${mode === "common" ? "selected" : ""}`}>
                <input type="radio" name="tuition-mode" value="common" checked={mode === "common"} onChange={() => setMode("common")} />
                <span className="fee-mode-icon"><Wallet size={18} /></span>
                <strong>Common tuition fee</strong>
                <small>One tuition amount applies to every category in this program.</small>
              </label>
              <label className={`fee-mode-card ${mode === "category_specific" ? "selected" : ""}`}>
                <input type="radio" name="tuition-mode" value="category_specific" checked={mode === "category_specific"} onChange={() => setMode("category_specific")} />
                <span className="fee-mode-icon"><Percent size={18} /></span>
                <strong>Category-specific fees</strong>
                <small>Set a separate tuition amount for each active category.</small>
              </label>
            </div>

            {mode === "common" ? (
              <label className="fee-input-label">
                Common tuition fee (PHP)
                <div className="currency-input"><span>₱</span><input type="number" min="0.01" max="100000000" step="0.01" required value={commonFee} onChange={(event) => setCommonFee(event.target.value)} placeholder="e.g. 20000.00" /></div>
              </label>
            ) : activeCategories.length === 0 ? (
              <div className="inline-error">Add an active category before configuring category-specific fees.</div>
            ) : (
              <div className="fee-category-list">
                {activeCategories.map((category) => (
                  <label key={category.id} className="fee-category-row">
                    <span><strong>{category.name}</strong><small>{category.discountPercentage}% discount · {category.code}</small></span>
                    <div className="currency-input"><span>₱</span><input type="number" min="0.01" max="100000000" step="0.01" value={categoryFees[category.id] ?? ""} onChange={(event) => updateCategoryFee(category.id, event.target.value)} placeholder="Tuition fee" /></div>
                  </label>
                ))}
              </div>
            )}

            {error && <div className="inline-error" role="alert">{error}</div>}
            <div className="tuition-footer">
              {current?.readyForVoucherGeneration ? (
                <span className="status-badge active"><span className="status-dot" />Configuration complete</span>
              ) : (
                <span className="status-badge inactive"><span className="status-dot" />Incomplete · voucher generation blocked</span>
              )}
              <button className="primary-button" disabled={saving || loading || (mode === "category_specific" && activeCategories.length === 0)}>
                {saving ? "Saving..." : current ? "Save new revision" : "Save tuition fees"} <ArrowUpRight size={16} />
              </button>
            </div>
          </form>
        )}
      </section>

      {program && (
        <section className="panel snapshot-panel">
          <div className="directory-toolbar">
            <div className="directory-title">
              <div className="table-icon"><Check size={17} /></div>
              <div><h2>Configuration history</h2><span>Previously published values are retained and cannot be edited.</span></div>
            </div>
            <span className="revision-badge">{snapshots.length} {snapshots.length === 1 ? "version" : "versions"}</span>
          </div>
          {loading ? <TableLoading /> : snapshots.length === 0 ? (
            <div className="snapshot-empty">Configuration history appears after a program is created.</div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th>VERSION</th><th>PROGRAM</th><th>CATEGORIES</th><th>TUITION MODEL</th><th>GENERATION</th><th>CREATED</th></tr></thead>
                <tbody>
                  {snapshots.map((snapshot) => (
                    <tr key={snapshot.id}>
                      <td><span className="revision-badge">v{snapshot.version}</span></td>
                      <td><div className="contact-cell"><strong>{snapshot.program.name}</strong><span>{snapshot.program.code}</span></div></td>
                      <td>{snapshot.categories.length}</td>
                      <td>{snapshot.tuitionFee?.mode === "common" ? "Common" : snapshot.tuitionFee ? "By category" : "Not configured"}</td>
                      <td><span className={`status-badge ${snapshot.readyForVoucherGeneration ? "active" : "inactive"}`}><span className="status-dot" />{snapshot.readyForVoucherGeneration ? "Ready" : "Incomplete"}</span></td>
                      <td className="date-cell">{dateLabel(snapshot.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function YearDialog({
  year,
  onClose,
  onSave,
}: {
  year: AcademicYear | null;
  onClose: () => void;
  onSave: (values: { name: string; startsAt: string; endsAt: string; status?: string }) => Promise<void>;
}) {
  const [name, setName] = useState(year?.name ?? "");
  const [startsAt, setStartsAt] = useState(year?.startsAt.slice(0, 10) ?? "");
  const [endsAt, setEndsAt] = useState(year?.endsAt.slice(0, 10) ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave({ name, startsAt, endsAt });
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={year ? "Edit academic year" : "Create academic year"} onClose={onClose}>
      <p className="modal-description">Each academic year keeps its own programs, discounts, tuition rates, and configuration history.</p>
      <form className="form-stack dialog-form" onSubmit={(event) => void submit(event)}>
        <label>Academic year name<input required minLength={4} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="2026–2027" /></label>
        <div className="two-fields">
          <label>Start date<input type="date" required value={startsAt} onChange={(event) => setStartsAt(event.target.value)} /></label>
          <label>End date<input type="date" required value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></label>
        </div>
        {error && <div className="inline-error">{error}</div>}
        <DialogActions
          saving={saving}
          submitLabel={year ? "Save changes" : "Create academic year"}
          onCancel={onClose}
        />
      </form>
    </Modal>
  );
}

function ProgramDialog({
  program,
  onClose,
  onSave,
}: {
  program: Program | null;
  onClose: () => void;
  onSave: (values: { code: string; name: string; description: string }) => Promise<void>;
}) {
  const [code, setCode] = useState(program?.code ?? "");
  const [name, setName] = useState(program?.name ?? "");
  const [description, setDescription] = useState(program?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave({ code, name, description });
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={program ? "Edit scholarship program" : "Create scholarship program"} onClose={onClose}>
      <p className="modal-description">Program settings are scoped to the selected academic year. Changes create a new historical snapshot.</p>
      <form className="form-stack dialog-form" onSubmit={(event) => void submit(event)}>
        <div className="two-fields">
          <label>Program code<input required minLength={2} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_-]*" value={code} onChange={(event) => setCode(event.target.value)} placeholder="ECA-SCHOLAR" /></label>
          <label>Program name<input required minLength={2} maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="ECA Scholarship" /></label>
        </div>
        <label>Description <span className="optional-label">Optional</span><textarea maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Briefly describe this scholarship program." /></label>
        {error && <div className="inline-error">{error}</div>}
        <DialogActions
          saving={saving}
          submitLabel={program ? "Save changes" : "Create program"}
          onCancel={onClose}
        />
      </form>
    </Modal>
  );
}

function CategoryDialog({
  category,
  onClose,
  onSave,
}: {
  category: Category | null;
  onClose: () => void;
  onSave: (values: { code: string; name: string; discountPercentage: number }) => Promise<void>;
}) {
  const [code, setCode] = useState(category?.code ?? "");
  const [name, setName] = useState(category?.name ?? "");
  const [discount, setDiscount] = useState(category?.discountPercentage.toString() ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave({ code, name, discountPercentage: Number(discount) });
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={category ? "Edit scholarship category" : "Add scholarship category"} onClose={onClose}>
      <p className="modal-description">Set the discount percentage for tuition fees only. Up to two decimal places are supported.</p>
      <form className="form-stack dialog-form" onSubmit={(event) => void submit(event)}>
        <div className="two-fields">
          <label>Category code<input required minLength={2} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_-]*" value={code} onChange={(event) => setCode(event.target.value)} placeholder="CATEGORY-A" /></label>
          <label>Category name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Academic Excellence" /></label>
        </div>
        <label>Tuition discount percentage<input type="number" required min="0" max="100" step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} placeholder="50" /></label>
        {error && <div className="inline-error">{error}</div>}
        <DialogActions
          saving={saving}
          submitLabel={category ? "Save changes" : "Add category"}
          onCancel={onClose}
        />
      </form>
    </Modal>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header"><div><div className="eyebrow">PHASE 2 CONFIGURATION</div><h2>{title}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>
        {children}
      </section>
    </div>
  );
}

function DialogActions({
  saving,
  submitLabel,
  onCancel,
}: {
  saving: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="modal-actions">
      <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
      <button className="primary-button" disabled={saving}>{saving ? "Saving..." : submitLabel} <ArrowUpRight size={16} /></button>
    </div>
  );
}

function TableLoading() {
  return <div className="table-state"><div className="spinner small-spinner" /> Loading configuration...</div>;
}

function EmptyState({
  title,
  description,
  onAdd,
}: {
  title: string;
  description: string;
  onAdd?: () => void;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><GraduationCap size={21} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      {onAdd && <button className="secondary-button" onClick={onAdd}><Plus size={15} /> Get started</button>}
    </div>
  );
}
