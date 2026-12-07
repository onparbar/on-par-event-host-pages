/** Event-team attribution only; assigned names are not proof of an individual sign-in. */
export function assignedTeamActor(names: readonly string[] | undefined, bwa = "") {
  return [...new Set((names ?? []).map((name) => name.trim()).filter(Boolean))].join(", ") || bwa.trim();
}
