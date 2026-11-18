export type Ambience = { season: string; weather: string; time: string; festival: string };
export const AMBIENCE: { season: string[]; weather: string[]; time: string[]; festival: string[] };
/** What "auto" means at `d`: the clock and the calendar; the weather is clear. */
export function autoAmbience(d?: Date): Ambience;
/** The weather a season allows: snow only in winter. */
export function weatherChoices(season: string): string[];
/** Each chosen value, or the automatic one where the choice is "auto" or no longer valid. */
export function resolveAmbience(pick: Partial<Ambience>, d?: Date): Ambience;
