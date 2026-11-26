/** Office view: "4d" shows the time slider for the last 30 minutes, "3d" only the present. Set in Settings. */
export type OfficeMode = "3d" | "4d";
export const OFFICE_MODE_KEY = "office.mode";
export const officeMode = (): OfficeMode => (localStorage.getItem(OFFICE_MODE_KEY) === "3d" ? "3d" : "4d");

/** Office view on/off ("0" off). It is heavy, so turning it off hides its button and unmounts it. Set in Settings. */
const OFFICE_ON_KEY = "office.on";
const OFFICE_ON_EVENT = "office-on";
export const officeOn = () => localStorage.getItem(OFFICE_ON_KEY) !== "0";
export const setOfficeOn = (on: boolean) => {
  localStorage.setItem(OFFICE_ON_KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(OFFICE_ON_EVENT));
};
/** Follows the setting while mounted. */
export const onOfficeOn = (fn: (on: boolean) => void) => {
  const h = () => fn(officeOn());
  window.addEventListener(OFFICE_ON_EVENT, h);
  return () => window.removeEventListener(OFFICE_ON_EVENT, h);
};
