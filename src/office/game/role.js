/**
 * The player's role (GDD v0.6 §1.2, master plan G2): authority and a starting point, never a limit on what the player
 * may do. CEO by default. A CEO starts in the CEO's office; every other role at reception, or where they stood last
 * time (walk/enter.js).
 */
export const ROLES = {
  ceo: "CEO",
  cto: "CTO",
  em: "Engineering Manager",
  lead: "Tech Lead",
  architect: "Software Architect",
  senior: "Senior Developer",
};
/** The role kept in `store`, CEO when none or unknown. */
export const roleOf = (store) => (ROLES[store("office.role")] ? store("office.role") : "ceo");
