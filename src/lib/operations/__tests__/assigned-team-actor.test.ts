import { describe, expect, it } from "vitest";
import { assignedTeamActor } from "../assigned-team-actor";

describe("assigned event-team attribution", () => {
  it("uses all current assigned names, removing blanks/duplicates without changing a saved BWA", () => {
    expect(assignedTeamActor([" Alex ", "Jordan", "Alex", ""], "Saved BWA")).toBe("Alex, Jordan");
  });
  it("uses a genuine BWA only when no assigned names exist and never fabricates an unassigned actor", () => {
    expect(assignedTeamActor([], " Saved BWA ")).toBe("Saved BWA");
    expect(assignedTeamActor(undefined)).toBe("");
  });
});
