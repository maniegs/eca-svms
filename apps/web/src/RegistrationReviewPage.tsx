import { useEffect, useState } from "react";
import { ArrowUpRight, Check, ClipboardCheck, X } from "lucide-react";
import { apiRequest } from "./api";

interface StudentRegistration {
  id: string;
  voucherSerial: string;
  beneficiaryName: string;
  schoolName: string;
  dateOfBirth: string;
  email: string;
  mobileNumber: string;
  courseOrYearLevel: string;
  status: string;
  schoolReviewNote: string | null;
  submittedAt: string;
}

interface RegistrationPageResult {
  registrations: StudentRegistration[];
  pagination: { page: number; limit: number; total: number };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function dateLabel(value: string, withTime = false): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" as const } : {}),
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

export default function RegistrationReviewPage({
  csrfToken,
  isAdmin,
  onNotice,
}: {
  csrfToken: string;
  isAdmin: boolean;
  onNotice: (message: string) => void;
}) {
  const [registrations, setRegistrations] = useState<StudentRegistration[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");
  const endpoint = isAdmin ? "/admin/registrations" : "/school/registrations";

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiRequest<RegistrationPageResult>(`${endpoint}?page=${page}&limit=20`)
      .then((result) => {
        if (!active) return;
        setRegistrations(result.registrations);
        setTotal(result.pagination.total);
        setNotes({});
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
  }, [endpoint, page]);

  const review = async (registration: StudentRegistration, decision: "approve" | "reject") => {
    const note = notes[registration.id]?.trim() ?? "";
    if (decision === "reject" && note.length < 4) {
      setError("Enter a rejection reason of at least four characters.");
      return;
    }
    setError("");
    setSavingId(registration.id);
    try {
      await apiRequest(`${endpoint}/${registration.id}/review`, {
        method: "PATCH",
        body: { decision, note },
        csrfToken,
      });
      setRegistrations((current) => current.filter((item) => item.id !== registration.id));
      setTotal((current) => Math.max(0, current - 1));
      if (registrations.length === 1 && page > 1) setPage((current) => current - 1);
      onNotice(
        decision === "approve"
          ? isAdmin
            ? "Student application approved; the voucher is verified."
            : "Application forwarded to the Host Admin for final review."
          : "Student application rejected and the voucher cancelled.",
      );
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSavingId("");
    }
  };

  const firstItem = total === 0 ? 0 : (page - 1) * 20 + 1;
  const lastItem = Math.min(page * 20, total);

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{isAdmin ? "FINAL REVIEW" : "SCHOOL REVIEW"}</div>
          <h1>Student Applications</h1>
          <p>
            {isAdmin
              ? "Review applications approved by Beneficiary Schools."
              : "Review applications submitted for vouchers allocated to your school."}
          </p>
        </div>
      </div>
      {error && <div className="inline-error page-error" role="alert">{error}</div>}
      {loading ? (
        <div className="table-state"><div className="spinner small-spinner" /> Loading applications...</div>
      ) : registrations.length === 0 ? (
        <div className="empty-state panel">
          <div className="empty-icon"><ClipboardCheck size={21} /></div>
          <h3>No applications awaiting review</h3>
          <p>New student registrations will appear here.</p>
        </div>
      ) : (
        <div className="registration-review-list">
          {registrations.map((registration) => (
            <article className="panel registration-review-card" key={registration.id}>
              <div className="registration-review-heading">
                <div>
                  <div className="eyebrow">{registration.voucherSerial}</div>
                  <h2>{registration.beneficiaryName}</h2>
                  {isAdmin && <span className="registration-school">{registration.schoolName}</span>}
                </div>
                <span className="status-badge pending-status"><span className="status-dot" />{isAdmin ? "Pending Host Admin" : "Pending School"}</span>
              </div>
              <dl className="registration-review-details">
                <div><dt>Date of birth</dt><dd>{dateLabel(registration.dateOfBirth)}</dd></div>
                <div><dt>Email</dt><dd>{registration.email}</dd></div>
                <div><dt>Mobile</dt><dd>{registration.mobileNumber}</dd></div>
                <div><dt>Course/program or year level</dt><dd>{registration.courseOrYearLevel}</dd></div>
                <div><dt>Submitted</dt><dd>{dateLabel(registration.submittedAt, true)}</dd></div>
              </dl>
              {isAdmin && registration.schoolReviewNote && (
                <div className="registration-prior-review">
                  <strong>School review note</strong>
                  <p>{registration.schoolReviewNote}</p>
                </div>
              )}
              <label className="registration-review-note">
                Review note (required when rejecting)
                <textarea
                  maxLength={1000}
                  value={notes[registration.id] ?? ""}
                  onChange={(event) => setNotes((current) => ({
                    ...current,
                    [registration.id]: event.target.value,
                  }))}
                  placeholder="Add a reason or review note"
                />
              </label>
              <div className="registration-review-actions">
                <button
                  className="primary-button"
                  disabled={savingId === registration.id}
                  onClick={() => void review(registration, "approve")}
                >
                  {savingId === registration.id ? "Saving..." : isAdmin ? "Approve voucher" : "Forward to Host Admin"}
                  <Check size={15} />
                </button>
                <button
                  className="secondary-button"
                  disabled={savingId === registration.id}
                  onClick={() => void review(registration, "reject")}
                >
                  Reject <X size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {!loading && total > 0 && (
        <div className="pagination-bar">
          <span>Showing {firstItem}–{lastItem} of {total}</span>
          <div>
            <button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
            <button className="secondary-button" disabled={lastItem >= total} onClick={() => setPage((value) => value + 1)}>Next</button>
          </div>
        </div>
      )}
      <div className="phase-note">
        <ClipboardCheck size={16} />
        <span>
          {isAdmin
            ? "Final approval marks the voucher verified. Rejection cancels it."
            : "School approval forwards the application to the Host Admin. Rejection cancels the voucher."}
        </span>
        <ArrowUpRight size={14} />
      </div>
    </>
  );
}
