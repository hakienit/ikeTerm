// Whether the specs press the macOS keys: on macOS, and on a runner that has the dev server read as macOS (IKT_E2E_FAKE_MAC=1, vite.config.ts).
export const isMacRun = process.platform === "darwin" || process.env.IKT_E2E_FAKE_MAC === "1";
