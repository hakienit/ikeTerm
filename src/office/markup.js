// The Office view's markup: the canvas, the HUD, the panels and the walk view's overlay. scene.js mounts it.
export const MARKUP = `<div id="of-app">
  <main>
    <canvas id="of-c" tabindex="0" aria-label="Văn phòng của các agent. Bấm vào một nhân vật để xem chi tiết."></canvas>
    <div id="of-loading" role="status" hidden>Đang tải văn phòng…</div>
    <nav id="of-hud" aria-label="Office">
      <!-- top left: the player (master plan H1); it opens the character settings -->
      <button id="of-player-card" class="hud-card" aria-expanded="false" aria-controls="of-charBox" title="Nhân vật và vai">
        <span class="face" id="of-face" aria-hidden="true"></span>
        <span class="who"><b id="of-pname"></b> <span class="role" id="of-prole"></span></span>
        <span class="chip" id="of-money" role="status" hidden></span>
      </button>
      <!-- top middle: what changes while playing -->
      <div id="of-pills">
        <button class="chip" id="of-missions" aria-expanded="false" aria-controls="of-missionBox"></button>
        <button class="chip" id="of-incidents" aria-expanded="false" aria-controls="of-incList" hidden></button>
        <span class="chip" id="of-clock" role="timer"></span>
      </div>
      <!-- bottom left: the actions (the bottom right is the music's); menus open above their button -->
      <div id="of-actions">
        <button class="chip" id="of-fit" title="Khung toàn cảnh">Toàn cảnh</button>
        <button class="chip" id="of-assign" style="color:var(--acc);border-color:var(--acc)">+ Giao việc</button>
        <button class="chip" id="of-quick" aria-expanded="false" aria-controls="of-quickBox">Truy cập nhanh</button>
        <button class="chip" id="of-gear" aria-expanded="false" aria-controls="of-gearBox" aria-label="Cài đặt Office" title="Cài đặt Office">⚙</button>
      </div>
      <aside id="of-quickBox" class="pop" hidden aria-label="Truy cập nhanh">
        <div class="pop-acts" id="of-quickActs"></div>
        <span class="h">Cũng có trong văn phòng</span>
        <button class="chip" id="of-org" aria-expanded="false" aria-controls="of-orgBox">Tổ chức</button>
        <button class="chip" id="of-shop" aria-expanded="false" aria-controls="of-shopBox">Shop</button>
        <button class="chip" id="of-env" aria-expanded="false" aria-controls="of-envBox">Môi trường</button>
      </aside>
      <aside id="of-gearBox" class="pop" hidden aria-label="Cài đặt Office">
        <span class="h" id="of-hLook">Bạn</span>
        <span class="h">Thế giới</span>
        <div class="dd" id="of-aSeason"></div><div class="dd" id="of-aWeather"></div><div class="dd" id="of-aTime"></div><div class="dd" id="of-aFest"></div>
        <span class="h" id="of-hSet">Âm thanh và phím</span>
        <button class="chip" id="of-walk" aria-pressed="true">Đi lại: bật</button>
        <button class="chip" id="of-sound" aria-pressed="true">Âm báo: bật</button>
        <button class="chip" id="of-music" aria-expanded="false" aria-controls="of-player">♪ Nhạc</button>
        <button class="chip" id="of-help" aria-expanded="false" aria-controls="of-legend">? Chú thích</button>
      </aside>
    </nav>
    <aside id="of-incList" class="inc" hidden aria-label="Sự cố"></aside>
    <aside id="of-orgBox" class="inc" hidden aria-label="Sơ đồ tổ chức"></aside>
<aside id="of-envBox" class="inc" hidden aria-label="Môi trường phát triển"></aside>
    <aside id="of-missionBox" class="inc" hidden aria-label="Nhiệm vụ"></aside>
    <aside id="of-shopBox" class="inc" hidden aria-label="Shop"></aside>
    <aside id="of-charBox" class="inc" hidden aria-label="Nhân vật"></aside>
    <aside id="of-legend" hidden aria-labelledby="of-keysH">
      <h4 id="of-keysH">Phím tắt</h4>
      <dl class="keys">
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>K</kbd></dt><dd>Bảng này</dd>
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>B</kbd></dt><dd>Menu bên trái</dd>
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>N</kbd></dt><dd>Workspace mới</dd>
        <dt><kbd>Shift</kbd>+<kbd>Tab</kbd></dt><dd>Đi lại / toàn cảnh</dd>
        <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>Đi, <kbd>Shift</kbd> chạy,<kbd>Space</kbd> nhảy</dd>
        <dt>Chuột</dt><dd>Nhìn quanh; Esc hiện con trỏ, bấm cảnh để nhìn tiếp</dd>
        <dt>Cuộn</dt><dd>Gần / xa</dd>
        <dt><kbd>F</kbd></dt><dd>Nói chuyện, giao việc ở bàn trống, ngồi ghế, lên xuống xe máy</dd>
        <dt><kbd>C</kbd></dt><dd>Ngồi bệt xuống đất; bấm lại để đứng</dd>
        <dt><kbd>X</kbd></dt><dd>Nằm xuống; bấm lại để đứng</dd>
        <dt><kbd>G</kbd></dt><dd>Vẫy tay</dd>
        <dt><kbd>Ctrl</kbd>+<kbd>F</kbd></dt><dd>Bay, <kbd>Space</kbd>/<kbd>C</kbd> lên xuống</dd>
        <dt><kbd>T</kbd>, <kbd>1</kbd>–<kbd>9</kbd></dt><dd>Checkpoint</dd>
        <dt><kbd>N</kbd></dt><dd>Agent đang chờ</dd>
        <dt><kbd>M</kbd></dt><dd>Bật / tắt bản đồ nhỏ</dd>
        <dt><kbd>P</kbd></dt><dd>Chế độ chụp ảnh: ẩn mọi lớp phủ</dd>
        <dt><kbd>V</kbd></dt><dd>Góc nhìn thứ nhất / thứ ba</dd>
      </dl>
      <h4>Chú thích</h4>
      <span class="chip"><span class="dot" style="background:var(--busy)"></span>busy: gõ phím</span>
      <span class="chip"><span class="dot" style="background:var(--waiting)"></span>waiting: bóng thoại !</span>
      <span class="chip"><span class="dot" style="background:var(--shell)"></span>shell: nhìn quanh, chờ lệnh nền</span>
      <span class="chip"><span class="dot" style="background:var(--error)"></span>stuck: hào quang đỏ, gãi đầu</span>
      <span class="chip"><span class="dot" style="background:var(--idle)"></span>idle: ngồi thoải mái, Zz</span>
      <span class="chip">bàn nhỏ cạnh bàn agent = subagent / tác vụ nền của agent đó (mỗi cái một người)</span>
      <span class="chip">đèn lồng = port dev server</span>
      <span class="chip">cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc</span>
      <span class="chip"><span class="dot" style="background:#7c7cf5"></span>giao việc cho subagent</span>
      <span class="chip"><span class="dot" style="background:#3ecf8e"></span>subagent trả kết quả</span>
      <span class="chip"><span class="dot" style="background:#f5a524"></span>session nhắn session</span>
      <span class="chip"><span class="dot" style="background:#c084fc"></span>worktree merge</span>
      <span class="chip">1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg</span>
      <span class="chip">Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước</span>
      <span class="chip">Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)</span>
      <span class="chip">Culi (ở sảnh) chạy tin giữa các phòng · Nô lệ (ở phòng Monitor) mang sự kiện tới session đích</span>
      <p id="of-note">Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.</p>
    </aside>
    <div id="of-labels"></div>
    <button class="chip" id="of-nowchip" hidden></button>
    <section id="of-player" hidden aria-label="YouTube">
      <div class="main">
        <div class="grip" id="of-ytGrip" role="separator" aria-label="Kéo để đổi cỡ" title="Kéo để đổi cỡ"></div>
        <div class="bar" id="of-ytBar"><button type="button" class="ic add" id="of-ytAdd" aria-label="Thêm link YouTube" title="Thêm link YouTube" aria-expanded="false" aria-controls="of-ytForm"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
          <span class="now" id="of-ytNow">♪</span>
          <form id="of-ytForm" hidden><input id="of-ytUrl" type="url" placeholder="Dán link YouTube rồi Enter" aria-label="Dán link YouTube rồi Enter"></form>
          <button type="button" class="ic" id="of-ytPrev" aria-label="Bài trước" title="Bài trước"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/></svg></button><button type="button" class="ic" id="of-ytNext" aria-label="Bài sau" title="Bài sau"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/></svg></button>
          <button type="button" class="ic" id="of-ytShuffle" aria-pressed="false" aria-label="Phát ngẫu nhiên" title="Phát ngẫu nhiên"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.46-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.97a4 4 0 0 1 3.3 1.7l.5.8"/><path d="M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.5-.7"/></svg></button>
          <button type="button" class="ic" id="of-ytSideBtn" aria-label="Danh sách nhạc đã lưu" title="Danh sách nhạc đã lưu" aria-controls="of-ytSide" aria-expanded="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h12"/></svg></button>
          <button type="button" class="ic" id="of-ytMin" aria-label="Thu nhỏ" title="Thu nhỏ"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></button><button type="button" class="ic" id="of-ytStop" aria-label="Tắt nhạc" title="Tắt nhạc"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>
        <div id="of-ytFrame"></div>
        <span class="hint" id="of-ytMsg"></span>
      </div>
      <aside id="of-ytSide" aria-label="Danh sách nhạc đã lưu"><div class="h">Đã lưu</div><ul id="of-ytList"></ul></aside>
    </section>
    <div id="of-asks" aria-label="Agent đang hỏi"></div>
    <div id="of-card" role="dialog" aria-label="Chi tiết agent"></div>
    <div id="of-monCard" role="dialog" aria-label="Monitor"></div>
    <dialog id="of-assignDlg" aria-labelledby="of-assignTitle">
      <form method="dialog" id="of-assignForm">
        <h3 id="of-assignTitle">Giao việc cho agent mới</h3>
        <div class="field"><span>Worktree</span><div class="dd" id="of-aWt"></div></div>
        <div class="field"><span>Agent</span><div class="dd" id="of-aAgent"></div></div>
        <label>Việc cần làm<textarea id="of-aPrompt" rows="4" placeholder="Ví dụ: viết e2e test cho Office view"></textarea></label>
        <label class="check"><input type="checkbox" id="of-aPlan" checked> Lập kế hoạch trước, chờ tôi duyệt</label>
        <p class="hint">Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.</p>
        <p class="hint">Để trống: chỉ mở Claude ở đó.</p>
        <div class="actions"><button value="cancel" formnovalidate>Huỷ</button><button value="ok" class="primary">Giao việc</button></div>
      </form>
    </dialog>
  </main>
  <footer id="of-timeline">
    <button id="of-play" aria-label="Phát lại">▶</button>
    <span class="chip" id="of-tLabel">bây giờ</span>
    <input type="range" id="of-t" min="-1800" max="0" step="5" value="0" aria-label="Thời điểm (30 phút qua)">
    <span class="chip">−30 phút … bây giờ</span>
  </footer>
</div>`;
