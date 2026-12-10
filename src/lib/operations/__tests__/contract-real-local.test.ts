import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseContractDocument, validateStoredContractDocument } from "../contract-document";

describe.skipIf(!process.env.EVENT_HOST_LOCAL_CONTRACT_QA)("local original-contract acceptance evidence", () => {
  it("retains Choices' exact Taco package, two Wing Platters, desserts and approved POC with no billing or terms", () => {
    const html = readFileSync(process.env.EVENT_HOST_LOCAL_CONTRACT_QA!, "utf8");
    const parsed = parseContractDocument(html, { eventId: "65138906", date: "2026-12-10", eventName: "Choices CCS" });
    expect(parsed).not.toBeNull();
    const items = parsed!.sections.find(section => section.title === "Food")!.items;
    expect(items.map(item => item.quantity)).toEqual(["75", "2", "2"]);
    expect(items[0].description.join(" ")).toContain("TACO BAR");
    expect(items[1].description.join(" ")).toContain("Wing Platter");
    expect(parsed!.poc?.name).toBeTruthy(); expect(parsed!.poc?.email).toBeTruthy(); expect(parsed!.poc?.phone).toBeTruthy();
    expect(JSON.stringify(parsed)).not.toMatch(/\$|amount due|grand total|deposit|terms and conditions|Client Signature|portal\.tripleseat\.com/i);
    expect(validateStoredContractDocument(parsed, { eventId: "65138906", date: "2026-12-10" })).toEqual(parsed);
  });
});
