import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Building2,
  Boxes,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardCheck,
  CircleHelp,
  KeyRound,
  LayoutDashboard,
  LogOut,
  GraduationCap,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Ticket,
  X,
} from "lucide-react";
import { apiRequest, type ApiError } from "./api";
import Phase2Page from "./Phase2Page";
import { AdminAllocationsPage, SchoolInventoryPage } from "./Phase3Page";
import Phase4Page from "./Phase4Page";
import Phase6Page from "./Phase6Page";
import RegistrationReviewPage from "./RegistrationReviewPage";

type Role = "host_admin" | "beneficiary_school";

interface User {
  id: string;
  email: string;
  role: Role;
  schoolId?: string;
  mustChangePassword: boolean;
}

interface School {
  id: string;
  name: string;
  address: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}

interface SchoolFormFields {
  name: string;
  address: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
}

const emptySchool: SchoolFormFields = {
  name: "",
  address: "",
  contactPerson: "",
  contactNumber: "",
  email: "",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
  }).format(new Date(value));
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [csrfToken, setCsrfToken] = useState("");
  const [booting, setBooting] = useState(true);
  const [fatalError, setFatalError] = useState("");
  const [page, setPage] = useState<
    "dashboard" | "schools" | "academic-years" | "scholarships" | "allocations" | "inventory" | "voucher-generation" | "applications" | "reports"
  >("dashboard");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  const acceptSession = useCallback((session: { user: User; csrfToken: string }) => {
    setUser(session.user);
    setCsrfToken(session.csrfToken);
    setFatalError("");
    setChangePasswordOpen(false);
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest<{ user: User; csrfToken: string }>("/auth/me")
      .then((session) => {
        if (active) acceptSession(session);
      })
      .catch((error: ApiError) => {
        if (!active) return;
        if (error.status !== 401) setFatalError(messageOf(error));
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, [acceptSession]);

  const signOut = async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST", csrfToken });
      setActionError("");
      setUser(null);
      setCsrfToken("");
      setPage("dashboard");
    } catch (error) {
      setActionError(messageOf(error));
    }
  };

  if (booting) {
    return <LoadingScreen />;
  }
  if (fatalError && !user) {
    return <MessageScreen message={fatalError} />;
  }
  if (!user) {
    return <LoginScreen onSignedIn={acceptSession} />;
  }
  if (user.mustChangePassword || changePasswordOpen) {
    return (
      <PasswordChangeScreen
        csrfToken={csrfToken}
        onChanged={acceptSession}
        temporary={user.mustChangePassword}
      />
    );
  }

  const isAdmin = user.role === "host_admin";
  const pageTitles = {
    dashboard: "Dashboard",
    schools: "Beneficiary Schools",
    "academic-years": "Academic Years",
    scholarships: "Scholarship Programs",
    allocations: "School Allocations",
    inventory: "Voucher Inventory",
    "voucher-generation": "Voucher Generation",
    applications: "Student Applications",
    reports: "Reports",
  } satisfies Record<typeof page, string>;
  return (
    <div className={`app-shell ${page === "reports" ? "phase6-print-layout" : ""}`}>
      <aside className="sidebar">
        <div className="brand-lockup">
          <img className="brand-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
          <div className="brand-copy">
            <strong>EXACT Colleges of Asia</strong>
            <span>Scholarship Voucher Management System</span>
          </div>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <button
            className={`nav-item ${page === "dashboard" ? "selected" : ""}`}
            onClick={() => setPage("dashboard")}
          >
            <LayoutDashboard size={18} />
            <span>Dashboard</span>
          </button>
          {isAdmin && (
            <button
              className={`nav-item ${page === "schools" ? "selected" : ""}`}
              onClick={() => setPage("schools")}
            >
              <Building2 size={18} />
              <span>Beneficiary Schools</span>
            </button>
          )}
          {isAdmin && (
            <button
              className={`nav-item ${page === "academic-years" ? "selected" : ""}`}
              onClick={() => setPage("academic-years")}
            >
              <CalendarDays size={18} />
              <span>Academic Years</span>
            </button>
          )}
          {isAdmin && (
            <button
              className={`nav-item ${page === "scholarships" ? "selected" : ""}`}
              onClick={() => setPage("scholarships")}
            >
              <GraduationCap size={18} />
              <span>Scholarship Programs</span>
            </button>
          )}
          {isAdmin ? (
            <button
              className={`nav-item ${page === "allocations" ? "selected" : ""}`}
              onClick={() => setPage("allocations")}
            >
              <Boxes size={18} />
              <span>School Allocations</span>
            </button>
          ) : (
            <button
              className={`nav-item ${page === "inventory" ? "selected" : ""}`}
              onClick={() => setPage("inventory")}
            >
              <Boxes size={18} />
              <span>Voucher Inventory</span>
            </button>
          )}
          {isAdmin && (
            <button
              className={`nav-item ${page === "voucher-generation" ? "selected" : ""}`}
              onClick={() => setPage("voucher-generation")}
            >
              <Ticket size={18} />
              <span>Voucher Generation</span>
            </button>
          )}
          <button
            className={`nav-item ${page === "applications" ? "selected" : ""}`}
            onClick={() => setPage("applications")}
          >
            <ClipboardCheck size={18} />
            <span>Student Applications</span>
          </button>
          <button
            className={`nav-item ${page === "reports" ? "selected" : ""}`}
            onClick={() => setPage("reports")}
          >
            <Activity size={18} />
            <span>Reports{isAdmin ? " & Redemption" : ""}</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon"><CircleHelp size={17} /></div>
            <div>
              <strong>Need assistance?</strong>
              <span>Contact your system administrator.</span>
            </div>
          </div>
          <div className="sidebar-version">PHASE 6 · REPORTS & REDEMPTION</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span><span className="crumb-slash">/</span>
            <strong>{pageTitles[page]}</strong>
          </div>
          <div className="topbar-user">
            <div className="user-avatar">{user.email.slice(0, 1).toUpperCase()}</div>
            <div className="user-meta">
              <strong>{isAdmin ? "Host Admin" : "School Account"}</strong>
              <span>{user.email}</span>
            </div>
            <button className="password-button" onClick={() => setChangePasswordOpen(true)}>
              <KeyRound size={15} /><span>Change password</span>
            </button>
            <button className="icon-button" aria-label="Sign out" onClick={() => void signOut()}>
              <LogOut size={18} />
            </button>
          </div>
        </header>
        <div className="page-content">
          {notice && (
            <div className="toast success-toast" role="status">
              <Check size={17} /> {notice}
              <button onClick={() => setNotice("")} aria-label="Dismiss notification"><X size={15} /></button>
            </div>
          )}
          {actionError && (
            <div className="toast error-toast" role="alert">
              {actionError}
              <button onClick={() => setActionError("")} aria-label="Dismiss error"><X size={15} /></button>
            </div>
          )}
          {page === "schools" && isAdmin ? (
            <SchoolsPage
              csrfToken={csrfToken}
              onNotice={setNotice}
            />
          ) : page === "allocations" && isAdmin ? (
            <AdminAllocationsPage csrfToken={csrfToken} onNotice={setNotice} />
          ) : page === "inventory" && !isAdmin ? (
            <SchoolInventoryPage csrfToken={csrfToken} />
          ) : page === "voucher-generation" && isAdmin ? (
            <Phase4Page csrfToken={csrfToken} onNotice={setNotice} />
          ) : page === "applications" ? (
            <RegistrationReviewPage
              csrfToken={csrfToken}
              isAdmin={isAdmin}
              onNotice={setNotice}
            />
          ) : page === "reports" ? (
            <Phase6Page
              csrfToken={csrfToken}
              isAdmin={isAdmin}
              onNotice={setNotice}
            />
          ) : isAdmin && (page === "academic-years" || page === "scholarships") ? (
            <Phase2Page
              key={page}
              initialTab={page === "academic-years" ? "years" : "programs"}
              csrfToken={csrfToken}
              onNotice={setNotice}
            />
          ) : isAdmin ? (
            <AdminDashboard onSchools={() => setPage("schools")} />
          ) : (
            <SchoolDashboard
              user={user}
              onChangePassword={() => setChangePasswordOpen(true)}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function LoadingScreen() {
  return <div className="center-screen"><div className="spinner" /><span>Loading your workspace</span></div>;
}

function MessageScreen({ message }: { message: string }) {
  return (
    <div className="center-screen">
      <div className="message-panel">
        <img className="brand-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
        <h1>Workspace unavailable</h1>
        <p>{message}</p>
        <span>Check your connection and try again.</span>
      </div>
    </div>
  );
}

function LoginScreen({
  onSignedIn,
}: {
  onSignedIn: (session: { user: User; csrfToken: string }) => void;
}) {
  const brandLogoRef = useRef<HTMLImageElement>(null);
  const brandCopyRef = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const logo = brandLogoRef.current;
    const brandCopy = brandCopyRef.current;
    if (!logo || !brandCopy) return;

    const matchLogoToTextHeight = () => {
      const height = brandCopy.getBoundingClientRect().height;
      logo.style.width = `${height}px`;
      logo.style.height = `${height}px`;
    };
    matchLogoToTextHeight();

    const observer = new ResizeObserver(matchLogoToTextHeight);
    observer.observe(brandCopy);
    return () => observer.disconnect();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const session = await apiRequest<{ user: User; csrfToken: string }>("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      onSignedIn(session);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-layout auth-layout-home">
      <section className="auth-aside">
        <div className="auth-brand auth-brand-home">
          <img ref={brandLogoRef} className="brand-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
          <div ref={brandCopyRef} className="brand-copy">
            <strong>EXACT Colleges of Asia</strong>
            <span>Scholarship Voucher</span>
            <span>Management System</span>
          </div>
        </div>
        <div className="auth-aside-copy">
          <div className="eyebrow light-eyebrow"><span /> SCHOLARSHIP SERVICES</div>
          <h1>A more reliable way to support student opportunity.</h1>
          <p>Manage scholarship access with clear controls, accountable records, and a secure school experience.</p>
        </div>
        <div className="auth-aside-footer">A secure workspace for Host Admins and Beneficiary Schools.</div>
        <div className="abstract-orbit orbit-one" /><div className="abstract-orbit orbit-two" />
      </section>
      <section className="auth-main">
        <div className="auth-form-wrap">
          <div className="form-icon"><KeyRound size={20} /></div>
          <div className="eyebrow">WELCOME BACK</div>
          <h2>Sign in to your account</h2>
          <p className="muted">Use the credentials provided by your system administrator.</p>
          <form onSubmit={submit} className="form-stack">
            <label>
              Email address
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@school.edu.ph"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
              />
            </label>
            {error && <div className="inline-error" role="alert">{error}</div>}
            <button className="primary-button full-button" disabled={loading}>
              {loading ? "Signing in..." : "Sign in"} <ArrowUpRight size={17} />
            </button>
          </form>
          <div className="secure-note"><ShieldCheck size={15} /> Protected administrative access</div>
        </div>
        <div className="auth-footer">ECA Scholarship Voucher Management System <span>·</span> Phase 1</div>
      </section>
    </div>
  );
}

function PasswordChangeScreen({
  csrfToken,
  onChanged,
  temporary,
}: {
  csrfToken: string;
  onChanged: (session: { user: User; csrfToken: string }) => void;
  temporary: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const session = await apiRequest<{ user: User; csrfToken: string }>("/auth/password/change", {
        method: "POST",
        csrfToken,
        body: { currentPassword, newPassword },
      });
      onChanged(session);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-layout">
      <section className="auth-aside">
        <div className="auth-brand">
          <img className="brand-logo" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
          <div className="brand-copy">
            <strong>EXACT Colleges of Asia</strong>
            <span>Scholarship Voucher Management System</span>
          </div>
        </div>
        <div className="auth-aside-copy">
          <div className="eyebrow light-eyebrow"><span /> ACCOUNT SECURITY</div>
          <h1>One quick step before you get started.</h1>
          <p>Choose a password only you know to protect your school workspace.</p>
        </div>
        <div className="auth-aside-footer">Your school account is private to your organization.</div>
        <div className="abstract-orbit orbit-one" /><div className="abstract-orbit orbit-two" />
      </section>
      <section className="auth-main">
        <div className="auth-form-wrap">
          <div className="form-icon"><KeyRound size={20} /></div>
          <div className="eyebrow">SECURE YOUR ACCOUNT</div>
          <h2>{temporary ? "Set a new password" : "Change your password"}</h2>
          <p className="muted">Use at least 12 characters. You will need this password the next time you sign in.</p>
          <form onSubmit={submit} className="form-stack">
            <label>Temporary or current password<input type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
            <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
            <label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
            {error && <div className="inline-error" role="alert">{error}</div>}
            <button className="primary-button full-button" disabled={loading}>{loading ? "Saving..." : "Save new password"} <ArrowUpRight size={17} /></button>
          </form>
        </div>
        <div className="auth-footer">ECA Scholarship Voucher Management System <span>·</span> Phase 1</div>
      </section>
    </div>
  );
}

function AdminDashboard({ onSchools }: { onSchools: () => void }) {
  const [schoolCount, setSchoolCount] = useState<number | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    apiRequest<{ pagination: { total: number } }>("/admin/schools?limit=1")
      .then((result) => setSchoolCount(result.pagination.total))
      .catch((error: unknown) => setLoadError(messageOf(error)));
  }, []);

  return (
    <>
      <PageHeading eyebrow="OVERVIEW" title="Good day, Administrator" description="Your scholarship administration workspace is ready." />
      <div className="metrics-grid">
        <div className="metric-card">
          <div className="metric-top"><span>Beneficiary Schools</span><div className="metric-icon blue"><Building2 size={18} /></div></div>
          <div className="metric-value">{schoolCount === null && !loadError ? "…" : schoolCount ?? "—"}</div>
          <div className="metric-foot">School accounts in your workspace</div>
        </div>
        {loadError && <div className="inline-error page-error" role="alert">School count could not be loaded: {loadError}</div>}
        <div className="metric-card muted-metric">
          <div className="metric-top"><span>Scholarship programs</span><div className="metric-icon violet"><Activity size={18} /></div></div>
          <div className="metric-value">—</div>
          <div className="metric-foot">Configured in Scholarship Programs</div>
        </div>
        <div className="metric-card muted-metric">
          <div className="metric-top"><span>Vouchers generated</span><div className="metric-icon teal"><KeyRound size={18} /></div></div>
          <div className="metric-value">—</div>
          <div className="metric-foot">Available in Voucher Generation</div>
        </div>
      </div>
      <section className="panel welcome-panel">
        <div className="welcome-graphic"><ShieldCheck size={28} /></div>
        <div className="welcome-copy">
          <div className="eyebrow">PHASE 1 FOUNDATION</div>
          <h2>Start by setting up beneficiary schools</h2>
          <p>Create school accounts and provide their temporary credentials through a secure channel. Each school changes its password on first sign-in.</p>
          <button className="primary-button" onClick={onSchools}>Manage schools <ArrowUpRight size={16} /></button>
        </div>
        <div className="welcome-checks">
          <div><Check size={15} /><span>Secure sign-in and sessions</span></div>
          <div><Check size={15} /><span>School-specific accounts</span></div>
          <div><Check size={15} /><span>Audited account actions</span></div>
        </div>
      </section>
      <div className="phase-note"><CircleHelp size={16} /><span>Student voucher registrations are available for school review and final Host Admin approval.</span></div>
    </>
  );
}

function SchoolDashboard({
  user,
  onChangePassword,
}: {
  user: User;
  onChangePassword: () => void;
}) {
  const [school, setSchool] = useState<School | null>(null);
  const [allocatedQuantity, setAllocatedQuantity] = useState<number | null>(null);
  const [allocationLoaded, setAllocationLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiRequest<{ school: School }>("/school/profile")
      .then((result) => setSchool(result.school))
      .catch((requestError) => setError(messageOf(requestError)));
    apiRequest<{ allocation: { allocatedQuantity: number } | null }>("/school/dashboard")
      .then((result) => setAllocatedQuantity(result.allocation?.allocatedQuantity ?? null))
      .catch((requestError) => setError(messageOf(requestError)))
      .finally(() => setAllocationLoaded(true));
  }, []);

  return (
    <>
      <PageHeading eyebrow="SCHOOL WORKSPACE" title={school?.name ?? "Your school"} description="Your account is connected to its own beneficiary school workspace." />
      {error && <div className="inline-error">{error}</div>}
      <div className="metrics-grid school-metrics">
        <div className="metric-card"><div className="metric-top"><span>Account status</span><div className="metric-icon teal"><ShieldCheck size={18} /></div></div><div className="status-value"><span className="status-dot" /> Active</div><div className="metric-foot">Managed by your Host Admin</div></div>
        <div className="metric-card"><div className="metric-top"><span>Signed in as</span><div className="metric-icon blue"><Building2 size={18} /></div></div><div className="school-email">{user.email}</div><div className="metric-foot">School account</div></div>
        <div className="metric-card"><div className="metric-top"><span>Voucher allocation</span><div className="metric-icon violet"><Boxes size={18} /></div></div><div className="metric-value">{allocationLoaded ? allocatedQuantity?.toLocaleString("en-PH") ?? "Not assigned" : "…"}</div><div className="metric-foot">Units assigned by your Host Admin</div></div>
      </div>
      {school && (
        <section className="panel profile-panel">
          <div className="panel-heading"><div><div className="eyebrow">ACCOUNT PROFILE</div><h2>School contact information</h2></div><span className="status-badge active">Active account</span></div>
          <div className="profile-grid">
            <ProfileItem label="School name" value={school.name} />
            <ProfileItem label="Contact person" value={school.contactPerson} />
            <ProfileItem label="Email address" value={school.email} />
            <ProfileItem label="Contact number" value={school.contactNumber} />
            <ProfileItem label="School address" value={school.address} />
            <ProfileItem label="Account created" value={dateLabel(school.createdAt)} />
          </div>
        </section>
      )}
      <section className="panel account-security">
        <div className="security-icon"><KeyRound size={19} /></div>
        <div><h3>Password and security</h3><p>Change your account password at any time.</p></div>
        <button className="secondary-button" onClick={onChangePassword}>Change password <ChevronDown size={15} /></button>
      </section>
      <div className="phase-note"><CircleHelp size={16} /><span>Assign each generated voucher to a beneficiary, then review submitted student applications from Student Applications.</span></div>
    </>
  );
}

function ProfileItem({ label, value }: { label: string; value: string }) {
  return <div className="profile-item"><span>{label}</span><strong>{value}</strong></div>;
}

function SchoolsPage({
  csrfToken,
  onNotice,
}: {
  csrfToken: string;
  onNotice: (message: string) => void;
}) {
  const [schools, setSchools] = useState<School[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<School | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState("");

  const query = useMemo(() => search.trim(), [search]);
  const loadSchools = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ schools: School[]; pagination: { total: number } }>(
        `/admin/schools?limit=100${query ? `&search=${encodeURIComponent(query)}` : ""}`,
      );
      setSchools(result.schools);
      setTotal(result.pagination.total);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void loadSchools();
  }, [loadSchools]);

  const saveSchool = async (fields: SchoolFormFields) => {
    setError("");
    try {
      if (editing) {
        await apiRequest(`/admin/schools/${editing.id}`, {
          method: "PATCH",
          csrfToken,
          body: fields,
        });
        onNotice("School information updated.");
      } else {
        const result = await apiRequest<{ temporaryPassword: string }>("/admin/schools", {
          method: "POST",
          csrfToken,
          body: fields,
        });
        setTemporaryPassword(result.temporaryPassword);
      }
      setEditing(null);
      setFormOpen(false);
      await loadSchools();
    } catch (requestError) {
      setError(messageOf(requestError));
      throw requestError;
    }
  };

  const toggleStatus = async (school: School) => {
    try {
      await apiRequest(`/admin/schools/${school.id}/status`, {
        method: "PATCH",
        csrfToken,
        body: { status: school.status === "active" ? "inactive" : "active" },
      });
      onNotice(`${school.name} was ${school.status === "active" ? "deactivated" : "activated"}.`);
      await loadSchools();
    } catch (requestError) {
      setError(messageOf(requestError));
    }
  };

  const resetCredentials = async (school: School) => {
    if (!window.confirm(`Reset credentials for ${school.name}? Their current sessions will end.`)) return;
    try {
      const result = await apiRequest<{ temporaryPassword: string }>(
        `/admin/schools/${school.id}/credentials/reset`,
        { method: "POST", csrfToken },
      );
      setTemporaryPassword(result.temporaryPassword);
    } catch (requestError) {
      setError(messageOf(requestError));
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="SCHOOL DIRECTORY"
        title="Beneficiary Schools"
        description="Create and manage school accounts. Temporary credentials are shown only once."
        action={<button className="primary-button" onClick={() => { setEditing(null); setFormOpen(true); }}><Plus size={17} /> Add school</button>}
      />
      {error && <div className="inline-error page-error" role="alert">{error}</div>}
      <section className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="directory-title"><div className="table-icon"><Building2 size={18} /></div><div><h2>School accounts</h2><span>{total} {total === 1 ? "school" : "schools"} total</span></div></div>
          <label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search schools..." /></label>
        </div>
        {loading ? (
          <div className="table-state"><div className="spinner small-spinner" /> Loading schools...</div>
        ) : schools.length === 0 ? (
          <div className="empty-state"><div className="empty-icon"><Building2 size={21} /></div><h3>{query ? "No matching schools" : "No schools added yet"}</h3><p>{query ? "Try another search term." : "Create the first beneficiary school account to get started."}</p>{!query && <button className="secondary-button" onClick={() => setFormOpen(true)}><Plus size={16} /> Add a school</button>}</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>SCHOOL</th><th>CONTACT</th><th>STATUS</th><th>CREATED</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {schools.map((school) => (
                  <tr key={school.id}>
                    <td><div className="school-cell"><div className="school-avatar">{school.name.slice(0, 1).toUpperCase()}</div><div><strong>{school.name}</strong><span>{school.email}</span></div></div></td>
                    <td><div className="contact-cell"><strong>{school.contactPerson}</strong><span>{school.contactNumber}</span></div></td>
                    <td><span className={`status-badge ${school.status}`}><span className="status-dot" />{school.status}</span></td>
                    <td className="date-cell">{dateLabel(school.createdAt)}</td>
                    <td><div className="row-actions">
                      <button className="action-button" title="Edit school" onClick={() => { setEditing(school); setFormOpen(true); }}>Edit</button>
                      <button className="icon-button table-action" title="Reset credentials" onClick={() => void resetCredentials(school)}><RotateCcw size={15} /></button>
                      <button className="action-button" onClick={() => void toggleStatus(school)}>{school.status === "active" ? "Deactivate" : "Activate"}</button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="phase-note"><CircleHelp size={16} /><span>Manage this school’s voucher allocation from the School Allocations workspace.</span></div>
      {formOpen && (
        <SchoolDialog
          initial={editing ? {
            name: editing.name,
            address: editing.address,
            contactPerson: editing.contactPerson,
            contactNumber: editing.contactNumber,
            email: editing.email,
          } : emptySchool}
          isEditing={editing !== null}
          onClose={() => { setFormOpen(false); setEditing(null); }}
          onSave={saveSchool}
        />
      )}
      {temporaryPassword && (
        <TemporaryPasswordDialog
          value={temporaryPassword}
          onClose={() => setTemporaryPassword("")}
        />
      )}
    </>
  );
}

function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>
      {action}
    </div>
  );
}

function SchoolDialog({
  initial,
  isEditing,
  onClose,
  onSave,
}: {
  initial: SchoolFormFields;
  isEditing: boolean;
  onClose: () => void;
  onSave: (fields: SchoolFormFields) => Promise<void>;
}) {
  const [fields, setFields] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const update = (key: keyof SchoolFormFields, value: string) => {
    setFields((current) => ({ ...current, [key]: value }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave(fields);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="school-dialog-title">
        <div className="modal-header"><div><div className="eyebrow">{isEditing ? "SCHOOL PROFILE" : "NEW ACCOUNT"}</div><h2 id="school-dialog-title">{isEditing ? "Edit school" : "Add beneficiary school"}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>
        <p className="modal-description">{isEditing ? "Update the school contact and account information." : "A temporary password will be generated. Share it through a secure channel."}</p>
        <form className="form-stack dialog-form" onSubmit={(event) => void submit(event)}>
          <label>School name<input required minLength={2} maxLength={160} value={fields.name} onChange={(event) => update("name", event.target.value)} /></label>
          <label>School address<input required minLength={3} maxLength={500} value={fields.address} onChange={(event) => update("address", event.target.value)} /></label>
          <div className="two-fields">
            <label>Contact person<input required minLength={2} maxLength={160} value={fields.contactPerson} onChange={(event) => update("contactPerson", event.target.value)} /></label>
            <label>Contact number<input required minLength={5} maxLength={40} value={fields.contactNumber} onChange={(event) => update("contactNumber", event.target.value)} /></label>
          </div>
          <label>Account email<input type="email" required maxLength={254} value={fields.email} onChange={(event) => update("email", event.target.value)} /></label>
          {error && <div className="inline-error">{error}</div>}
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? "Saving..." : isEditing ? "Save changes" : "Create school account"} <ArrowUpRight size={16} /></button></div>
        </form>
      </section>
    </div>
  );
}

function TemporaryPasswordDialog({ value, onClose }: { value: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setCopyError("");
    } catch {
      setCopyError("Clipboard access is unavailable. Select and copy the password manually.");
    }
  };
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal-card credential-modal" role="dialog" aria-modal="true" aria-labelledby="credential-title">
        <div className="success-orb"><Check size={20} /></div>
        <div className="eyebrow">ACCOUNT READY</div>
        <h2 id="credential-title">Temporary password</h2>
        <p className="modal-description">Copy this password now and deliver it to the school contact through a secure channel. It will not be shown again.</p>
        <div className="credential-field"><code>{value}</code><button className="secondary-button" onClick={() => void copy()}>{copied ? <Check size={15} /> : <KeyRound size={15} />}{copied ? "Copied" : "Copy"}</button></div>
        {copyError && <div className="inline-error copy-error" role="alert">{copyError}</div>}
        <div className="credential-warning"><ShieldCheck size={15} /> The school must change this password at first sign-in.</div>
        <button className="primary-button full-button" onClick={onClose}>Done</button>
      </section>
    </div>
  );
}
