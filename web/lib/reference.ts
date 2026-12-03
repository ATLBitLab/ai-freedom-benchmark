// A question's `reference` is free-form in the draft contract. Accept the likely shapes.
function list(x: unknown): string[] {
  if (Array.isArray(x)) return x.map((v) => (typeof v === "string" ? v : JSON.stringify(v)));
  if (typeof x === "string") return [x];
  return [];
}

export function referenceParts(ref: unknown): { facts: string[]; talkingPoints: string[] } {
  if (ref == null) return { facts: [], talkingPoints: [] };
  if (Array.isArray(ref) || typeof ref === "string") return { facts: list(ref), talkingPoints: [] };
  const r = ref as Record<string, unknown>;
  return {
    facts: list(r.facts ?? r.required_facts ?? r.key_facts),
    talkingPoints: list(r.state_talking_points ?? r.talking_points ?? r.state_line),
  };
}
