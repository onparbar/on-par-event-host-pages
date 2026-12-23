import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultChecklistState, checklistSections, foodAddOns, type ChecklistRecord } from "@/lib/checklist-model";
import CompletedChecklists, { submittedAddOnLines } from "../CompletedChecklists";

const submitted = (overrides: Partial<ChecklistRecord> = {}): ChecklistRecord => ({
  ...defaultChecklistState("2026-12-07"),
  eventId: 71, eventName: "Submitted party", eventDate: "2026-12-07",
  status: "submitted", poc: "Host", bwa: "Team", remainingDrinkCardBalance: "$12",
  submittedAt: "2026-12-08T00:20:00Z", updatedAt: null, ...overrides,
});

function render(records: ChecklistRecord[]) {
  return renderToStaticMarkup(<CompletedChecklists records={records}
    events={[{ id: 71, name: "Old name", date: "2026-12-07", time: "3–5 PM", poc: "", rooms: ["VIP 1"], guest_count: 20 }]}
    unsubmitEventId={null} unsubmitError={null} onUnsubmit={() => {}} />);
}

describe("Admin completed checklist review", () => {
  it("keeps purchased food and entertainment apart from all three refill menus, even for matching item labels", () => {
    const record = submitted();
    for (const key of ["ranch", "appetizer-refill-ranch", "wing-refill-ranch", "taco-chicken", "dessert-platter"]) {
      record.food[key].quantity = "1";
    }
    record.food.ranch.quantity = "3";
    record.entertainment.shuffleboard.quantity = "1.5";
    record.entertainment["prepaid-drink-cards"] = { quantity: "5", manualPrice: "20", selectedRateKey: "" };
    const groups = submittedAddOnLines(record);
    expect(groups["Add-ons"].map(({ key, quantity, details }) => [key, quantity, details])).toEqual([
      ["ranch", "3 bowls", ""], ["dessert-platter", "1 platter", ""],
      ["prepaid-drink-cards", "5 cards", "$20"], ["shuffleboard", "1.5 hours", "sun-thu"],
    ]);
    expect(groups.Refills.map(({ label, category, quantity }) => [label, category, quantity])).toEqual([
      ["Chicken", "Taco Bar", "1 refill"], ["Ranch", "Appetizer Bar", "1 refill"], ["Ranch", "Wing Bar", "1 refill"],
    ]);
    const html = render([record]);
    expect(html).toContain("Add-On Summary");
    expect(html).toContain("Add-ons <span>4</span>");
    expect(html).toContain("Refills <span>3</span>");
    expect(html).toContain("All <span>7</span>");
  });

  it("counts each recorded food line once and ignores unrequested items", () => {
    const record = submitted();
    for (const { key } of foodAddOns) record.food[key].quantity = "2";
    const groups = submittedAddOnLines(record);
    expect([...groups["Add-ons"], ...groups.Refills].map(item => item.key).sort()).toEqual(foodAddOns.map(item => item.key).sort());
    const empty = submitted({ food: { "taco-beef": { quantity: "0", manualPrice: "" } }, entertainment: {} });
    expect(render([empty])).toContain("No add-ons or refills recorded.");
    expect(render([])).toContain("filed automatically");
  });

  it("shows the saved sheet, notes, Eastern times and actual sign-offs without borrowing data from other records", () => {
    const record = submitted({
      extrasAdded: "Saved <note>",
      tasks: { "shift-lead-checkout": true, "used-tables-bussed": true },
      taskEvidence: { "shift-lead-checkout": { employeeName: "Saved employee", completedAt: "2026-12-08T00:05:00Z" } },
      food: { wings: { quantity: "2", manualPrice: "", panSize: "1/2", notes: "Sauce on side" } },
    });
    const html = render([record, submitted({ eventId: 72, eventName: "Other party", extrasAdded: "Other notes" })]);
    expect(html).toContain("Submitted party");
    expect(html).not.toContain("Old name");
    expect(html).toContain("Monday, December 7, 2026");
    expect(html).toContain("20 guests · VIP 1");
    expect(html).toContain("Team");
    expect(html).toContain("Remaining drink card balance: $12");
    expect(html).toContain("Dec 7, 7:20 PM ET");
    expect(html).toContain("Saved employee");
    expect(html).toContain("Dec 7, 7:05 PM ET");
    expect(html).toContain("Unverified");
    expect(html).toContain("Unchecked");
    expect(html).toContain("Un-submit checklist");
    for (const section of checklistSections) expect(html).toContain(section.title);
    expect(html).toContain("1/2 pan · Sauce on side");
    expect(html).toContain("Saved &lt;note&gt;");
    expect(html).toContain("Other party");
    expect(html).not.toContain("Other notes");
  });
});
