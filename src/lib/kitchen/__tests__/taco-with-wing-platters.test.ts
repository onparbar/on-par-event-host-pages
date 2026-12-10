import { describe, expect, it } from "vitest";
import { generateKitchenChecklist } from "../rules";

describe("contract Taco Bar with separate Wing Platters", () => {
  it("does not turn a Taco Bar into a Wing Bar because the same event purchased wing platters", () => {
    const sheet = generateKitchenChecklist({ eventId: "501", eventName: "Synthetic Taco event", localDate: "2026-12-10",
      startTime: "2026-12-10T11:00:00-05:00", guestCount: 75, status: "DEFINITE", selections: [
        { name: "The Front Nine | TACO BAR- Food OnlyGuaranteed seating accommodations for 2 hours. Soft drinks included", quantity: 75, sourceCategory: "Food Packages", isFood: true },
        { name: "Wing PlatterDeep fried traditional wings served with celery and served with ranch", quantity: 2, sourceCategory: "Food Platters", isFood: true },
        { name: "Assorted DessertsA shareable assortment of eight sweet treats, featuring a delicious mix of rich, fruity, and classic dessert favorites.", quantity: 2, sourceCategory: "Food Platters", isFood: true },
      ] });
    expect(sheet.selectedBars).toEqual(["taco"]);
    expect(sheet.normalizedSelections[1].kinds).toEqual(["platter:wings"]);
    expect(sheet.sections.some(section => section.category === "wing")).toBe(false);
    expect(sheet.sections.flatMap(section => section.rows).find(row => row.key === "platter-wings")?.quantity).toBe(128);
  });
});
