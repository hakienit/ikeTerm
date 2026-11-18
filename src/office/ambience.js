// The Office's ambience (docs/office-view-spec.md section 8): season, weather, time of day and festival, each chosen
// or "auto". This file only decides the values; scene.js turns them into light, sky, materials and decorations.

export const AMBIENCE = {
  season: ["spring", "summer", "autumn", "winter"],
  weather: ["clear", "cloudy", "rain", "snow", "fog"],
  time: ["morning", "noon", "afternoon", "night"],
  festival: ["none", "tet", "midautumn", "halloween", "christmas"],
};

// ponytail: lunar dates from a table (Tết and the 15th of the 8th lunar month), 2025 to 2032; add years before 2033.
const TET = ["2025-01-29", "2026-02-17", "2027-02-06", "2028-01-26", "2029-02-13", "2030-02-03", "2031-01-23", "2032-02-11"];
const MID_AUTUMN = ["2025-10-06", "2026-09-25", "2027-09-15", "2028-10-03", "2029-09-22", "2030-09-12", "2031-10-01", "2032-09-19"];
const DAY = 864e5;

/** Days from `day` (yyyy-mm-dd, local) to `d`; negative before it. */
const since = (d, day) => {
  const [y, m, dd] = day.split("-").map(Number);
  return Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(y, m - 1, dd)) / DAY);
};

/** What "auto" means at `d`: the clock and the calendar. There is no weather source, so the weather is clear. */
export function autoAmbience(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60,
    mo = d.getMonth() + 1,
    md = mo * 100 + d.getDate(),
    near = (days, before, after) => days.some((x) => since(d, x) >= -before && since(d, x) <= after);
  return {
    season: mo >= 2 && mo <= 4 ? "spring" : mo >= 5 && mo <= 7 ? "summer" : mo >= 8 && mo <= 10 ? "autumn" : "winter",
    weather: "clear",
    time: h >= 5 && h < 10 ? "morning" : h >= 10 && h < 15 ? "noon" : h >= 15 && h < 18.5 ? "afternoon" : "night",
    festival: near(TET, 14, 7)
      ? "tet"
      : near(MID_AUTUMN, 10, 1)
        ? "midautumn"
        : md >= 1020 && md <= 1031
          ? "halloween"
          : md >= 1210 && md <= 1226
            ? "christmas"
            : "none",
  };
}

/** The weather a season allows: snow only in winter. */
export const weatherChoices = (season) => AMBIENCE.weather.filter((w) => w !== "snow" || season === "winter");

/** The values to draw: each chosen one, or the automatic one where the choice is "auto" or no longer valid. */
export function resolveAmbience(pick, d = new Date()) {
  const auto = autoAmbience(d),
    out = {};
  for (const k of Object.keys(AMBIENCE)) out[k] = AMBIENCE[k].includes(pick?.[k]) ? pick[k] : auto[k];
  if (!weatherChoices(out.season).includes(out.weather)) out.weather = "clear";
  return out;
}
