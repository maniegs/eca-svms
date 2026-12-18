import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowUpRight, Boxes, CircleHelp, Search } from "lucide-react";
import { apiRequest } from "./api";

interface School {
  id: string;
  name: string;
  email: string;
  status: "active" | "inactive";
}

interface Allocation {
  allocatedQuantity: number;
  generatedQuantity: number;
  availableQuantity: number;
  revision: number;
  updatedAt: string;
}

interface InventoryVoucher {
  id: string;
  serial: string;
  beneficiaryName: string | null;
  status: string;
  expiresAt: string;
  createdAt: string;
}

interface AllocationEvent {
  revision: number;
  previousQuantity: number | null;
  newQuantity: number;
  reason: string;
  actorId: string;
  createdAt: string;
}

interface SchoolAllocationDetails {
  school: Pick<School, "id" | "name" | "status">;
  allocation: Allocation | null;
  events: AllocationEvent[];
}

interface SchoolPage {
  schools: School[];
  pagination: { page: number; limit: number; total: number };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function AdminAllocationsPage({
  csrfToken,
  onNotice,
}: {
  csrfToken: string;
  onNotice: (message: string) => void;
}) {
  const [schools, setSchools] = useState<School[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedSchoolId, setSelectedSchoolId] = useState("");
  const [details, setDetails] = useState<SchoolAllocationDetails | null>(null);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [loadingSchools, setLoadingSchools] = useState(true);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const normalizedSearch = useMemo(() => search.trim(), [search]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoadingSchools(true);
      setError("");
      apiRequest<SchoolPage>(
        `/admin/schools?page=${page}&limit=20${normalizedSearch ? `&search=${encodeURIComponent(normalizedSearch)}` : ""}`,
      )
        .then((result) => {
          if (!active) return;
          setSchools(result.schools);
          setTotal(result.pagination.total);
        })
        .catch((requestError: unknown) => {
          if (active) setError(messageOf(requestError));
        })
        .finally(() => {
          if (active) setLoadingSchools(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [page, normalizedSearch]);

  const loadAllocation = async (school: School) => {
    setSelectedSchoolId(school.id);
    setDetails(null);
    setQuantity("");
    setReason("");
    setLoadingDetails(true);
    setError("");
    try {
      const result = await apiRequest<Omit<SchoolAllocationDetails, "school"> & {
        school: SchoolAllocationDetails["school"];
      }>(`/admin/schools/${school.id}/allocation`);
      setDetails(result);
      setQuantity(result.allocation?.allocatedQuantity.toString() ?? "0");
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setLoadingDetails(false);
    }
  };

  const saveAllocation = async (event: FormEvent) => {
    event.preventDefault();
    if (!details) return;
    const allocatedQuantity = Number(quantity);
    if (!Number.isSafeInteger(allocatedQuantity) || allocatedQuantity < 0) {
      setError("Enter a non-negative whole-number allocation.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest<{
        allocation: Allocation | null;
        events: AllocationEvent[];
      }>(`/admin/schools/${details.school.id}/allocation`, {
        method: "PATCH",
        csrfToken,
        body: {
          allocatedQuantity,
          expectedRevision: details.allocation?.revision ?? 0,
          reason,
        },
      });
      setDetails({ ...details, allocation: result.allocation, events: result.events });
      setReason("");
      onNotice(`Allocation for ${details.school.name} was saved.`);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSaving(false);
    }
  };

  const firstItem = total === 0 ? 0 : (page - 1) * 20 + 1;
  const lastItem = Math.min(page * 20, total);

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PHASE 3 · SCHOOL INVENTORY</div>
          <h1>School Allocations</h1>
          <p>Set each school’s voucher allocation and review its change history.</p>
        </div>
      </div>
      {error && <div className="inline-error page-error" role="alert">{error}</div>}
      <section className="panel directory-panel">
        <div className="directory-toolbar">
          <div className="directory-title">
            <div className="table-icon"><Boxes size={18} /></div>
            <div><h2>Beneficiary schools</h2><span>{total} schools total</span></div>
          </div>
          <label className="search-field">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Search schools..."
            />
          </label>
        </div>
        {loadingSchools ? (
          <div className="table-state"><div className="spinner small-spinner" /> Loading schools...</div>
        ) : schools.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon"><Boxes size={21} /></div>
            <h3>{normalizedSearch ? "No matching schools" : "No schools added yet"}</h3>
            <p>{normalizedSearch ? "Try another search term." : "Create a beneficiary school before assigning an allocation."}</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>SCHOOL</th><th>STATUS</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {schools.map((school) => (
                  <tr key={school.id} className={selectedSchoolId === school.id ? "selected-row" : ""}>
                    <td><div className="school-cell"><div className="school-avatar">{school.name.slice(0, 1).toUpperCase()}</div><div><strong>{school.name}</strong><span>{school.email}</span></div></div></td>
                    <td><span className={`status-badge ${school.status}`}><span className="status-dot" />{school.status}</span></td>
                    <td><div className="row-actions"><button className="action-button" onClick={() => void loadAllocation(school)}>Manage allocation</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 20 && (
          <div className="pagination-bar">
            <span>Showing {firstItem}–{lastItem} of {total}</span>
            <div>
              <button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
              <button className="secondary-button" disabled={lastItem >= total} onClick={() => setPage((value) => value + 1)}>Next</button>
            </div>
          </div>
        )}
      </section>

      {loadingDetails && <div className="table-state"><div className="spinner small-spinner" /> Loading allocation...</div>}
      {details && !loadingDetails && (
        <div className="allocation-detail-grid">
          <section className="panel allocation-editor">
            <div className="panel-heading">
              <div><div className="eyebrow">CURRENT ALLOCATION</div><h2>{details.school.name}</h2></div>
              <span className={`status-badge ${details.school.status}`}><span className="status-dot" />{details.school.status}</span>
            </div>
            <div className="allocation-current">
              <strong>{details.allocation?.allocatedQuantity.toLocaleString("en-PH") ?? "Not assigned"}</strong>
              <span>{details.allocation ? `Revision ${details.allocation.revision}` : "No allocation has been assigned"}</span>
            </div>
            {details.allocation && (
              <div className="allocation-summary">
                <span>Generated <strong>{details.allocation.generatedQuantity.toLocaleString("en-PH")}</strong></span>
                <span>Available <strong>{details.allocation.availableQuantity.toLocaleString("en-PH")}</strong></span>
              </div>
            )}
            <form className="form-stack allocation-form" onSubmit={(event) => void saveAllocation(event)}>
              <label>
                Allocated voucher quantity
                <input
                  type="number"
                  min={details.allocation?.generatedQuantity ?? 0}
                  step="1"
                  required
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>
              <label>
                Reason for this allocation change
                <input
                  required
                  minLength={4}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="For example, approved allocation for this school"
                />
              </label>
              <div className="allocation-policy">
                <CircleHelp size={15} />
                <span>Changes are recorded with a reason. This allocation cannot be reduced below its current generated-voucher count.</span>
              </div>
              <button className="primary-button" disabled={saving}>
                {saving ? "Saving..." : "Save allocation"} <ArrowUpRight size={16} />
              </button>
            </form>
          </section>

          <section className="panel allocation-history">
            <div className="panel-heading">
              <div><div className="eyebrow">APPEND-ONLY RECORD</div><h2>Allocation history</h2></div>
              <span className="status-badge active">{details.events.length} {details.events.length === 1 ? "change" : "changes"}</span>
            </div>
            {details.events.length === 0 ? (
              <div className="table-state">No allocation changes recorded yet.</div>
            ) : (
              <div className="allocation-event-list">
                {details.events.map((item) => (
                  <article className="allocation-event" key={item.revision}>
                    <div className="allocation-event-heading">
                      <strong>Revision {item.revision}</strong>
                      <time>{dateLabel(item.createdAt)}</time>
                    </div>
                    <p>{item.previousQuantity === null ? "Unassigned" : item.previousQuantity.toLocaleString("en-PH")} → {item.newQuantity.toLocaleString("en-PH")} vouchers</p>
                    <span>{item.reason}</span>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      <div className="phase-note"><CircleHelp size={16} /><span>Allocation reductions cannot go below generated vouchers. Transfers between schools are not supported.</span></div>
    </>
  );
}

export function SchoolInventoryPage({ csrfToken }: { csrfToken: string }) {
  const [allocation, setAllocation] = useState<Allocation | null>(null);
  const [vouchers, setVouchers] = useState<InventoryVoucher[]>([]);
  const [voucherCounts, setVoucherCounts] = useState<Record<string, number>>({});
  const [beneficiaryNames, setBeneficiaryNames] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [totalVouchers, setTotalVouchers] = useState(0);
  const [savingVoucherId, setSavingVoucherId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{
      allocation: Allocation | null;
      voucherCounts: Record<string, number>;
      vouchers: InventoryVoucher[];
      pagination: { page: number; limit: number; total: number };
    }>(`/school/inventory?page=${page}&limit=100`)
      .then((result) => {
        if (!active) return;
        setAllocation(result.allocation);
        setVoucherCounts(result.voucherCounts);
        setVouchers(result.vouchers);
        setTotalVouchers(result.pagination.total);
        setBeneficiaryNames(
          Object.fromEntries(result.vouchers.map((voucher) => [voucher.id, voucher.beneficiaryName ?? ""])),
        );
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
  }, [page]);

  const assignBeneficiary = async (
    event: FormEvent<HTMLFormElement>,
    voucher: InventoryVoucher,
  ) => {
    event.preventDefault();
    setError("");
    setSavingVoucherId(voucher.id);
    try {
      const result = await apiRequest<{ voucher: { beneficiaryName: string } }>(
        `/school/vouchers/${voucher.id}/beneficiary`,
        {
          method: "PATCH",
          body: { beneficiaryName: beneficiaryNames[voucher.id] ?? "" },
          csrfToken,
        },
      );
      setVouchers((current) =>
        current.map((item) =>
          item.id === voucher.id ? { ...item, beneficiaryName: result.voucher.beneficiaryName } : item,
        ),
      );
      setBeneficiaryNames((current) => ({
        ...current,
        [voucher.id]: result.voucher.beneficiaryName,
      }));
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setSavingVoucherId("");
    }
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">SCHOOL WORKSPACE</div>
          <h1>Voucher Inventory</h1>
          <p>View the allocation assigned to your school by the Host Admin.</p>
        </div>
      </div>
      {error && <div className="inline-error page-error" role="alert">{error}</div>}
      {loading ? (
        <div className="table-state"><div className="spinner small-spinner" /> Loading inventory...</div>
      ) : allocation ? (
        <section className="panel inventory-panel">
          <div className="inventory-icon"><Boxes size={22} /></div>
          <div className="eyebrow">ALLOCATED VOUCHERS</div>
          <div className="inventory-quantity">{allocation.allocatedQuantity.toLocaleString("en-PH")}</div>
          <p>Voucher units allocated to your school.</p>
          <div className="inventory-count-grid">
            <div><span>Generated</span><strong>{allocation.generatedQuantity.toLocaleString("en-PH")}</strong></div>
            <div><span>Available for generation</span><strong>{allocation.availableQuantity.toLocaleString("en-PH")}</strong></div>
            <div><span>Issued vouchers</span><strong>{(voucherCounts.issued ?? 0).toLocaleString("en-PH")}</strong></div>
          </div>
          <div className="inventory-meta">
            <span>Allocation revision <strong>{allocation.revision}</strong></span>
            <span>Last updated <strong>{dateLabel(allocation.updatedAt)}</strong></span>
          </div>
        </section>
      ) : (
        <div className="empty-state inventory-empty">
          <div className="empty-icon"><Boxes size={21} /></div>
          <h3>No allocation assigned yet</h3>
          <p>Your Host Admin will assign your school’s voucher allocation.</p>
        </div>
      )}
      {!loading && vouchers.length > 0 && (
        <section className="panel directory-panel inventory-voucher-panel">
          <div className="directory-toolbar">
            <div className="directory-title"><div className="table-icon"><Boxes size={18} /></div><div><h2>Voucher assignments</h2><span>{totalVouchers.toLocaleString("en-PH")} vouchers · assign a beneficiary to each one</span></div></div>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>SERIAL</th><th>STATUS</th><th>BENEFICIARY NAME</th><th>EXPIRES</th></tr></thead>
              <tbody>
                {vouchers.map((voucher) => {
                  const canAssign = voucher.status === "issued" && new Date(voucher.expiresAt) > new Date();
                  return (
                    <tr key={voucher.serial}>
                      <td><strong className="voucher-serial">{voucher.serial}</strong></td>
                      <td><span className={`status-badge ${voucher.status === "issued" ? "active" : voucher.status === "cancelled" ? "inactive" : "pending-status"}`}><span className="status-dot" />{voucher.status}</span></td>
                      <td>
                        <form className="beneficiary-assignment" onSubmit={(event) => void assignBeneficiary(event, voucher)}>
                          <input
                            aria-label={`Beneficiary name for ${voucher.serial}`}
                            maxLength={160}
                            required
                            value={beneficiaryNames[voucher.id] ?? ""}
                            onChange={(event) => setBeneficiaryNames((current) => ({
                              ...current,
                              [voucher.id]: event.target.value,
                            }))}
                            placeholder="Enter beneficiary name"
                            disabled={!canAssign}
                          />
                          <button className="secondary-button" type="submit" disabled={!canAssign || savingVoucherId === voucher.id}>
                            {savingVoucherId === voucher.id ? "Saving..." : voucher.beneficiaryName ? "Update" : "Assign"}
                          </button>
                        </form>
                        <span className="beneficiary-assignment-note">{canAssign ? "Visible to anyone scanning this voucher’s QR code." : "Only issued, unexpired vouchers can be assigned."}</span>
                      </td>
                      <td>{dateLabel(voucher.expiresAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalVouchers > 100 && (
            <div className="pagination-bar">
              <span>Showing {(page - 1) * 100 + 1}–{Math.min(page * 100, totalVouchers)} of {totalVouchers}</span>
              <div>
                <button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
                <button className="secondary-button" disabled={page * 100 >= totalVouchers} onClick={() => setPage((value) => value + 1)}>Next</button>
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
}
