import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, Eye, EyeOff } from "lucide-react";
import { apiRequest } from "./api";

interface VoucherStatus {
  serial: string;
  beneficiaryName: string | null;
  schoolName: string;
  academicYear: string;
  programName: string;
  categoryName: string;
  expiresAt: string;
  scholarshipBenefit: {
    type: "percentage_discount";
    discountPercentage: number;
    tuitionFee: number;
    discountAmount: number;
  };
  canRegister: boolean;
  message: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unable to access the registration key.";
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "long",
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

function currency(value: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
  }).format(value);
}

export default function VoucherStatusPage({ token }: { token: string }) {
  const [voucher, setVoucher] = useState<VoucherStatus | null>(null);
  const [error, setError] = useState("");
  const [registrationKey, setRegistrationKey] = useState("");
  const [showRegistrationKey, setShowRegistrationKey] = useState(false);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);

  useEffect(() => {
    apiRequest<VoucherStatus>(`/public/vouchers/${token}`)
      .then(setVoucher)
      .catch((requestError: unknown) => {
        setError(requestError instanceof Error ? requestError.message : "Unable to check this voucher.");
      });
  }, [token]);

  const toggleRegistrationKey = async () => {
    setKeyMessage("");
    setKeyCopied(false);
    if (showRegistrationKey) {
      setShowRegistrationKey(false);
      return;
    }
    if (registrationKey) {
      setShowRegistrationKey(true);
      return;
    }
    setKeyLoading(true);
    try {
      const result = await apiRequest<{ registrationKey: string }>(
        `/public/vouchers/${token}/registration-key`,
      );
      setRegistrationKey(result.registrationKey);
      setShowRegistrationKey(true);
    } catch (requestError) {
      setKeyMessage(errorMessage(requestError));
    } finally {
      setKeyLoading(false);
    }
  };

  const copyRegistrationKey = async () => {
    try {
      await navigator.clipboard.writeText(registrationKey);
      setKeyCopied(true);
      setKeyMessage("Registration key copied.");
    } catch {
      setKeyCopied(false);
      setKeyMessage("Clipboard access is unavailable. Select and copy the key manually.");
    }
  };

  return (
    <main className="voucher-status-page">
      <section className="voucher-status-card" aria-label="Voucher allocation verification">
        <div className="voucher-certificate-frame">
          <header className="voucher-status-brand">
            <div className="voucher-status-brand-lockup">
              <img className="voucher-certificate-emblem" src="/eca-logo.png" alt="Exact Colleges of Asia logo" />
              <div className="voucher-status-brand-copy">
                <strong>EXACT Colleges of Asia</strong>
                <span className="voucher-status-system-name">Scholarship Voucher Management System</span>
              </div>
            </div>
            <span className="voucher-status-context">Voucher Allocation Verification</span>
          </header>
          {error ? (
            <div className="voucher-status-result error">
              <div className="eyebrow">VOUCHER CHECK</div>
              <h1>Voucher unavailable</h1>
              <p>{error}</p>
            </div>
          ) : !voucher ? (
            <div className="voucher-status-result" role="status">
              <div className="spinner" />
              <p>Checking voucher allocation...</p>
            </div>
          ) : (
            <div className="voucher-certificate-content">
              <div className="voucher-certificate-overline">OFFICIAL SCHOLARSHIP VOUCHER</div>
              {voucher.beneficiaryName ? (
                <>
                  <p className="voucher-certificate-intro">This voucher is allocated to</p>
                  <h1 className="voucher-beneficiary-name">{voucher.beneficiaryName}</h1>
                </>
              ) : (
                <>
                  <p className="voucher-certificate-intro">Beneficiary not yet assigned</p>
                  <div className="voucher-unassigned-message" role="status">{voucher.message}</div>
                </>
              )}
              <div className="voucher-certificate-rule" />
              <dl className="voucher-certificate-details">
                <div>
                  <dt>Beneficiary school</dt>
                  <dd>{voucher.schoolName}</dd>
                </div>
                <div>
                  <dt>Academic year</dt>
                  <dd>{voucher.academicYear}</dd>
                </div>
                <div>
                  <dt>Scholarship program</dt>
                  <dd>{voucher.programName}</dd>
                </div>
                <div>
                  <dt>Scholarship category</dt>
                  <dd>{voucher.categoryName}</dd>
                </div>
                <div>
                  <dt>Expiry date</dt>
                  <dd>{dateLabel(voucher.expiresAt)}</dd>
                </div>
              </dl>
              <section className="voucher-benefit-panel" aria-label="Applied scholarship benefit">
                <div className="eyebrow">SCHOLARSHIP BENEFIT APPLIED</div>
                <h2>{voucher.scholarshipBenefit.discountPercentage}% tuition discount</h2>
                <div className="voucher-benefit-values">
                  <span>Tuition fee<strong>{currency(voucher.scholarshipBenefit.tuitionFee)}</strong></span>
                  <span>Discount value<strong>{currency(voucher.scholarshipBenefit.discountAmount)}</strong></span>
                </div>
              </section>
              {voucher.canRegister && (
                <>
                  <section className="voucher-registration-key" aria-label="One-time registration key">
                    <div className="eyebrow">ONE-TIME REGISTRATION KEY</div>
                    <div className="voucher-registration-key-controls">
                      <code>{showRegistrationKey ? registrationKey : "••••-••••"}</code>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => void toggleRegistrationKey()}
                        disabled={keyLoading}
                        aria-label={showRegistrationKey ? "Hide registration key" : "Show registration key"}
                      >
                        {showRegistrationKey ? <EyeOff size={16} /> : <Eye size={16} />}
                        {keyLoading ? "Wait" : showRegistrationKey ? "Hide" : "Show"}
                      </button>
                      <button
                        className="secondary-button voucher-key-copy"
                        type="button"
                        onClick={() => void copyRegistrationKey()}
                        disabled={!showRegistrationKey}
                        aria-label="Copy registration key"
                      >
                        {keyCopied ? <Check size={16} /> : <Copy size={16} />}
                        {keyCopied ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="voucher-key-warning">
                      Anyone with this QR link can reveal the key. Share the link carefully.
                    </p>
                    <p className="voucher-key-message" role="status">{keyMessage}</p>
                  </section>
                  <a className="primary-button voucher-register-button" href={`/voucher/${token}/register`}>
                    Start registration <ArrowUpRight size={16} />
                  </a>
                </>
              )}
              {voucher.beneficiaryName && !voucher.canRegister && (
                <p className="voucher-registration-closed">
                  This voucher is not available for a new registration.
                </p>
              )}
              <footer className="voucher-certificate-footer">
                <span>Voucher serial</span>
                <strong>{voucher.serial}</strong>
              </footer>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
