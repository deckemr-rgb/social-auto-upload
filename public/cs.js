// ================= CS WhatsApp =================
// Memakai helper global dari app.js: $, api, esc, toast, timeAgo, Icon, state.

(() => {
  const cs = { cfg: null, status: null, sim: [], simMode: "bot", simLast: null, timer: null, chatsTimer: null, dirty: false };
  const isOwner = () => state.me?.role === "owner";

  /** Format teks WhatsApp: *tebal*, _miring_, ~coret~, baris baru. */
  function waFormat(text) {
    return esc(text)
      .replace(/\*([^*\n]+)\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?])/g, "$1<i>$2</i>")
      .replace(/~([^~\n]+)~/g, "<s>$1</s>")
      .replace(/\n/g, "<br>");
  }
  const clock = (d = new Date()) => d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

  async function copy(text, what) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} disalin`);
    } catch {
      toast("Gagal menyalin. Salin manual dari kolom.", true);
    }
  }

  // ---------- Koneksi ----------
  function renderConn() {
    const st = cs.status;
    const el = $("#cs-conn");
    if (!st) return;
    const head = `<h2 data-icon-done="1">${Icon("qr")}Koneksi WhatsApp</h2>`;
    let body = "";
    if (st.status === "open") {
      body = `<div class="cs-state ok"><span class="dot"></span><div><b>Tersambung</b><small>+${esc(st.me?.id ?? "")}${
        st.me?.name ? ` · ${esc(st.me.name)}` : ""
      } · bot ${st.enabled ? "aktif" : "nonaktif"}</small></div></div>
      ${isOwner() ? `<div class="actions"><button class="btn" data-cs="stop">Matikan sementara</button><button class="btn danger" data-cs="logout">Keluarkan perangkat</button></div>` : ""}`;
    } else if (st.status === "qr" && st.qr) {
      body = `<div class="cs-qr"><img src="${st.qr}" alt="Kode QR WhatsApp" width="220" height="220" />
        <ol><li>Buka <b>WhatsApp</b> di HP nomor CS.</li><li>Ketuk <b>⋮ / Setelan → Perangkat tertaut</b>.</li>
        <li>Ketuk <b>Tautkan perangkat</b>, lalu pindai kode ini.</li></ol></div>
        <p class="muted small">Kode berganti otomatis tiap beberapa detik. Halaman ini ikut memperbarui.</p>`;
    } else if (st.status === "connecting") {
      body = `<div class="cs-state"><span class="spin" aria-hidden="true"></span><div><b>Menyambungkan…</b><small>Menyiapkan kode QR atau memulihkan sesi.</small></div></div>`;
    } else {
      body = `<div class="cs-state off"><span class="dot"></span><div><b>Belum tersambung</b><small>${esc(
        st.error ?? "Tautkan nomor WhatsApp CS agar bot bisa membalas chat klien.",
      )}</small></div></div>
      <div class="actions"><button class="btn primary" data-cs="connect">${Icon("qr")}Tautkan WhatsApp</button></div>`;
    }
    el.innerHTML = `${head}${body}<p class="muted small cs-warn">Disarankan memakai nomor khusus CS (WhatsApp Business). Tautan ini tidak resmi seperti WhatsApp Web, jadi jangan dipakai untuk kirim pesan massal agar nomor tidak diblokir.</p>`;
  }

  async function loadStatus() {
    try {
      cs.status = await api("/cs/status");
      renderConn();
      renderShare();
      const fast = ["qr", "connecting"].includes(cs.status.status);
      clearTimeout(cs.timer);
      if (currentView() === "cs") cs.timer = setTimeout(loadStatus, fast ? 2000 : 8000);
    } catch (err) {
      toast("Gagal memuat status WhatsApp: " + err.message, true);
    }
  }

  $("#cs-conn").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-cs]");
    if (!btn) return;
    const act = btn.dataset.cs;
    if (act === "logout" && !confirm("Keluarkan perangkat ini dari WhatsApp? Bot berhenti dan perlu scan QR lagi untuk menautkan."))
      return;
    btn.disabled = true;
    try {
      if (act === "connect") await api("/cs/connect", { method: "POST" });
      else await api("/cs/disconnect", { method: "POST", body: { logout: act === "logout" } });
      await loadStatus();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });

  // ---------- Tautan untuk klien ----------
  function renderShare() {
    const el = $("#cs-share");
    const cfg = cs.cfg;
    if (!cfg) return;
    const short = cfg.waNumber ? `https://wa.me/${cfg.waNumber}` : null;
    const link = cfg.waNumber ? `${short}?text=${encodeURIComponent(cfg.openingMessage)}` : null;
    const page = `${location.origin}/cs`;
    const redirect = `${location.origin}/wa`;
    const button = link
      ? `<a href="${link}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;padding:12px 20px;border-radius:999px;background:#1f9d55;color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none">Chat CS via WhatsApp</a>`
      : "";
    el.innerHTML = `<h2 data-icon-done="1">${Icon("link")}Tautan CS untuk Klien</h2>
      ${
        link
          ? `<label class="field"><span>Tautan WhatsApp pendek</span>
              <div class="copy-row"><input readonly value="${esc(short)}" /><button type="button" class="btn" data-copy="short">${Icon("copy")}Salin</button>
              <a class="btn" href="${esc(short)}" target="_blank" rel="noopener" title="Coba buka">${Icon("external")}Buka</a></div>
              <small class="muted">Kolom chat klien masih kosong, tapi bot tetap menyapa dan mengirim menu di pesan pertama apa pun. Cocok untuk bio Instagram atau kartu nama.</small></label>
            <details class="help"><summary>Tautan dengan pesan pembuka terisi (lebih panjang)</summary>
              <div class="copy-row"><input readonly value="${esc(link)}" /><button type="button" class="btn" data-copy="link">${Icon("copy")}Salin</button>
              <a class="btn" href="${esc(link)}" target="_blank" rel="noopener" title="Coba buka">${Icon("external")}Buka</a></div>
              <small class="muted">Tautan pendek dari server ini: <code>${esc(redirect)}</code> mengarah ke tautan di atas. Bisa dipakai klien setelah server dipasang di domain publik.</small>
            </details>
            <label class="field"><span>Halaman CS</span>
              <div class="copy-row"><input readonly value="${esc(page)}" /><button type="button" class="btn" data-copy="page">${Icon("copy")}Salin</button>
              <a class="btn" href="/cs" target="_blank" rel="noopener">${Icon("external")}Lihat</a></div>
              <small class="muted">Saat ini hanya bisa dibuka dari komputer ini (localhost). Agar klien bisa membukanya, server perlu dipasang di domain/hosting publik. Tautan WhatsApp di atas sudah bisa langsung dibagikan.</small></label>
            <details class="help"><summary>Kode tombol untuk website</summary>
              <textarea readonly rows="4" spellcheck="false">${esc(button)}</textarea>
              <div class="actions"><button type="button" class="btn" data-copy="button">${Icon("copy")}Salin kode</button></div>
            </details>`
          : `<p class="muted">Isi <b>Nomor WhatsApp CS</b> di Pengaturan Bot lalu simpan, maka tautan untuk klien muncul di sini.</p>`
      }`;
    el.onclick = (e) => {
      const which = e.target.closest("[data-copy]")?.dataset.copy;
      if (which === "short") copy(short, "Tautan WhatsApp pendek");
      if (which === "link") copy(link, "Tautan WhatsApp");
      if (which === "page") copy(page, "Tautan halaman CS");
      if (which === "button") copy(button, "Kode tombol");
    };
  }

  // ---------- Pengaturan bot ----------
  const field = (name, label, value, opts = {}) => {
    const input = opts.rows
      ? `<textarea name="${name}" rows="${opts.rows}" ${opts.max ? `maxlength="${opts.max}"` : ""}>${esc(value)}</textarea>`
      : `<input name="${name}" value="${esc(value)}" ${opts.attrs ?? ""} />`;
    return `<label class="field"><span>${label}</span>${input}${opts.hint ? `<small class="muted">${opts.hint}</small>` : ""}</label>`;
  };

  function menuRow(m, i) {
    return `<div class="cs-item" data-i="${i}">
      <div class="cs-item-head">
        <input name="key" value="${esc(m.key)}" aria-label="Nomor menu" class="cs-key" maxlength="4" />
        <input name="title" value="${esc(m.title)}" aria-label="Judul menu" placeholder="Judul menu" maxlength="60" />
        <button type="button" class="btn icon-btn" data-del="${i}" title="Hapus menu" aria-label="Hapus menu ${esc(m.title)}">${Icon("trash")}</button>
      </div>
      <textarea name="answer" rows="3" aria-label="Jawaban bot" placeholder="Jawaban bot saat menu ini dipilih">${esc(m.answer)}</textarea>
      <label class="cs-check"><input type="checkbox" name="handoff" ${m.handoff ? "checked" : ""} /> Teruskan ke admin (bot diam di chat ini sampai admin selesai)</label>
    </div>`;
  }

  function renderForm() {
    const c = cs.cfg;
    $("#cs-form").innerHTML = `
      <div class="list-head"><h2 data-icon-done="1">${Icon("bot")}Pengaturan Bot</h2>
        <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? "checked" : ""} /> Bot aktif</label></div>
      <div class="cs-two">
        ${field("businessName", "Nama bisnis", c.businessName, { attrs: 'maxlength="60"' })}
        ${field("waNumber", "Nomor WhatsApp CS", c.waNumber, { attrs: 'inputmode="numeric" placeholder="62812xxxxxxx"', hint: "Diawali 62, tanpa + atau spasi." })}
      </div>
      ${field("openingMessage", "Pesan pembuka dari klien", c.openingMessage, { rows: 2, max: 300, hint: "Terisi otomatis di WhatsApp klien saat membuka tautan CS. Bot membalasnya dengan sapaan + menu." })}
      ${field("greeting", "Sapaan bot", c.greeting, { rows: 3, max: 1000, hint: "<code>{salam}</code> = Selamat pagi/siang/sore/malam, <code>{nama}</code> = nama profil WA klien, <code>{bisnis}</code> = nama bisnis. <code>*tebal*</code> <code>_miring_</code>." })}
      ${field("menuIntro", "Kalimat sebelum menu", c.menuIntro, { attrs: 'maxlength="300"' })}
      <div class="field"><span>Pilihan menu</span><div id="cs-menu">${c.menu.map(menuRow).join("")}</div>
        <button type="button" class="btn" id="cs-add">${Icon("plus")}Tambah menu</button></div>
      ${field("footer", "Catatan di bawah jawaban", c.footer, { attrs: 'maxlength="300"' })}
      ${field("fallback", "Balasan bila pilihan tidak dikenali", c.fallback, { rows: 2, max: 500, hint: "Diikuti daftar menu." })}
      ${field("handoffIdleMin", "Bot aktif lagi setelah chat admin sepi (menit)", c.handoffIdleMin, { attrs: 'type="number" min="5" max="1440"' })}
      <div class="actions"><span class="muted small" id="cs-dirty"></span><button class="btn primary">Simpan Pengaturan</button></div>`;
    $("#cs-sim-name").textContent = c.businessName;
  }

  /** Baca formulir menjadi objek pengaturan. */
  function readForm() {
    const f = $("#cs-form");
    const v = (n) => f.querySelector(`[name="${n}"]`).value;
    return {
      enabled: f.querySelector('[name="enabled"]').checked,
      businessName: v("businessName").trim(),
      waNumber: v("waNumber").replace(/\D/g, "").replace(/^0/, "62"),
      openingMessage: v("openingMessage").trim(),
      greeting: v("greeting").trim(),
      menuIntro: v("menuIntro").trim(),
      menu: [...f.querySelectorAll(".cs-item")].map((row) => ({
        key: row.querySelector('[name="key"]').value.trim(),
        title: row.querySelector('[name="title"]').value.trim(),
        answer: row.querySelector('[name="answer"]').value.trim(),
        handoff: row.querySelector('[name="handoff"]').checked,
      })),
      footer: v("footer").trim(),
      fallback: v("fallback").trim(),
      handoffIdleMin: Number(v("handoffIdleMin")) || 120,
    };
  }

  $("#cs-form").addEventListener("input", () => {
    cs.dirty = true;
    $("#cs-dirty").textContent = "Ada perubahan yang belum disimpan";
  });
  $("#cs-form").addEventListener("click", (e) => {
    if (e.target.closest("#cs-add")) {
      const cfg = readForm();
      const next = String(Math.max(0, ...cfg.menu.map((m) => Number(m.key) || 0)) + 1);
      cfg.menu.push({ key: next, title: "", answer: "", handoff: false });
      cs.cfg = cfg;
      renderForm();
      cs.dirty = true;
      $("#cs-dirty").textContent = "Ada perubahan yang belum disimpan";
      $(`#cs-menu .cs-item:last-child [name="title"]`).focus();
    }
    const del = e.target.closest("[data-del]");
    if (del) {
      const cfg = readForm();
      if (cfg.menu.length <= 1) return toast("Minimal harus ada satu menu", true);
      cfg.menu.splice(Number(del.dataset.del), 1);
      cs.cfg = cfg;
      renderForm();
      cs.dirty = true;
      $("#cs-dirty").textContent = "Ada perubahan yang belum disimpan";
    }
  });
  $("#cs-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter ?? $("#cs-form .btn.primary");
    btn.disabled = true;
    try {
      cs.cfg = await api("/cs/config", { method: "PUT", body: readForm() });
      cs.dirty = false;
      renderForm();
      renderShare();
      toast("Pengaturan bot disimpan");
    } catch (err) {
      const issue = err.data?.issues?.[0];
      toast(issue ? `${issue.path.join(" › ")}: ${issue.message}` : err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Simulator ----------
  function renderSim() {
    const chat = $("#cs-sim-chat");
    chat.innerHTML = cs.sim
      .map(
        (m) =>
          `<div class="wa-msg ${m.dir}"><div>${waFormat(m.text)}</div><time>${m.at}</time></div>${
            m.note ? `<div class="wa-note">${esc(m.note)}</div>` : ""
          }`,
      )
      .join("");
    chat.scrollTop = chat.scrollHeight;
  }

  async function simSend(text) {
    if (!text.trim()) return;
    cs.sim.push({ dir: "in", text, at: clock() });
    renderSim();
    try {
      const d = await api("/cs/simulate", {
        method: "POST",
        body: { text, config: readForm(), mode: cs.simMode, lastMessageAt: cs.simLast, name: "Rina" },
      });
      cs.simMode = d.mode;
      cs.simLast = new Date().toISOString();
      if (!d.replies.length) cs.sim[cs.sim.length - 1].note = "Bot diam: chat sedang ditangani admin. Ketik 0 untuk kembali ke menu.";
      d.replies.forEach((r) => cs.sim.push({ dir: "out", text: r, at: clock() }));
      if (d.handoff) cs.sim[cs.sim.length - 1].note = "Diteruskan ke admin: tercatat di Log Aktivitas, bot berhenti membalas chat ini.";
      renderSim();
    } catch (err) {
      const issue = err.data?.issues?.[0];
      toast(issue ? `Pengaturan belum valid: ${issue.path.join(" › ")} ${issue.message}` : err.message, true);
    }
  }

  function simReset() {
    cs.sim = [];
    cs.simMode = "bot";
    cs.simLast = null;
    renderSim();
    // klien datang dari tautan CS: pesan pembuka terkirim lebih dulu
    simSend(readForm().openingMessage);
  }

  $("#cs-sim-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#cs-sim-text");
    simSend(input.value);
    input.value = "";
    input.focus();
  });
  $("#cs-sim-reset").addEventListener("click", simReset);

  // ---------- Percakapan ----------
  async function loadChats() {
    try {
      const chats = await api("/cs/chats");
      const waiting = chats.filter((c) => c.mode === "admin").length;
      const badge = $("#nav-cs");
      badge.textContent = waiting;
      badge.classList.toggle("hidden", !waiting);
      badge.title = `${waiting} klien menunggu admin`;
      $("#cs-chats").innerHTML = chats.length
        ? chats
            .map(
              (c) => `<details class="cs-chat">
            <summary>
              <span class="wa-ava sm">${esc((c.name || "?").slice(0, 2).toUpperCase())}</span>
              <span class="cs-chat-main"><b>${esc(c.name || (c.number ? "+" + c.number : "Klien"))}</b>
                <small class="muted">${esc(c.messages.at(-1)?.text.replace(/\s+/g, " ").slice(0, 70) ?? "")}</small></span>
              <span class="cs-chat-side">${
                c.mode === "admin" ? '<span class="status s-publishing">Menunggu admin</span>' : '<span class="status s-done">Bot</span>'
              }<small class="muted">${esc(timeAgo(c.lastMessageAt))}</small></span>
            </summary>
            <div class="wa-chat mini">${c.messages
              .map((m) => `<div class="wa-msg ${m.direction}"><div>${waFormat(m.text)}</div><time>${clock(new Date(m.at))}</time></div>`)
              .join("")}</div>
            <div class="actions">${c.number ? `<a class="btn" href="https://wa.me/${esc(c.number)}" target="_blank" rel="noopener">${Icon("whatsapp")}Balas di WhatsApp</a>` : ""}${
              c.mode === "admin" ? `<button type="button" class="btn" data-bot="${esc(c.id)}">${Icon("bot")}Kembalikan ke bot</button>` : ""
            }</div>
          </details>`,
            )
            .join("")
        : `<div class="empty">Belum ada chat masuk. Setelah WhatsApp tersambung, chat klien muncul di sini.</div>`;
    } catch (err) {
      toast("Gagal memuat percakapan: " + err.message, true);
    }
  }
  $("#cs-chats").addEventListener("click", async (e) => {
    const id = e.target.closest("[data-bot]")?.dataset.bot;
    if (!id) return;
    await api(`/cs/chats/${id}/bot`, { method: "POST" }).catch((err) => toast(err.message, true));
    toast("Chat dikembalikan ke bot");
    loadChats();
  });
  $("#cs-chats-refresh").addEventListener("click", loadChats);

  window.loadCs = async () => {
    try {
      if (!cs.cfg || !cs.dirty) {
        cs.cfg = await api("/cs/config");
        renderForm();
        if (!cs.sim.length) simReset();
      }
      renderShare();
    } catch (err) {
      toast("Gagal memuat pengaturan CS: " + err.message, true);
    }
    loadStatus();
    loadChats();
    clearInterval(cs.chatsTimer);
    cs.chatsTimer = setInterval(() => currentView() === "cs" && loadChats(), 10_000);
  };
  window.stopCs = () => {
    clearTimeout(cs.timer);
    clearInterval(cs.chatsTimer);
  };
  if (currentView() === "cs") window.loadCs();
})();
