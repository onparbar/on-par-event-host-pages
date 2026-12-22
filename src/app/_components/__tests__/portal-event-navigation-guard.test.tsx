import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ switchEvent: vi.fn(), clearEvent: vi.fn() }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => [initial, vi.fn()], useRef: (initial: unknown) => ({ current: initial }), useEffect: () => {},
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/checklists" }));
vi.mock("../EventContext", () => ({ useEventContext: () => ({ selectedEvent: { eventId: "501", eventName: "Synthetic event", date: "2026-12-10", area: "VIP 1" },
  requestedEventId: "501", preferredEventId: "501", ready: true, staffName: "", eventHref: (path: string) => path, switchEvent: context.switchEvent, clearEvent: context.clearEvent }) }));
vi.mock("../EventWorkspace", () => ({ useEventWorkspace: () => null, EventWorkspaceReminders: () => null }));
import { StaffEventHeading } from "../StaffEventHeading";
import { PortalFrame, PortalHeader } from "../PortalShell";

type Props = { children?: unknown; className?: string; onClick?: () => void; onNavigate?: (event: { preventDefault: () => void }) => void };
function elements(node: unknown): Array<ReactElement<Props>> {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props?.children)];
}
beforeEach(() => { context.switchEvent.mockReset(); context.clearEvent.mockReset(); });

describe("name-free workspace navigation preserves unsaved-change guards", () => {
  it.each([false, true])("consults the page guard before Switch Event and All operations (allow=%s)", (allow) => {
    const beforeNavigate = vi.fn(() => allow);
    const header = elements(PortalHeader({ sectionTitle: "Checklist", sectionSubtitle: "Workspace", beforeNavigate }));
    const heading = header.find((element) => element.type === StaffEventHeading)!;
    const buttons = elements(StaffEventHeading(heading.props as Parameters<typeof StaffEventHeading>[0]));
    buttons.find((element) => element.type === "button" && element.props.className === "op-outline")!.props.onClick!();
    const frame = elements(PortalFrame({ beforeNavigate, children: null }));
    frame.find((element) => element.type === "button" && element.props.children === "All operations")!.props.onClick!();
    expect(beforeNavigate).toHaveBeenCalledTimes(2);
    expect(context.switchEvent).toHaveBeenCalledTimes(allow ? 2 : 0);
  });

  it("does not leave the selected event through the brand link when unsaved changes block navigation", () => {
    const tree = elements(PortalHeader({ sectionTitle: "Checklist", sectionSubtitle: "Workspace", beforeNavigate: () => false }));
    const event = { preventDefault: vi.fn() };
    tree.find((element) => element.props.className === "portal-brand")!.props.onNavigate!(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(context.switchEvent).not.toHaveBeenCalled();
  });
});
