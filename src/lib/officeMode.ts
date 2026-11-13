/** Office view: "4d" shows the time slider for the last 30 minutes, "3d" only the present. Set in Settings. */
export type OfficeMode = "3d" | "4d";
export const OFFICE_MODE_KEY = "office.mode";
export const officeMode = (): OfficeMode => (localStorage.getItem(OFFICE_MODE_KEY) === "3d" ? "3d" : "4d");
