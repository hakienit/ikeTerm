# Danh tính `desktop` (IKE-195)

Spec, ngày 2026-12-07. Người dùng chọn A + B (xem mục 6).

## 1. Vấn đề

Host tin lời tự khai `client: "desktop"` trong `hello`. Lệnh duyệt gate, duyệt đề xuất, đổi PIN và tạo token API đều chỉ kiểm lời khai này. Spec P3 (`docs/p3-orchestrator-spec.md`, câu 3 của mục Grant) đã ghi giới hạn này và hẹn quyết định sau.

Kẻ tấn công cần lo nhất là **một tác tử do chính ikeTerm chạy**: Claude có Bash, chạy dưới cùng tài khoản hệ điều hành, và có thể bị prompt injection (từ một issue, một trang web hay một tệp trong repo). Nếu nó tự duyệt được gate của chính nó, cổng duyệt của người không còn ý nghĩa. Đây là goal cốt lõi.

## 2. Đã kiểm: các đường tới "duyệt"

| Đường | Tác tử cùng tài khoản làm được gì |
| --- | --- |
| Socket của host (`~/.iketerm/host.sock`, hoặc named pipe trên Windows) | Đọc token trong `host.json`, nối vào, gửi `hello` khai `desktop`, rồi duyệt bất cứ gì. |
| `iketerm-host proxy` | Tự điền token vào mọi `hello`, bất kể nó khai `client` gì. |
| **`host.db`** (SQLite, quyền `600` nhưng thuộc cùng người dùng) | Ghi thẳng `UPDATE gates SET state='approved'`, chèn một token API, hay thay mã băm của PIN. Không cần đi qua host. |
| API cục bộ và trang điện thoại | Có token hoặc PIN riêng, nhưng chúng nằm trong `host.db` nên sửa được như dòng trên. |
| Một Desktop thứ hai được điều khiển từ ngoài | Build có devtools; WebView2 đọc cờ gỡ lỗi từ biến môi trường. |
| Ký số trên macOS | Bản cài là **ad-hoc** (`codesign -dv`: `Signature=adhoc`, không có TeamIdentifier). Một mục Keychain gắn riêng cho app sẽ mất quyền đọc sau mỗi lần cập nhật. Keychain hiện được ghi bằng lệnh `security`, nên tiến trình nào gọi `security` cũng đọc được. |
| Windows và Linux | Credential Manager và Secret Service không có ACL theo từng app: tiến trình nào cùng tài khoản cũng đọc được. |

**Kết luận:** chứng minh danh tính ở `hello` chỉ đóng hai dòng đầu. Tác tử có Bash vẫn sửa được `host.db`. Muốn đóng thật thì phải **giới hạn chính tác tử**: không cho nó đọc hay ghi thư mục dữ liệu, và không cho nó nối vào socket.

## 3. Công cụ có sẵn: sandbox của Claude Code

Đã đọc tài liệu ngày 2026-12-07 (code.claude.com/docs/en/sandboxing):
- **Cơ chế:** macOS dùng Seatbelt. Linux dùng bubblewrap; chặn unix socket cần thêm seccomp. **Windows native không có sandbox.**
- **Bật qua `--settings` (phạm vi tin cậy):**
  - `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands: false` (chế độ nghiêm, bỏ qua cả `dangerouslyDisableSandbox`);
  - `filesystem.denyRead` và `denyWrite`;
  - các luật `Read(...)` và `Edit(...)` trong `permissions.deny`, áp cho cả công cụ Read và Edit.
- **Mạng:** đi qua một proxy có danh sách cho phép, mặc định rỗng. Unix socket bị chặn trừ khi được cho phép.
- **Những thứ vẫn chạy ngoài sandbox:** hook, máy chủ MCP, các lệnh trong `excludedCommands`.

## 4. Các hướng

**A. Giới hạn các lần chạy do host khởi động (khuyên).** Mọi lần chạy headless đều thêm `--settings` với:
- sandbox bật ở chế độ nghiêm;
- `denyRead` và `denyWrite` cho thư mục dữ liệu, gồm `host.json`, `host.db`, `host.sock` và các tệp cấu hình;
- `permissions.deny` cho `Read` và `Edit` vào thư mục đó.

Nó đóng: tác tử của chính ikeTerm không sửa được `host.db`, không đọc được token, không nối được socket. Áp cho cả máy từ xa, vì host ở đó chạy tác tử của chính nó.

