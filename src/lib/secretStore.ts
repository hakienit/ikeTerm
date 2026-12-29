/** Where a host keeps its tokens (IKE-276, H4). Pure: the Tauri call is in `useSecretStore.ts`. The type is the wire of `secrets.store`. */
export type SecretStoreState = {
  kind: "keychain" | "credman" | "file" | "unavailable" | "absent";
  /** `locked` with unavailable (a 5 s timeout too); `linux`, `switch`, `legacy`, `unreadable` with file. */
  reason?: "locked" | "linux" | "switch" | "legacy" | "unreadable";
  /** The per-host switch: keep new tokens in a file. */
  inFile: boolean;
  /** Tokens still in secrets.json, waiting to move. */
  pending: number;
};

/** What the panel knows: reading, the host did not answer, or its answer (`null`: a host before `secrets.store`). */
export type StoreView = { phase: "loading" } | { phase: "error"; error: string } | { phase: "ready"; state: SecretStoreState | null };

/** The translator, named `tr` so that the literals below are found by the i18n check. */
export type Tr = (key: string, params?: Record<string, string | number>) => string;

/** `data-state` of the line: `kind` or `kind:reason`; `loading`, `error` or `nocap` before a state. */
export function viewKey(v: StoreView): string {
  if (v.phase !== "ready") return v.phase;
  if (!v.state) return "nocap";
  return v.state.reason ? `${v.state.kind}:${v.state.reason}` : v.state.kind;
}

/** The lines for a view, the first one is the state; a second one tells how many tokens are still in the old file. */
export function viewLines(v: StoreView, tr: Tr, remote = false): string[] {
  if (v.phase === "loading") return [tr("Đang kiểm tra nơi lưu token…")];
  if (v.phase === "error") return [tr("Chưa hỏi được host về nơi lưu token: {why}", { why: v.error })];
  const s = v.state;
  if (!s) return [tr("Host này là bản cũ: khởi động lại host sau khi cập nhật để dùng token.")];
  switch (s.kind) {
    case "keychain":
      return s.pending > 0
        ? [
            tr(remote ? "Token của host này nằm trong kho khóa của hệ thống." : "Token của máy này nằm trong kho khóa của hệ thống."),
            tr("Còn {n} token chưa chuyển khỏi tệp cũ; bấm Thử lại hoặc khởi động lại.", { n: s.pending }),
          ]
        : [tr(remote ? "Token của host này nằm trong kho khóa của hệ thống." : "Token của máy này nằm trong kho khóa của hệ thống.")];
    case "credman":
      return [tr("Token nằm trong Credential Manager của Windows.")];
    case "absent":
      return [tr("Không có kho khóa, chưa lưu token.")];
    case "unavailable":
      return [
        tr(
          "Kho khóa đang khóa hoặc lời hỏi đã bị hủy. Mở khóa rồi bấm Thử lại. Nếu còn một hộp thoại mở khóa của hệ thống trên màn hình, đó là do ikeTerm hỏi kho khóa (app và host mỗi bên tối đa một lần); bấm Hủy hoặc mở khóa đều được.",
        ),
      ];
    default:
      switch (s.reason) {
        case "linux":
          return [
            tr(
              remote
                ? "Token nằm trong tệp trên host này (chỉ chủ máy đọc được). Linux chưa dùng kho khóa."
                : "Token nằm trong tệp trên máy này (chỉ chủ máy đọc được). Linux chưa dùng kho khóa.",
            ),
          ];
        case "legacy":
          return [tr("Không có kho khóa: host vẫn đọc tệp secrets.json cũ và không xóa nó.")];
        case "unreadable":
          return [tr("Tệp secrets.json hỏng, không đọc được; ikeTerm không sửa nó.")];
        default:
          return [
            tr(remote ? "Token nằm trong tệp trên host này, không có kho khóa (đã bật)." : "Token nằm trong tệp trên máy này, không có kho khóa (đã bật)."),
          ];
      }
  }
}

/** A line that needs the owner's care: the store is missing, locked or the file is damaged, or the host is old or silent. */
export function needsCare(v: StoreView): boolean {
  if (v.phase === "error") return true;
  if (v.phase === "loading") return false;
  const s = v.state;
  return !s || s.kind === "absent" || s.kind === "unavailable" || s.reason === "unreadable";
}

/** "Thử lại" asks the store again: after unavailable, and while tokens wait in the old file. */
export function showRetry(s: SecretStoreState | null): boolean {
  return !!s && (s.kind === "unavailable" || (s.kind === "keychain" && s.pending > 0));
}

/** The file switch is offered where a key store is the route and is missing, or the file is already in use for it. Never on a working store. */
export function showSwitch(s: SecretStoreState | null): boolean {
  if (!s) return false;
  if (s.kind === "absent" || s.kind === "unavailable") return true;
  return s.kind === "file" && (s.reason === "switch" || s.reason === "legacy");
}

/** The line for a token the host reports as a boolean. A store that cannot answer sends its cause (`error`, `webhook_error`) and leaves the flag: the cause comes before "not saved". */
export function savedText(saved: boolean | undefined, cause: string | null | undefined, ok: string, missing: string): string {
  return saved ? ok : cause || missing;
}

/** Bash of a run can read the host's tokens: the run is not fenced, or an account file widens the fence (AC21). */
export function tokensReadable(unfencedWhy: string | null, widenedBy?: string[]): boolean {
  return !!unfencedWhy || (widenedBy?.length ?? 0) > 0;
}
