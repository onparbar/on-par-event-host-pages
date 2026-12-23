import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KitchenSheetViewport, kitchenSheetScale } from "../KitchenSheetViewport";

describe("kitchen whole-sheet fit", () => {
  it("fits the whole height without enlarging an already fitting sheet", () => {
    expect(kitchenSheetScale(1800, 900, 1800, 1200)).toBe(0.75);
    expect(kitchenSheetScale(1280, 700, 1600, 600)).toBe(0.8);
    expect(kitchenSheetScale(1800, 900, 1600, 700)).toBe(1);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("ignores unmeasured or invalid geometry: %s", (value) => {
    expect(kitchenSheetScale(value, 900, 1600, 1000)).toBe(1);
    expect(kitchenSheetScale(1800, value, 1600, 1000)).toBe(1);
    expect(kitchenSheetScale(1800, 900, value, 1000)).toBe(1);
    expect(kitchenSheetScale(1800, 900, 1600, value)).toBe(1);
  });

  it("keeps all sheet content in the fit viewport", () => {
    const html = renderToStaticMarkup(createElement(KitchenSheetViewport, { fit: true, children: createElement("div", null, "All food rows, staff, quantities and notes") }));
    expect(html).toContain('data-fit="true"');
    expect(html).toContain("All food rows, staff, quantities and notes");
    expect(html).not.toContain("display:none");
  });

  it("uses the available screen width even when fitting a tall prep list", () => {
    const css = readFileSync(new URL("../../globals.css", import.meta.url), "utf8");
    const workspace = readFileSync(new URL("../KitchenSheet.module.css", import.meta.url), "utf8");
    expect(workspace).not.toMatch(/(?:kitchen-sheet-canvas|kitchen-checklist-toolbar)[^{]*\{[^}]*max-width:\s*\d+px/);
    expect(css).toMatch(/\.kitchen-sheet-viewport\[data-fit="true"\] \.kitchen-sheet-canvas \{[^}]*width: calc\(100% \/ var\(--kitchen-sheet-scale, 1\)\);[^}]*transform-origin: top left/);
  });

  it("fills spare screen height without stretching print or natural-size sheets", () => {
    const css = readFileSync(new URL("../../globals.css", import.meta.url), "utf8");
    const screenFit = css.slice(css.indexOf('@media screen and (min-width: 721px) {\n  .kitchen-sheet-viewport'));
    const rules = screenFit.slice(0, screenFit.indexOf("\n}"));
    expect(rules).toContain('.kitchen-sheet-viewport[data-fit="true"] .kitchen-sheet-canvas { display: flex; min-height: calc(100% - 2px)');
    expect(rules).toContain('.kitchen-sheet-viewport[data-fit="true"] .kitchen-table-scroll { display: flex; flex: 1 0 auto; }');
    expect(rules).toContain('.kitchen-sheet-viewport[data-fit="true"] .kitchen-category-heading { height: 1px; }');
    expect(css).toContain(".kitchen-sheet-canvas { width: 100%; transform: none !important; }");
  });
});
