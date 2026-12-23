import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REDACTED_KBR_APPETIZER_EVENT } from "@/lib/kitchen/__tests__/fixtures/kbr-appetizer-331";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import { quantityAwareReadinessKey } from "@/lib/kitchen/readiness";
import type { KitchenChecklist } from "@/lib/kitchen/types";
import { ChecklistPanel } from "../KitchenDashboard";

const noop = () => {};
function render(checklist: KitchenChecklist) {
  const html = renderToStaticMarkup(<ChecklistPanel
    checklist={checklist} bwaOptions={[]} bwaSaveState="idle"
    staffDraft={{ setup: [], foodRunners: [], pocs: [], preppedBy: "", verifiedBy: "" }}
    onStaffChange={noop} onSaveStaff={noop} onClose={noop} onPrint={noop}
    onPreppedChange={noop} onCompletedChange={noop} onReadyChange={noop}
    readinessPending={new Set()} onOpenDescription={noop}
  />);
  const [screen, print] = html.split("<article");
  return { screen, print };
}

describe("Kitchen workspace", () => {
  it("renders the redacted 331-guest contract, its warnings and every quantity in both formats", () => {
    const checklist = generateKitchenChecklist(REDACTED_KBR_APPETIZER_EVENT);
    const before = structuredClone(checklist);
    const { screen, print } = render(checklist);
    expect(screen).toContain("331 guests");
    expect(screen.indexOf("Needs review")).toBeLessThan(screen.indexOf("Preparation timeline"));
    for (const text of ["588 each", "840 each", "84 pounds", "10 pretzel plates", "Needs review"]) {
      expect(screen).toContain(text);
      expect(print).toContain(text);
    }
    expect(screen.indexOf(">Quantity<")).toBeLessThan(screen.indexOf(">Prepped<"));
    expect(screen).toContain("Unfinished only");
    expect(print).not.toContain("Unfinished only");
    expect(checklist).toEqual(before);
  });

  it("counts current ready definitions only; one changed quantity invalidates one sign-off", () => {
    const checklist = generateKitchenChecklist(REDACTED_KBR_APPETIZER_EVENT);
    const rows = checklist.sections.flatMap(s => s.rows);
    checklist.completedItemKeys = rows.map(row => quantityAwareReadinessKey({
      ...row, itemKey: row.key, ruleVersion: checklist.ruleVersion,
    }));
    expect(render(checklist).screen).toContain(`${rows.length} of ${rows.length} ready`);
    rows[0].quantity = (rows[0].quantity ?? 0) + 1;
    expect(render(checklist).screen).toContain(`${rows.length - 1} of ${rows.length} ready`);
    checklist.sections = [];
    const empty = render(checklist).screen;
    expect(empty).toContain("No prep items listed.");
    expect(empty).not.toContain("100%");
  });

  it("keeps informational notes accessible without flagging a cleared contract", () => {
    const checklist = generateKitchenChecklist(REDACTED_KBR_APPETIZER_EVENT);
    const warning = { ...checklist.warnings[0], requiresReview: false, message: "Reference only" };
    const { screen } = render({ ...checklist, needsReview: false, warnings: [warning] });
    expect(screen).toContain('data-warning="false"');
    expect(screen).toContain("Reference only");
    const required = { ...warning, requiresReview: true, message: "Confirm quantity" };
    expect(render({ ...checklist, needsReview: true, warnings: [warning, required] }).screen)
      .toMatch(/Needs review<\/strong><span>Confirm quantity/);
  });
});
