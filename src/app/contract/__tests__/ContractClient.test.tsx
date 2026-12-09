import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { StaffContract } from "@/lib/operations/staff-contract";

const state = vi.hoisted(() => ({ effects: [] as Array<() => void>, replace: vi.fn(), bridge: vi.fn(), context: {} as any }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useEffect: (effect: () => void) => { state.effects.push(effect); } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: state.replace }) }));
vi.mock("@/app/_components/EventContext", () => ({ useEventContext: () => state.context, EventSelectionBridge: (props: unknown) => { state.bridge(props); return null; } }));
vi.mock("@/app/_components/PortalShell", () => ({
  PortalShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PortalPageHeader: ({ title, description }: { title: string; description: string }) => <header><h1>{title}</h1><p>{description}</p></header>,
}));
import ContractClient from "../ContractClient";

const contract: StaffContract = {
  event: { eventId: "501", name: "Synthetic staff event", date: "2026-12-10", time: "6:00 PM - 8:00 PM", guestCount: 20, rooms: ["VIP 1"] },
  food: [{ name: "Taco Bar", quantity: 20 }], foodPackages: ["Taco Bar"], beverages: ["Soft drinks"],
  entertainment: [{ name: "Mini Golf", quantity: "20 guests", time: "6:00 PM - 8:00 PM", duration: "2 hours" }],
  sourceUpdatedAt: "2026-12-08T15:00:00Z", syncedAt: "2026-12-08T16:00:00Z", sourceLabel: "Saved Tripleseat details", detailsOmitted: true, needsReview: false,
};
beforeEach(() => { state.effects = []; state.replace.mockReset(); state.bridge.mockReset(); state.context = { ready: true, selectedEvent: null, requestedDate: "2026-12-10" }; });

describe("staff-safe Contract view", () => {
  it("shows operational selections and explicitly distinguishes the summary from an original signed contract", () => {
    const html = renderToStaticMarkup(<ContractClient contract={contract} selectionProvided />);
    for (const text of ["Synthetic staff event", "Taco Bar", "Soft drinks", "Mini Golf", "20 guests", "2 hours", "not the original signed contract"]) expect(html).toContain(text);
    expect(html).not.toContain('type="password"');
    expect(state.bridge).toHaveBeenCalledExactlyOnceWith({ event: { eventId: "501", eventName: "Synthetic staff event", date: "2026-12-10", area: "VIP 1", guestCount: 20, time: "6:00 PM - 8:00 PM" } });
  });

  it("does not spread unexpected private fields into HTML or event-context metadata", () => {
    const privateText = "PRIVATE_CONTACT_BILLING_TOKEN";
    const augmented = { ...contract, billing: privateText, contact: privateText, rawSource: { notes: privateText }, documentUrl: "https://private.invalid/" };
    const html = renderToStaticMarkup(<ContractClient contract={augmented} selectionProvided />);
    expect(html).not.toContain(privateText); expect(html).not.toContain("private.invalid");
    expect(JSON.stringify(state.bridge.mock.calls)).not.toContain(privateText);
  });

  it("shows an unavailable state instead of falling back to another party", () => {
    const html = renderToStaticMarkup(<ContractClient contract={null} selectionProvided />);
    expect(html).toContain("No different party or date has been substituted");
    expect(state.bridge).not.toHaveBeenCalled();
    state.effects.forEach((effect) => effect()); expect(state.replace).not.toHaveBeenCalled();
  });

  it("resumes only a remembered exact event when the Contract URL contains no explicit selection", () => {
    state.context.selectedEvent = { eventId: "501", eventName: "Synthetic staff event", date: "2026-12-10", area: "VIP 1" };
    renderToStaticMarkup(<ContractClient contract={null} selectionProvided={false} />);
    state.effects.forEach((effect) => effect());
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/contract?date=2026-12-10&eventId=501");
  });
});
