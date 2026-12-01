/** True in "ikeTerm Dev", the build for working on ikeTerm itself: system account only, no self-update. Set by `npm run dev:app` and `npm run build:dev`. */
export const IS_DEV_APP = import.meta.env.VITE_IKETERM_DEV === "1";
