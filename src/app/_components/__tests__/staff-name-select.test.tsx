import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StaffNameSelect } from "../StaffNameSelect";

describe("shared employee name selector", () => {
  it.each(["Brooke", "Brooke Swallows"])("offers the full name without breaking a saved %s selection", (name) => {
    const html = renderToStaticMarkup(createElement(StaffNameSelect, {
      id: "employee-name", value: name, onChange: vi.fn(),
    }));
    expect([...html.matchAll(/<option value="(Brooke(?: Swallows)?)"(?: selected="")?>/g)].map((match) => match[1]))
      .toEqual(["Brooke", "Brooke Swallows"]);
    expect(html).toContain(`<option value="${name}" selected="">${name}</option>`);
  });
});