Nó không đóng được:
- Windows native: không có sandbox. Hướng đề xuất: trên Windows, lần chạy có gate thì vẫn chạy, nhưng Cài đặt nói rõ là không được giới hạn. Hoặc, nếu người dùng muốn, từ chối chạy (`failIfUnavailable`).
- Tab Claude tương tác mà người dùng tự mở trong terminal.
- Mã độc khác chạy cùng tài khoản.

Cái giá: sandbox chặn mạng của tác tử. Phải cho phép các domain cần dùng (git, npm…), qua một danh sách trong hồ sơ chạy, mặc định là những domain phổ biến. Một số lệnh có thể hỏng. Cần thử thật trên macOS và Linux.

**B. Thêm bằng chứng ở `hello`.** Host tạo một challenge, Desktop ký nó bằng một khóa riêng. Lời khai `desktop` không có chữ ký đúng thì bị coi là `api`.
- Đóng socket và proxy, nhưng chỉ khi tác tử không đọc được khóa và không sửa được `host.db` (tức là phải có A đi kèm).
- Khóa cất ở đâu:
  - macOS: Keychain qua Security framework, gắn ACL riêng cho app. Với bản ký ad-hoc, quyền đọc mất sau mỗi lần cập nhật.
  - Windows và Linux: tiến trình nào cùng tài khoản cũng đọc được.
- Phải có thêm cap mới, cách đăng ký khóa lần đầu, và cách đặt lại (xóa tệp để đặt lại thì kẻ tấn công cũng làm được).

**C. Chỉ ghi rõ giới hạn.** Thêm một dòng vào Cài đặt và README rồi đóng ticket.

## 5. Đề xuất

Làm A trước, vì chỉ A đóng được đường `host.db`. B để sau, khi bản macOS có chữ ký thật (Developer ID). Nếu không, B chỉ làm hệ thống trông an toàn hơn thực tế.

## 6. Quyết định của người dùng (2026-12-07)

- **Làm A + B.** A trước (IKE-202), B sau (IKE-203).
- **A, mạng:** mặc định cho phép một danh sách domain phổ biến, người dùng thêm hay bớt trong Cài đặt: `github.com`, `*.githubusercontent.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`, `crates.io`, `static.crates.io`, `gitlab.com`.
- **A, Windows native:** vẫn chạy, không có sandbox. Cài đặt và hộp Chạy quy trình nói rõ rằng trên máy này cổng duyệt không chặn được tác tử.
- **A2, danh sách domain:** một danh sách chung cho cả host, sửa trong Cài đặt, chỉ Desktop sửa được. Máy từ xa có danh sách riêng của nó.
- **A2, tắt sandbox:** cho tắt bằng một công tắc trong Cài đặt, mặc định bật. Khi tắt, Cài đặt và hộp Chạy quy trình nói rõ cổng duyệt không chặn được tác tử.
- **A2, Linux thiếu bubblewrap:** như Windows: vẫn chạy, có cảnh báo, kèm cách cài.
- **B, khóa:** Desktop tạo khóa và đưa cho host qua stdin khi khởi động host; host chỉ lưu mã băm. Muốn đặt lại khóa thì bấm một nút trong Cài đặt, và chỉ Desktop đã xác thực mới bấm được. Mất khóa hoàn toàn thì người dùng tắt host và tự xóa tệp khóa. Spec phải ghi rõ rằng một tiến trình chạy ngoài sandbox cũng làm được việc xóa đó.
- **Keychain (IKE-204, 2026-12-07):** chuyển token của ikeTerm (bot Discord, Monitor) ra khỏi Keychain, vào một tệp `600` trong thư mục dữ liệu. Windows giữ Credential Manager.
- **B, kiểu chứng minh (2026-12-07):** chữ ký Ed25519. Khóa riêng của Desktop nằm trong thư mục dữ liệu, không trong Keychain. Host giữ khóa công khai, không phải mã băm. Xem mục 9.

## 7. A, phần host (IKE-202, 2026-12-07)

Thử thật bằng haiku trên macOS, với `--settings` mang sandbox ở chế độ nghiêm. Trong Bash:
- đọc `host.json` bị chặn ("Operation not permitted");
- `touch host.json` bị chặn;
- sqlite3 ghi `host.db` bị chặn ("unable to open database file");
- nối vào một unix socket đang nghe trong thư mục dữ liệu bị chặn;
- curl tới example.com bị chặn ("host is not on the allow list"), còn github.com trả 200.

Trong một git worktree dưới thư mục home, cùng bộ cài đặt: `git commit` chạy được, `git ls-remote origin` qua HTTPS chạy được, `gh api user` chạy được (sau khi thêm `enableWeakerNetworkIsolation`, xem dưới).

