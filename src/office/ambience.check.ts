// Run: node --experimental-strip-types src/office/ambience.check.ts
import { autoAmbience, resolveAmbience, weatherChoices } from "./ambience.js";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const at = (s: string) => new Date(s);

// time of day follows the clock
eq(autoAmbience(at("2026-11-18T06:30")).time, "morning", "06:30");
eq(autoAmbience(at("2026-11-18T12:00")).time, "noon", "12:00");
eq(autoAmbience(at("2026-11-18T16:45")).time, "afternoon", "16:45");
eq(autoAmbience(at("2026-11-18T19:00")).time, "night", "19:00");
eq(autoAmbience(at("2026-11-18T03:00")).time, "night", "03:00");

// season follows the month
eq(autoAmbience(at("2026-03-10T12:00")).season, "spring", "March");
eq(autoAmbience(at("2026-06-10T12:00")).season, "summer", "June");
eq(autoAmbience(at("2026-09-10T12:00")).season, "autumn", "September");
eq(autoAmbience(at("2026-11-18T12:00")).season, "winter", "November");
eq(autoAmbience(at("2027-01-05T12:00")).season, "winter", "January");

// festivals by the calendar, the lunar ones from a table
eq(autoAmbience(at("2026-02-10T12:00")).festival, "tet", "a week before Tết 2026 (17 Feb)");
eq(autoAmbience(at("2027-02-06T12:00")).festival, "tet", "Tết 2027");
eq(autoAmbience(at("2026-09-25T12:00")).festival, "midautumn", "Trung thu 2026");
eq(autoAmbience(at("2026-10-31T12:00")).festival, "halloween", "Halloween");
eq(autoAmbience(at("2026-12-24T12:00")).festival, "christmas", "Christmas Eve");
eq(autoAmbience(at("2026-11-18T12:00")).festival, "none", "an ordinary day");
eq(autoAmbience(at("2026-11-18T12:00")).weather, "clear", "no weather source: clear");

// a choice wins over Auto; snow only in winter
const auto = { season: "auto", weather: "auto", time: "auto", festival: "auto" };
eq(resolveAmbience({ ...auto, time: "night" }, at("2026-11-18T12:00")).time, "night", "chosen time");
eq(resolveAmbience({ ...auto, season: "summer", weather: "snow" }, at("2026-11-18T12:00")).weather, "clear", "snow in summer");
eq(resolveAmbience({ ...auto, weather: "snow" }, at("2026-11-18T12:00")).weather, "snow", "snow in an Auto winter");
eq(resolveAmbience({ ...auto, season: "nonsense" }, at("2026-06-10T12:00")).season, "summer", "a stored value that is no longer valid");
eq(weatherChoices("summer"), ["clear", "cloudy", "rain", "fog"], "summer weather");
eq(weatherChoices("winter"), ["clear", "cloudy", "rain", "snow", "fog"], "winter weather");
console.log("ambience ok");
