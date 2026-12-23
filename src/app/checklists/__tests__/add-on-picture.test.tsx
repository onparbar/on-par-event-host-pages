import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { entertainmentAddOns, foodAddOns } from "@/lib/checklist-model";
import { AddOnPicture } from "../AddOnPicture";

function picture(itemKey: string) {
  return renderToStaticMarkup(createElement(AddOnPicture, { itemKey }));
}

describe("add-on menu pictures", () => {
  it("illustrates every food and refill, sharing artwork only for matching items", () => {
    const byLabel = new Map<string, string>();
    for (const { key, label } of foodAddOns) {
      const svg = picture(key);
      expect(svg, key).toContain('viewBox="0 0 64 44"');
      expect(svg, key).toContain('aria-hidden="true"');
      if (byLabel.has(label)) expect(svg, key).toBe(byLabel.get(label));
      byLabel.set(label, svg);
    }
    expect(new Set(byLabel.values()).size).toBe(byLabel.size);
  });

  it("provides a decorative icon for each entertainment choice", () => {
    for (const { key } of entertainmentAddOns) {
      expect(picture(key), key).toMatch(/<svg[^>]*aria-hidden="true"/);
    }
  });
});
