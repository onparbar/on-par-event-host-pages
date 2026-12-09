import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/operations/staff-contract", () => ({ loadStaffContract: vi.fn() }));
vi.mock("../ContractClient", () => ({ default: () => null }));
import ContractPage from "../page";
import { loadStaffContract } from "@/lib/operations/staff-contract";

beforeEach(() => vi.mocked(loadStaffContract).mockReset());
afterEach(() => vi.clearAllMocks());

describe("staff Contract page", () => {
  it("reads only the requested event and date without requiring a sign-in or exposing other source objects", async () => {
    const contract = { event: { eventId: "501", date: "2026-12-10", name: "Synthetic event" }, sourceLabel: "Saved Tripleseat details" };
    vi.mocked(loadStaffContract).mockResolvedValueOnce(contract as never);
    const result = await ContractPage({ searchParams: Promise.resolve({ eventId: "501", date: "2026-12-10" }) });
    expect(loadStaffContract).toHaveBeenCalledExactlyOnceWith("501", "2026-12-10");
    expect(result.props).toEqual({ contract, selectionProvided: true });
  });

  it.each([
    {}, { eventId: "501" }, { date: "2026-12-10" }, { eventId: "vip-501", date: "2026-12-10" },
    { eventId: ["501", "502"], date: "2026-12-10" }, { eventId: "501", date: ["2026-12-10"] },
    { eventId: "501", date: "2026-02-30" }, { eventId: "501?token=private", date: "2026-12-10" },
  ])("does not load a fallback for an absent or invalid exact selection: %j", async (query) => {
    const result = await ContractPage({ searchParams: Promise.resolve(query) });
    expect(loadStaffContract).not.toHaveBeenCalled();
    expect(result.props.contract).toBeNull();
    expect(result.props.selectionProvided).toBe(Object.keys(query).length > 0);
  });

  it("keeps storage or provider diagnostics out of the staff response", async () => {
    vi.mocked(loadStaffContract).mockRejectedValueOnce(new Error("PRIVATE_DATABASE_CREDENTIAL_AND_CONTACT"));
    const result = await ContractPage({ searchParams: Promise.resolve({ eventId: "501", date: "2026-12-10" }) });
    expect(result.props).toEqual({ contract: null, selectionProvided: true });
    expect(JSON.stringify(result.props)).not.toContain("PRIVATE_DATABASE");
  });
});