Hook và cấu hình git: tác tử ghi được thư mục làm việc, nhưng sandbox của Claude Code chặn ghi `hooks/` và `config` trong thư mục `.git` chung của repo ("Operation not permitted"). Vì vậy nó không cài được hook hay `core.fsmonitor` để Desktop (Source Control chạy `git status`) chạy thay nó ngoài sandbox. Host không chạy lệnh nào trong thư mục của lần chạy, ngoài chính `claude`.

Phát hiện khi thử, và đã sửa trong thiết kế:
- Không thể chặn ghi cả thư mục dữ liệu rồi mở lại `claude-profiles`: `allowWrite` không mở lại được chỗ đã nằm trong `denyWrite`; chỉ `allowRead` làm được. Vì vậy Bash không ghi được gì trong thư mục dữ liệu, còn đọc thì được riêng `claude-profiles`. Claude ghi bộ nhớ bằng công cụ Write, không bị sandbox chặn. Claude Code tự chặn ghi vào thư mục cấu hình của lần chạy (`CLAUDE_CONFIG_DIR`).
- Bash không ghi được `~/.npm` nữa, nên npm báo EPERM. Host chỉ cho ghi các thư mục cache đã có sẵn: `~/.npm/_cacache`, `~/.npm/_logs`, `~/.cargo/registry`, `~/.cargo/git`, `~/go/pkg/mod`, `~/.bun/install/cache`, `~/.cache`, `~/Library/Caches`. Không cho ghi cả `~/.cargo`, `~/go` hay `~/.bun`, vì chúng chứa thư mục `bin` nằm trên PATH: tác tử sẽ cài được chương trình mà host hay lần chạy sau khởi động ngoài sandbox. Một test kiểm rằng không thư mục nào được ghi chứa thư mục của PATH.
- Công cụ Edit không được sửa cấu hình của các tài khoản (`settings.json`, `.claude.json`, `hooks`, `plugins`, `agents`, `commands`, `skills`), cả trong `claude-profiles` lẫn `~/.claude` và `~/.claude.json` của tài khoản hệ thống, vì hook và máy chủ MCP chạy ngoài sandbox.
- Công cụ Write và Edit ở chế độ `acceptEdits` (mức "Cho sửa tệp" và "Cho chạy lệnh") chỉ ghi trong thư mục làm việc: thử thật, ghi ra ngoài bị từ chối (`permission_denials`). Không mức nào của ikeTerm cho phép `Write` hay `Edit` trần.
- `gh` (viết bằng Go) báo lỗi chứng chỉ TLS (`OSStatus -26276`) trong sandbox macOS. `enableWeakerNetworkIsolation: true` mở dịch vụ trust của hệ thống cho nó; sau đó `gh api user` chạy được, còn thư mục dữ liệu vẫn bị chặn đọc.
- `autoAllowBashIfSandboxed: false`, để Bash vẫn theo quyền của lần chạy chứ không tự được cho phép.
- Danh sách domain thêm `api.github.com` và `codeload.github.com`, vì `gh` và tải gói từ GitHub cần chúng.
- `failIfUnavailable: false`, đúng lựa chọn của người dùng cho Windows. Linux thiếu bubblewrap cũng chạy không có sandbox.

Code:
- `src-tauri/src/host/runtime/claude/sandbox.rs` dựng bộ cài đặt sandbox.
- Lần chạy headless thêm `--settings` ở cuối dòng lệnh.
- Lần chạy tương tác gộp sandbox vào `--settings` đã có hook. Sandbox của argv bị thay, còn luật deny thì được nối thêm.
- Luật quyền chặn công cụ Read và Edit trên từng tệp, từng thư mục của host, trừ `claude-profiles`.
- Lệnh dựng sandbox mà lỗi thì lần chạy tương tác không khởi động, chứ không chạy mà thiếu hàng rào.
- Test `a_real_claude_takes_the_fence` (`#[ignore]`, chạy tay, đã qua ngày 2026-12-07) dùng claude thật với haiku, ở chế độ `acceptEdits`:
  - Bash không đọc được token, không ghi được db, không nối được socket, không ra được example.com, nhưng đọc được thư mục tài khoản;
  - công cụ Write không ghi được `host.json`, cũng không tạo được `api.json` (tệp chưa có lúc bắt đầu chạy); `permission_denials` cho thấy model có thử cả hai;
  - công cụ Read và Write vẫn dùng được trong thư mục tài khoản (bộ nhớ của Claude), khi lần chạy cho phép `Write` trần. Ở `acceptEdits` không có `Write` trần (mọi mức của ikeTerm), Write chỉ ghi trong thư mục làm việc.

