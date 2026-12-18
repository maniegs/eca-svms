import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, GraduationCap } from "lucide-react";
import { apiRequest } from "./api";

interface VoucherContext {
  serial: string;
  beneficiaryName: string | null;
  schoolName: string;
  academicYear: string;
  canRegister: boolean;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The registration could not be completed.";
}

function localDate(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function StudentRegistrationPage({ token }: { token: string }) {
  const [voucher, setVoucher] = useState<VoucherContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [registrationKey, setRegistrationKey] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [email, setEmail] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [courseOrYearLevel, setCourseOrYearLevel] = useState("");
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<VoucherContext>(`/public/vouchers/${token}`)
      .then((result) => {
        if (active) setVoucher(result);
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
  }, [token]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await apiRequest(`/public/vouchers/${token}/registrations`, {
        method: "POST",
        body: {
          registrationKey,
          dateOfBirth,
          email,
          mobileNumber,
          courseOrYearLevel,
          consent,
        },
      });
      setRegistrationKey("");
      setSubmitted(true);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="student-registration-page">
      <section className="student-registration-card">
        <header className="student-registration-header">
          <div className="registration-icon"><GraduationCap size={22} /></div>
          <div className="eyebrow">EXACT COLLEGES OF ASIA</div>
          <h1>Scholarship Voucher Registration</h1>
          <p>Submit the student details for the voucher assigned by your school.</p>
        </header>
        {loading ? (
          <div className="table-state"><div className="spinner small-spinner" /> Loading voucher details...</div>
        ) : error && !voucher ? (
          <div className="inline-error" role="alert">{error}</div>
        ) : submitted ? (
          <div className="registration-success" role="status">
            <div className="registration-success-mark">✓</div>
            <h2>Registration submitted</h2>
            <p>Your application is waiting for review by {voucher?.schoolName}, followed by Host Admin approval.</p>
            <strong>{voucher?.serial}</strong>
          </div>
        ) : voucher && !voucher.canRegister ? (
          <div className="registration-unavailable" role="status">
            <h2>Registration unavailable</h2>
            <p>This voucher is unassigned, expired, or has already been submitted. Please contact {voucher.schoolName} for assistance.</p>
            <a className="secondary-button" href={`/voucher/${token}`}>Return to voucher details</a>
          </div>
        ) : voucher ? (
          <form className="student-registration-form" onSubmit={(event) => void submit(event)}>
            <div className="registration-voucher-summary">
              <span>Voucher {voucher.serial}</span>
              <strong>{voucher.schoolName} · {voucher.academicYear}</strong>
            </div>
            <label>
              Beneficiary name
              <input value={voucher.beneficiaryName ?? ""} readOnly aria-readonly="true" />
              <small>This name was assigned by your Beneficiary School and cannot be changed here.</small>
            </label>
            <label>
              Date of birth
              <input
                type="date"
                required
                max={localDate(new Date())}
                value={dateOfBirth}
                onChange={(event) => setDateOfBirth(event.target.value)}
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="student@example.com"
              />
            </label>
            <label>
              Mobile number
              <input
                type="tel"
                required
                minLength={7}
                maxLength={20}
                autoComplete="tel"
                value={mobileNumber}
                onChange={(event) => setMobileNumber(event.target.value)}
                placeholder="+63 9XX XXX XXXX"
              />
            </label>
            <label>
              Course/program or year level
              <input
                required
                minLength={2}
                maxLength={160}
                value={courseOrYearLevel}
                onChange={(event) => setCourseOrYearLevel(event.target.value)}
                placeholder="Course/program or year level"
              />
              <small>Enter the course/program, or the year level for other scholarship types.</small>
            </label>
            <label>
              One-time registration key
              <input
                type="password"
                required
                minLength={9}
                maxLength={100}
                autoComplete="one-time-code"
                value={registrationKey}
                onChange={(event) => setRegistrationKey(event.target.value)}
                placeholder="ABCD-EFGH"
              />
            </label>
            <label className="registration-consent">
              <input
                type="checkbox"
                required
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>I confirm these details are accurate and consent to the Beneficiary School and Host Admin using them to review this application.</span>
            </label>
            {error && <div className="inline-error" role="alert">{error}</div>}
            <button className="primary-button" disabled={saving}>
              {saving ? "Submitting..." : "Submit registration"} <ArrowUpRight size={16} />
            </button>
            <p className="registration-privacy-note">Your registration details will be visible to the Beneficiary School and Host Admin for review.</p>
          </form>
        ) : null}
      </section>
    </main>
  );
}
