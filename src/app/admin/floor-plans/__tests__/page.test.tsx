import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cookies, hasAdminSession, loadFloorPlanPublicationWindow, nearestFloorPlanDate } = vi.hoisted(() => ({
  cookies: vi.fn(), hasAdminSession: vi.fn(), loadFloorPlanPublicationWindow: vi.fn(), nearestFloorPlanDate: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("@/lib/admin-auth", () => ({ hasAdminSession }));
vi.mock("@/lib/events", () => ({ floorPlans: [{ date: "2026-12-03" }, { date: "2026-12-06" }] }));
vi.mock("@/lib/floor-plans/publication", () => ({ loadFloorPlanPublicationWindow, nearestFloorPlanDate }));
vi.mock("@/app/admin/AdminAccessGate", () => ({ default: function AdminAccessGate() { return null; } }));
vi.mock("@/app/floor-plans/FloorPlanDashboard", () => ({ default: function FloorPlanDashboard() { return null; } }));

import AdminFloorPlansPage from "../page";
import AdminAccessGate from "@/app/admin/AdminAccessGate";

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-04T18:00:00Z"));
  cookies.mockResolvedValue({ get: vi.fn() }); hasAdminSession.mockReturnValue(true);
  loadFloorPlanPublicationWindow.mockResolvedValue([]);
  nearestFloorPlanDate.mockImplementation((_plans, _today, fallback) => fallback);
});
afterEach(() => { vi.useRealTimers(); });

describe("Admin floor-plan initial date loading", () => {
  it("checks Admin access before reading any floor-plan dates", async () => {
    hasAdminSession.mockReturnValue(false);
    const result = await AdminFloorPlansPage({ searchParams: Promise.resolve({ date: "2026-12-05" }) });
    expect(result.type).toBe(AdminAccessGate);
    expect(loadFloorPlanPublicationWindow).not.toHaveBeenCalled();
    expect(nearestFloorPlanDate).not.toHaveBeenCalled();
  });

  it.each(["2026-11-30", "2026-12-05", "2028-02-29", "2030-02-02"])("opens exact requested date %s without loading the fifteen-day overview", async (date) => {
    const result = await AdminFloorPlansPage({ searchParams: Promise.resolve({ date }) });
    expect(result.props.initialDate).toBe(date);
    expect(loadFloorPlanPublicationWindow).not.toHaveBeenCalled();
    expect(nearestFloorPlanDate).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "bad", "2026-02-30"])("retains the existing nearest-saved-date choice for request %s", async (date) => {
    const saved = [{ eventDate: "2026-12-08" }];
    loadFloorPlanPublicationWindow.mockResolvedValue(saved);
    nearestFloorPlanDate.mockReturnValue("2026-12-08");
    const result = await AdminFloorPlansPage({ searchParams: Promise.resolve({ date }) });
    expect(loadFloorPlanPublicationWindow).toHaveBeenCalledExactlyOnceWith("2026-12-04");
    expect(nearestFloorPlanDate).toHaveBeenCalledExactlyOnceWith(saved, "2026-12-04", "2026-12-06");
    expect(result.props.initialDate).toBe("2026-12-08");
  });

  it("retains the next static plan as fallback when no saved dates exist", async () => {
    const result = await AdminFloorPlansPage({ searchParams: Promise.resolve({}) });
    expect(result.props.initialDate).toBe("2026-12-06");
    expect(loadFloorPlanPublicationWindow).toHaveBeenCalledOnce();
  });

  it("does not multiply overview reads when twenty Admin users open a selected date", async () => {
    const pages = await Promise.all(Array.from({ length: 20 }, () => AdminFloorPlansPage({ searchParams: Promise.resolve({ date: "2026-12-05" }) })));
    expect(pages.every((page) => page.props.initialDate === "2026-12-05")).toBe(true);
    expect(loadFloorPlanPublicationWindow).not.toHaveBeenCalled();
  });
});