Chưa kiểm:
- Linux (bubblewrap; unix socket chỉ bị chặn khi có seccomp).
- Windows: không có sandbox, chỉ có luật quyền, mà luật quyền cũng bị bỏ vì chưa rõ cách Windows viết đường dẫn tuyệt đối.
- Grep thật trên tệp của host. Read, Write và Bash đã kiểm (xem test dưới).
- Tệp mới mà host bắt đầu ghi vào thư mục dữ liệu sau này: luật của công cụ ghi tên từng tệp (`HOST_FILES` cộng với những gì có sẵn lúc bắt đầu chạy), nên tên mới phải được thêm vào danh sách. Bash thì đã bị chặn cả thư mục.
- git qua ssh (cổng 22 không đi qua proxy).
- Máy chủ MCP và hook chạy ngoài sandbox, theo luật của Claude Code.

## 8. A2: Cài đặt và cảnh báo (IKE-202, 2026-12-07)

- Host có cap mới `sandbox` và hai lệnh `sandbox.get`, `sandbox.set`. Chỉ client tự khai `desktop` mới gọi được: tắt sandbox thì tác tử tự duyệt được cổng của nó.
- Lựa chọn của người dùng nằm trong `sandbox.json` của thư mục dữ liệu, được ghi qua tệp tạm rồi đổi tên. Lần chạy không ghi được tệp này: Bash bị chặn cả thư mục, công cụ Edit bị luật quyền chặn.
- Tệp thiếu hoặc hỏng thì coi là sandbox bật với danh sách mặc định, không bao giờ coi là tắt. Danh sách rỗng nghĩa là không ra mạng.
- Khi tắt, host không thêm khóa `sandbox` vào `--settings`, để sandbox người dùng tự đặt (nếu có) vẫn giữ. Luật quyền của công cụ Read và Edit vẫn còn.
- Host dò một lần, khi được hỏi lần đầu:
  - Windows: không có sandbox;
  - macOS: có `/usr/bin/sandbox-exec`;
  - Linux: chạy thử `bwrap` thật (có thì chưa đủ, vì nhân có thể chặn user namespace), rồi kiểm `socat`.
- Cài đặt › Agent có thẻ "Sandbox của lần chạy":
  - chọn máy (máy này hoặc host từ xa);
  - công tắc bật/tắt; tắt thì hỏi lại;
  - danh sách domain, mỗi dòng một domain, có nút về mặc định;
  - cảnh báo khi máy không có sandbox hay sandbox đang tắt.
- Hộp Chạy quy trình (cả khi duyệt yêu cầu từ API và từ bot) và hộp chạy Task cảnh báo khi host được chọn chạy tác tử không bị giới hạn: sandbox tắt, máy không có sandbox, hoặc host cũ chưa có cap `sandbox`.

Test `real_claude_run_is_fenced_haiku` (`#[ignore]`, chạy tay, đã qua ngày 2026-12-07) chạy claude thật qua adapter của host, đúng dòng lệnh host dựng: Bash `cat host.json` bị chặn ("Operation not permitted").

Keychain: sandbox của Claude Code không chặn Keychain. Đã thử: Bash trong sandbox chạy `security find-generic-password ... -w` và in được bí mật, có hay không có `enableWeakerNetworkIsolation`. Token ikeTerm cất ở đó (bot Discord, Monitor) vì vậy đọc được, và có thể bị gửi tới một domain được phép. Không token nào duyệt được cổng: người giữ token bot không bấm được thay người dùng đã ghép, và mã duyệt chỉ có khi chính người dùng đề xuất. Chặn cả `~/Library/Keychains` thì giữ được Keychain nhưng `gh` trong lần chạy mất đăng nhập. Người dùng chọn chuyển token ra khỏi Keychain (IKE-204). Linux Secret Service chưa kiểm.

Chưa làm: thẻ duyệt trên điện thoại (bot Discord, trang điện thoại) chưa cảnh báo khi host không có sandbox.

## 8b. Token ra khỏi Keychain (IKE-204, 2026-12-07)

- macOS và Linux: token của ikeTerm (Monitor, Linear, bot Discord) nằm trong `secrets.json` của thư mục dữ liệu, quyền `600`, ghi qua tệp tạm rồi đổi tên. Cả hai tên nằm trong `HOST_FILES`, và cả thư mục bị sandbox chặn đọc, nên lần chạy không đọc được.
- Windows giữ Credential Manager: không có sandbox, nên chuyển cũng không được gì.
- Chuyển dần: lần đầu một token được hỏi mà tệp chưa có, ikeTerm lấy nó từ Keychain, ghi vào tệp, rồi xóa mục Keychain. Bản dev (thư mục `~/.iketerm-dev`) chỉ chép, không xóa, để bản cài đặt vẫn tìm thấy token.
- Linux trước đây không lưu được token; giờ lưu được.
- Còn lại: mục Keychain của app khác vẫn đọc được từ lần chạy, trong đó có `gh` và thông tin đăng nhập của Claude Code (`Claude Code-credentials`). Người dùng chọn chặn cả Keychain với lần chạy, và host đưa `GH_TOKEN` cho lần chạy để `gh` vẫn chạy (IKE-205).
- App cũ đang chạy host cũ: host cũ vẫn đọc Keychain. Sau khi app mới chuyển token bot đi, host cũ không thấy token nữa cho tới khi nó được khởi động lại.

## 8c. Chặn Keychain với lần chạy (IKE-205, 2026-12-07)

- Trên macOS, sandbox của lần chạy thêm `~/Library/Keychains` vào `denyRead`. Bash không đọc được mục Keychain nào, kể cả thông tin đăng nhập của Claude Code.
- Host đọc `gh auth token` ngoài sandbox và đưa vào môi trường của lần chạy:
  - `GH_TOKEN`, để `gh` chạy;
  - `GIT_CONFIG_COUNT`/`KEY_0`/`VALUE_0`, thêm helper `!gh auth git-credential` cho HTTPS tới github.com, vì helper `osxkeychain` không đọc được Keychain nữa.
- Không làm gì khi sandbox tắt, khi không phải macOS, khi host đã có `GH_TOKEN` (lần chạy thừa hưởng nó), hoặc khi `gh` chưa đăng nhập. `GIT_CONFIG_COUNT` có sẵn của người dùng thì giữ nguyên.
- Đã thử thật với haiku:
  - qua adapter của host: Keychain bị chặn ("could not be found"), `gh api user` trả đúng tên đăng nhập;
  - với cùng môi trường: `git push` qua HTTPS một nhánh tạm vào repo thử riêng tư chạy được (nhánh đã xóa).
- Chưa kiểm: git của GitLab hay máy chủ khác qua HTTPS (không có helper thay thế), và công cụ khác đọc Keychain.

## 9. B: chữ ký ở `hello` (IKE-203)

Người dùng chọn B đầy đủ, với chữ ký Ed25519 (2026-12-07).

- **Khóa:** Desktop tạo một cặp khóa Ed25519. Khóa riêng nằm trong một tệp `600` trong thư mục dữ liệu; sandbox chặn lần chạy đọc nó (tên tệp nằm trong `HOST_FILES`). Không dùng Keychain, vì lần chạy đọc được Keychain.
- **Host:** giữ khóa công khai. Trả lời `hello` mang một số ngẫu nhiên. Desktop ký số đó và gửi một lệnh chứng minh, sau một cap mới; host cũ không biết cap thì không bị gửi gì.
- **Tên của kết nối:** nơi duy nhất quyết định là chỗ `server.rs` đặt tên kết nối. Một kết nối khai `desktop` mà chưa chứng minh thì bị hạ xuống. Nhờ vậy mọi kiểm tra "chỉ Desktop" giữ nguyên.
- **Đăng ký:** chỉ khi host chưa có khóa nào. Desktop khởi động host thì đưa khóa công khai qua stdin. Host tự chạy lúc đăng nhập thì Desktop đăng ký ở lần nối đầu: ai nối trước thì được, nên đây là điểm yếu đã biết.
- **Đặt lại:** nút trong Cài đặt, chỉ Desktop đã chứng minh mới bấm được. Mất khóa hoàn toàn: người dùng tắt host và tự xóa tệp khóa công khai. Một tiến trình chạy ngoài sandbox cũng làm được việc xóa đó.
- **B đóng được gì:** một tiến trình nối vào socket (hay qua `iketerm-host proxy`) với token nhưng không có khóa riêng thì không duyệt được cổng.
- **B không đóng được gì:** tiến trình chạy ngoài sandbox (sandbox tắt, Windows, tab Claude tự mở, mã độc cùng tài khoản) đọc được tệp khóa riêng, y như đọc token trong `host.json`. Lần chạy trong sandbox thì đã bị A chặn khỏi socket, token và khóa.
