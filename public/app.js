// Dasbor Devanagari Studio — vanilla JS, tanpa build step.

const PLATFORMS = ["instagram", "facebook", "tiktok", "x", "threads"];
const PLATFORM_LABEL = {
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  x: "X",
  threads: "Threads",
};
const PLATFORM_SITE = {
  instagram: "instagram.com",
  facebook: "facebook.com",
  tiktok: "tiktok.com",
  x: "x.com",
  threads: "threads.com",
};
/**
 * Token (cookie) yang diisi per platform. `example` hanya contoh bentuk, bukan nilai sungguhan.
 * Token opsional membantu sesi lebih awet & ID akun terbaca, tapi boleh dikosongkan.
 */
const COOKIE_FIELDS = {
  instagram: [
    { name: "sessionid", required: true, example: "61874473270%3AAbCdEfGh123456%3A12%3AAYc…", note: "angka ID, lalu %3A dan huruf/angka" },
    { name: "ds_user_id", example: "61874473270", note: "angka ID akun" },
    { name: "csrftoken", example: "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY", note: "32 huruf/angka" },
  ],
  facebook: [
    { name: "c_user", required: true, example: "100002935028223", note: "angka ID akun" },
    { name: "xs", required: true, example: "12%3AAbCdEf123456%3A2%3A1765000000%3A-1%3A-1", note: "angka%3Ahuruf…%3A…" },
    { name: "datr", example: "AbCdEfGhIjKlMnOpQrStUvWx", note: "24 huruf/angka" },
    { name: "fr", example: "0AbCdEf…AAA.Bg…", note: "token panjang" },
  ],
  tiktok: [
    { name: "sessionid", required: true, example: "3f2a9c8b7d6e5f4a3b2c1d0e9f8a7b6c", note: "32 huruf/angka kecil" },
    { name: "sid_tt", example: "3f2a9c8b7d6e5f4a3b2c1d0e9f8a7b6c", note: "biasanya sama dengan sessionid" },
    { name: "uid_tt", example: "9a8b7c6d5e4f…(64 karakter)", note: "untuk membaca ID akun" },
    { name: "tt-target-idc", example: "alisg", note: "kode server, mis. alisg / useast2a" },
  ],
  x: [
    { name: "auth_token", required: true, example: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0", note: "40 huruf/angka" },
    { name: "ct0", example: "a1b2c3d4…(160 karakter)", note: "token CSRF, disarankan diisi" },
    { name: "twid", example: "u%3D1234567890123456789", note: "u%3D lalu angka ID akun" },
  ],
  threads: [
    { name: "sessionid", required: true, example: "61874473270%3AAbCdEfGh123456%3A12%3AAYc…", note: "ambil dari threads.com" },
    { name: "ds_user_id", example: "61874473270", note: "angka ID akun" },
    { name: "csrftoken", example: "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY", note: "32 huruf/angka" },
  ],
};
const SESSION_LABEL = {
  unknown: ["Belum divalidasi", "pending"],
  checking: ["Sedang divalidasi…", "processing"],
  active: ["Sesi aktif", "done"],
  expired: ["Sesi kedaluwarsa", "failed"],
  error: ["Validasi gagal", "failed"],
};
const STATUS_LABEL = {
  scheduled: "Terjadwal",
  processing: "Dalam proses",
  done: "Berhasil",
  partial: "Berhasil sebagian",
  failed: "Gagal",
  pending: "Menunggu",
  publishing: "Sedang diunggah",
  published: "Terpublikasi",
};
const ACTION_LABEL = {
  "auth.setup": "Inisialisasi sistem",
  "auth.login": "Masuk",
  "auth.logout": "Keluar",
  "auth.failed": "Gagal masuk",
  "auth.totp_enabled": "Aktivasi TOTP",
  "auth.password_changed": "Ubah kata sandi",
  "auth.password_recovered": "Atur ulang sandi (autentikator)",
  "insight.collected": "Insight diperbarui",
  "auth.owner_reset": "Pemulihan Owner (server)",
  "user.create": "Tambah pengguna",
  "user.activate": "Aktifkan pengguna",
  "user.deactivate": "Nonaktifkan pengguna",
  "user.reset": "Reset kredensial",
  "user.delete": "Hapus pengguna",
  "account.add": "Hubungkan akun",
  "account.update": "Perbarui akun",
  "account.check": "Validasi sesi",
  "account.delete": "Hapus akun",
  "account.expired": "Sesi kedaluwarsa",
  "account.error": "Validasi sesi gagal",
  "account.restored": "Sesi pulih",
  "post.create": "Buat publikasi",
  "caption.ai": "Caption AI",
  "post.cancel": "Batalkan publikasi",
  "publish.success": "Publikasi berhasil",
  "publish.tested": "Lolos uji",
  "publish.failed": "Publikasi gagal",
};
const ROLE_LABEL = { owner: "Owner", admin: "Admin", system: "Sistem" };

const state = { platforms: {}, accounts: [], posts: [], me: null, accTab: "all", alerts: null, activity: [] };
const $ = (sel) => document.querySelector(sel);

/** Escape teks sebelum dimasukkan ke innerHTML. */
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const badge = (p) => `<span class="pf pf-${esc(p)}">${esc(PLATFORM_LABEL[p] ?? p)}</span>`;
const statusChip = (s, label) => `<span class="status s-${esc(s)}">${esc(label ?? STATUS_LABEL[s] ?? s)}</span>`;
const fmtDate = (d) => new Date(d).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
const fmtTime = (d) => new Date(d).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
const initials = (name) =>
  String(name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
function timeAgo(d) {
  const s = Math.max(0, (Date.now() - new Date(d)) / 1000);
  if (s < 60) return "baru saja";
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch("/api" + path, {
      headers: { "Content-Type": "application/json" },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error("Server tidak dapat dihubungi. Pastikan server dasbor sedang berjalan, lalu coba lagi.");
  }
  if (res.status === 401) {
    location.replace("/login.html");
    throw new Error("Sesi masuk berakhir. Silakan masuk kembali.");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ?? `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (isError ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 4500);
}

// ================= Navigasi =================

document.querySelectorAll(".nav-item").forEach((btn) => btn.addEventListener("click", () => showView(btn.dataset.view)));

// Sidebar bisa diciutkan menjadi ikon saja; pilihan diingat di browser ini.
const sbToggle = $("#sb-toggle");
function setSidebar(collapsed) {
  document.body.classList.toggle("sb-collapsed", collapsed);
  sbToggle.setAttribute("aria-expanded", String(!collapsed));
  sbToggle.title = collapsed ? "Tampilkan menu" : "Sembunyikan menu";
  sbToggle.querySelector(".nav-text").textContent = collapsed ? "Tampilkan" : "Sembunyikan";
  try {
    localStorage.setItem("sb-collapsed", collapsed ? "1" : "0");
  } catch {}
}
let sbSaved = null;
try {
  sbSaved = localStorage.getItem("sb-collapsed");
} catch {}
setSidebar(sbSaved === "1");
sbToggle.addEventListener("click", () => setSidebar(!document.body.classList.contains("sb-collapsed")));

function currentView() {
  return document.querySelector(".view.active")?.id.replace("view-", "");
}

function showView(name) {
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  const prev = document.querySelector(".view.active");
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  if (prev?.id !== "view-" + name) window.Motion?.enterView($("#view-" + name));
  window.Office?.setVisible(name === "overview");
  if (name === "overview") loadOverview();
  if (name === "posts") loadPosts();
  if (name === "activity") loadActivity();
  if (name === "users") loadUsers();
  if (name === "insights") window.loadInsights?.();
  if (name === "cs") window.loadCs?.();
  else window.stopCs?.();
  if (name === "accounts" || name === "compose") loadAccounts().catch(() => {});
  history.replaceState(null, "", "#" + name);
}

// ================= Pengguna aktif & keluar =================

function renderMe() {
  const me = state.me;
  $("#user-name").textContent = me.displayName;
  $("#user-role").textContent = `${ROLE_LABEL[me.role] ?? me.role} · @${me.username}`;
  $("#user-avatar").textContent = initials(me.displayName);
  document.querySelectorAll(".owner-only").forEach((el) => el.classList.toggle("hidden", me.role !== "owner"));
}

$("#logout").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  location.replace("/login.html");
});

// ================= Peringatan sesi kedaluwarsa =================

async function loadAlerts() {
  try {
    state.alerts = await api("/alerts");
  } catch {
    return;
  }
  const { accounts, atRiskPosts } = state.alerts;
  const banner = $("#alert-banner");
  const navBadge = $("#nav-alert");
  navBadge.textContent = accounts.length;
  navBadge.classList.toggle("hidden", !accounts.length);
  if (!accounts.length) {
    banner.classList.add("hidden");
    document.title = "Devanagari Studio";
    return;
  }
  document.title = `(${accounts.length}) Peringatan sesi · Devanagari Studio`;
  const names = accounts.map((a) => `${PLATFORM_LABEL[a.platform]} — ${a.name}`).join(", ");
  const risk = atRiskPosts.length
    ? ` ${atRiskPosts.length} publikasi terjadwal dalam 24 jam ke depan berpotensi gagal.`
    : "";
  banner.innerHTML = `<b>Peringatan sesi:</b> ${accounts.length} akun memerlukan pembaruan cookie (${esc(names)}).${esc(risk)}
    <button class="btn small-btn" data-goto="accounts">Tinjau akun</button>`;
  banner.classList.remove("hidden");
}
$("#alert-banner").addEventListener("click", (e) => {
  if (e.target.dataset.goto) {
    state.accTab = "problem";
    showView(e.target.dataset.goto);
  }
});

// ================= Ruang Kendali =================

async function loadOverview() {
  try {
    const ov = await api("/overview");
    window.Office?.update(ov);
    renderOverview(ov);
  } catch (err) {
    if (!/Sesi masuk/.test(err.message)) toast("Gagal memuat ringkasan: " + err.message, true);
  }
}

function renderOverview(ov) {
  const active = ov.accounts.filter((a) => a.sessionStatus === "active").length;
  const bad = ov.accounts.filter((a) => ["expired", "error"].includes(a.sessionStatus)).length;
  const kpi = (icon, label, value, note, cls = "") =>
    `<div class="kpi ${cls}"><i class="kpi-ic">${Icon(icon)}</i><span class="kpi-label">${label}</span><b>${value}</b><span class="kpi-note">${note}</span></div>`;
  $("#kpis").innerHTML = [
    kpi("upload", "Sedang diunggah", ov.working.length, "proses berjalan"),
    kpi("layers", "Dalam antrean", ov.queue.length, "publikasi menunggu"),
    kpi("checkCircle", "Terpublikasi hari ini", ov.today.published, ov.dryRun ? "mode uji aktif" : "seluruh kanal", "ok"),
    kpi("alert", "Gagal hari ini", ov.today.failed, "perlu ditinjau", ov.today.failed ? "bad" : ""),
    kpi("userCheck", "Akun aktif", `${active}/${ov.accounts.length}`, bad ? `${bad} sesi bermasalah` : "seluruh sesi sehat", bad ? "bad" : "ok"),
  ].join("");

  $("#ov-working").innerHTML = ov.working.length
    ? ov.working
        .map(
          (w) => `<div class="feed-item">${badge(w.platform)}<div><b>${esc(w.title || "Tanpa judul")}</b>
            <div class="muted small">${esc(w.account)} · mulai ${esc(timeAgo(w.since))}</div></div></div>`,
        )
        .join("")
    : `<p class="muted small">Tidak ada proses unggah yang sedang berjalan.</p>`;

  $("#ov-queue").innerHTML = ov.queue.length
    ? ov.queue
        .slice(0, 6)
        .map(
          (q) => `<div class="feed-item"><div class="q-time">${esc(fmtTime(q.scheduledAt))}</div><div>
            <b>${esc(q.title || "Tanpa judul")}</b>
            <div class="row tight">${q.platforms.map(badge).join("")} ${statusChip(q.status)}</div></div></div>`,
        )
        .join("") + (ov.queue.length > 6 ? `<p class="muted small">+${ov.queue.length - 6} publikasi lainnya</p>` : "")
    : `<p class="muted small">Antrean kosong.</p>`;

  $("#ov-recent").innerHTML = ov.recent.length
    ? ov.recent.map(activityFeedItem).join("")
    : `<p class="muted small">Belum ada aktivitas tercatat.</p>`;

  const nextCheck = ov.monitor.nextRunAt ? `berikutnya ${fmtTime(ov.monitor.nextRunAt)}` : "menunggu jadwal";
  $("#office-legend").innerHTML = `
    <span><i class="dot work"></i> Staf platform: Nadia (IG), Bima (FB), Sari (TikTok), Yoga (X), Laras (Threads)</span>
    <span><i class="dot queue"></i> Fajar, kurir antrean</span>
    <span><i class="dot guard"></i> Hendra, petugas validasi sesi (tiap ${ov.monitor.intervalMin} menit, ${esc(nextCheck)})</span>
    <span><i class="dot alarm"></i> Alarm sesi kedaluwarsa</span>
    <span class="muted">Arahkan kursor (atau ketuk) ke karakter untuk melihat tugasnya.</span>`;
}

function activityFeedItem(a) {
  return `<div class="feed-item lvl-${esc(a.level)}"><i class="lvl-dot"></i><div>
    <b>${esc(ACTION_LABEL[a.action] ?? a.action)}</b> <span class="muted small">· ${esc(a.user)} · ${esc(timeAgo(a.createdAt))}</span>
    ${a.detail ? `<div class="small feed-detail">${esc(a.detail)}</div>` : ""}</div></div>`;
}

// ================= Publikasi Baru =================

// state.media = [{ id, type, url, name, status: "uploading"|"done"|"error", progress, preview, error, xhr }]
state.media = [];
let maxUploadMb = 500;

/** Media yang siap dipakai (upload selesai), urut sesuai tampilan. */
function getMedia() {
  return state.media.filter((m) => m.status === "done").map((m) => ({ type: m.type, url: m.url }));
}

function uploadFile(file) {
  const type = file.type.startsWith("video/") ? "video" : file.type.startsWith("image/") ? "image" : null;
  if (!type) return toast(`${file.name}: hanya berkas foto atau video yang dapat diunggah`, true);
  if (file.size > maxUploadMb * 1024 * 1024) return toast(`${file.name}: melebihi batas ${maxUploadMb} MB`, true);

  const item = { id: crypto.randomUUID(), type, name: file.name, status: "uploading", progress: 0, preview: URL.createObjectURL(file) };
  state.media.push(item);
  renderMedia();

  const xhr = new XMLHttpRequest();
  item.xhr = xhr;
  xhr.open("POST", "/api/uploads");
  xhr.setRequestHeader("Content-Type", file.type);
  xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    item.progress = e.loaded / e.total;
    const bar = document.querySelector(`[data-tile="${item.id}"] .bar i`);
    const pct = document.querySelector(`[data-tile="${item.id}"] .pct`);
    if (bar) bar.style.width = `${Math.round(item.progress * 100)}%`;
    if (pct) pct.textContent = `${Math.round(item.progress * 100)}%`;
  };
  xhr.onload = () => {
    if (xhr.status === 401) return location.replace("/login.html");
    let data = {};
    try {
      data = JSON.parse(xhr.responseText || "{}");
    } catch {}
    if (xhr.status === 201) {
      item.status = "done";
      item.url = data.url;
    } else {
      item.status = "error";
      item.error = data.error ?? `Gagal (HTTP ${xhr.status})`;
    }
    delete item.xhr;
    renderMedia();
  };
  xhr.onerror = () => {
    item.status = "error";
    item.error = "Koneksi terputus";
    renderMedia();
  };
  xhr.send(file);
}

function addMediaUrl() {
  const url = $("#url-input").value.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return toast("Masukkan URL yang diawali http:// atau https://", true);
  state.media.push({ id: crypto.randomUUID(), type: $("#url-type").value, url, name: url, status: "done", preview: url });
  $("#url-input").value = "";
  renderMedia();
}

function removeMedia(id) {
  const i = state.media.findIndex((m) => m.id === id);
  if (i < 0) return;
  const [item] = state.media.splice(i, 1);
  item.xhr?.abort();
  if (item.preview?.startsWith("blob:")) URL.revokeObjectURL(item.preview);
  // Berkas di server yang batal dipakai ikut dihapus
  if (item.status === "done" && item.url?.startsWith("/uploads/"))
    api(`/uploads/${encodeURIComponent(item.url.slice(9))}`, { method: "DELETE" }).catch(() => {});
  renderMedia();
}

function moveMedia(id, dir) {
  const i = state.media.findIndex((m) => m.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= state.media.length) return;
  [state.media[i], state.media[j]] = [state.media[j], state.media[i]];
  renderMedia();
}

function renderMedia() {
  $("#media-grid").innerHTML = state.media
    .map((m, i) => {
      const thumb =
        m.type === "video"
          ? `<video src="${esc(m.preview)}" muted preload="metadata"></video>`
          : `<img src="${esc(m.preview)}" alt="${esc(m.name)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'url-fallback',textContent:'Pratinjau tidak tersedia'}))" />`;
      const overlay =
        m.status === "uploading"
          ? `<div class="tile-overlay"><span>Mengunggah <b class="pct">${Math.round(m.progress * 100)}%</b></span><div class="bar"><i style="width:${Math.round(m.progress * 100)}%"></i></div></div>`
          : m.status === "error"
            ? `<div class="tile-overlay"><b>Gagal</b><span>${esc(m.error)}</span></div>`
            : "";
      return `<div class="tile ${m.status === "error" ? "error" : ""}" data-tile="${esc(m.id)}" title="${esc(m.name)}">
        ${thumb}
        <span class="tile-num">${i + 1}</span>
        <span class="tile-kind">${m.type === "video" ? "Video" : "Foto"}</span>
        ${overlay}
        <div class="tile-actions">
          ${i > 0 ? `<button type="button" data-move="-1" title="Geser ke kiri" aria-label="Geser ke kiri">‹</button>` : ""}
          ${i < state.media.length - 1 ? `<button type="button" data-move="1" title="Geser ke kanan" aria-label="Geser ke kanan">›</button>` : ""}
          <button type="button" class="del" data-remove title="Hapus" aria-label="Hapus">✕</button>
        </div>
      </div>`;
    })
    .join("");
  renderChecks();
}

$("#media-grid").addEventListener("click", (e) => {
  const tile = e.target.closest("[data-tile]");
  if (!tile) return;
  if (e.target.closest("[data-remove]")) removeMedia(tile.dataset.tile);
  const mv = e.target.closest("[data-move]");
  if (mv) moveMedia(tile.dataset.tile, Number(mv.dataset.move));
});

const dropzone = $("#dropzone");
dropzone.addEventListener("click", () => $("#file-input").click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    $("#file-input").click();
  }
});
$("#file-input").addEventListener("change", (e) => {
  [...e.target.files].forEach(uploadFile);
  e.target.value = "";
});
["dragenter", "dragover"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.add("drag");
  }),
);
["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, () => dropzone.classList.remove("drag")));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  [...(e.dataTransfer?.files ?? [])].forEach(uploadFile);
});
// Cegah browser membuka berkas kalau dilepas di luar area
["dragover", "drop"].forEach((ev) => window.addEventListener(ev, (e) => e.preventDefault()));

$("#add-url").addEventListener("click", addMediaUrl);
$("#url-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addMediaUrl();
  }
});

function selectedAccounts() {
  const ids = [...document.querySelectorAll("#target-list input:checked")].map((i) => i.value);
  return state.accounts.filter((a) => ids.includes(a.id));
}

function renderTargets() {
  const el = $("#target-list");
  if (!state.accounts.length) {
    el.innerHTML = `<p class="muted">Belum ada akun terhubung. <a href="#" id="go-accounts">Hubungkan akun terlebih dahulu</a>.</p>`;
    $("#go-accounts").addEventListener("click", (e) => {
      e.preventDefault();
      showView("accounts");
    });
    return;
  }
  const checked = new Set(selectedAccounts().map((a) => a.id));
  el.innerHTML = PLATFORMS.filter((p) => state.accounts.some((a) => a.platform === p))
    .map(
      (p) => `<div class="target-group">${state.accounts
        .filter((a) => a.platform === p)
        .map((a) => {
          const bad = a.authType === "cookie" && ["expired", "error"].includes(a.sessionStatus);
          return `<label class="target ${bad ? "bad" : ""}" title="${bad ? "Sesi akun bermasalah" : ""}"><input type="checkbox" value="${esc(a.id)}" ${checked.has(a.id) ? "checked" : ""} />${badge(a.platform)} ${esc(a.name)}${bad ? " ⚠" : ""}</label>`;
        })
        .join("")}</div>`,
    )
    .join("");
  el.querySelectorAll("input").forEach((i) => i.addEventListener("change", renderChecks));
}

/** Validasi di sisi browser, meniru aturan adapter di server (server tetap memvalidasi ulang). */
function validateFor(platform, caption, media) {
  const cap = state.platforms[platform];
  if (!cap) return [];
  const errs = [];
  const len = [...caption].length;
  const videos = media.filter((m) => m.type === "video").length;
  if (len > cap.maxCaptionLength) errs.push(`Keterangan melebihi batas ${len - cap.maxCaptionLength} karakter`);
  if (media.length > cap.maxMedia) errs.push(`Maksimal ${cap.maxMedia} materi`);
  if (!media.length && !cap.supportsTextOnly) errs.push(cap.supportsImage ? "Wajib melampirkan minimal 1 materi" : "Wajib melampirkan 1 video");
  if (!cap.supportsImage && media.some((m) => m.type === "image")) errs.push("Platform ini hanya menerima video");
  if (videos && media.length > 1 && ["facebook", "x"].includes(platform))
    errs.push("Video harus diunggah tersendiri, tidak dapat digabung dengan materi lain");
  if (!caption.trim() && !media.length) errs.push("Keterangan atau materi wajib diisi");
  return errs;
}

function renderChecks() {
  const caption = $("#caption").value;
  const media = getMedia();
  const accs = selectedAccounts();
  $("#caption-count").textContent = `${[...caption].length} karakter`;
  const bad = accs.filter((a) => a.authType === "cookie" && ["expired", "error"].includes(a.sessionStatus));
  const warn = $("#session-warning");
  warn.classList.toggle("hidden", !bad.length);
  warn.textContent = bad.length
    ? `Sesi ${bad.map((a) => `${PLATFORM_LABEL[a.platform]} (${a.name})`).join(", ")} bermasalah. Perbarui cookie melalui menu Manajemen Akun; tanpa pembaruan, publikasi ke akun tersebut akan gagal.`
    : "";

  const platforms = [...new Set(accs.map((a) => a.platform))];
  let allOk = platforms.length > 0 && $("#title").value.trim().length > 0;
  $("#checks").innerHTML = platforms.length
    ? platforms
        .map((p) => {
          const cap = state.platforms[p];
          const errs = validateFor(p, caption, media);
          if (errs.length) allOk = false;
          const len = [...caption].length;
          return `<div class="check">
            <div class="check-head">
              ${badge(p)}
              <span class="counter ${len > cap.maxCaptionLength ? "over" : ""}">${len} / ${cap.maxCaptionLength}</span>
              ${errs.length ? statusChip("failed", "Perlu perbaikan") : statusChip("done", "Memenuhi syarat")}
            </div>
            ${errs.length ? `<ul>${errs.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
          </div>`;
        })
        .join("")
    : `<p class="muted">Pilih kanal distribusi untuk menampilkan hasil validasi.</p>`;

  if (!$("#title").value.trim() && platforms.length)
    $("#checks").insertAdjacentHTML("afterbegin", `<p class="warn-box" style="margin:0 0 10px">Judul konten wajib diisi.</p>`);

  const uploading = state.media.filter((m) => m.status === "uploading").length;
  const failed = state.media.filter((m) => m.status === "error").length;
  if (uploading || failed) {
    allOk = false;
    $("#checks").insertAdjacentHTML(
      "afterbegin",
      `<p class="warn-box" style="margin:0 0 10px">${
        uploading ? `Menunggu ${uploading} berkas selesai diunggah…` : `${failed} berkas gagal diunggah. Hapus atau unggah ulang.`
      }</p>`,
    );
  }
  $("#submit-post").disabled = !allOk;
}

document.querySelectorAll('input[name="when"]').forEach((r) =>
  r.addEventListener("change", () => {
    const later = document.querySelector('input[name="when"]:checked').value === "later";
    $("#scheduled-at").disabled = !later;
    if (later && !$("#scheduled-at").value) {
      const d = new Date(Date.now() + 60 * 60 * 1000);
      d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      $("#scheduled-at").value = d.toISOString().slice(0, 16);
    }
    $("#submit-post").textContent = later ? "Jadwalkan Publikasi" : "Terbitkan Sekarang";
  }),
);

$("#caption").addEventListener("input", renderChecks);

// ---- Caption: Manual atau dibuat AI ----
let aiStatus = null;
async function loadAiStatus() {
  try {
    aiStatus = await api("/captions/ai-status");
  } catch {
    aiStatus = { available: false };
  }
  $("#ai-unavailable").classList.toggle("hidden", aiStatus.available);
  $("#ai-generate").disabled = !aiStatus.available;
}

function setCaptionMode(mode) {
  const ai = mode === "ai";
  $("#ai-panel").classList.toggle("hidden", !ai);
  $("#caption").placeholder = ai
    ? "Caption hasil AI muncul di sini dan tetap bisa Anda sunting sebelum diterbitkan…"
    : "Tuliskan keterangan konten…";
  if (ai && !aiStatus) loadAiStatus();
}
document.querySelectorAll('input[name="caption-mode"]').forEach((r) =>
  r.addEventListener("change", () => r.checked && setCaptionMode(r.value)),
);

$("#ai-generate").addEventListener("click", async () => {
  const btn = $("#ai-generate");
  const title = $("#title").value.trim();
  if (!title) {
    $("#title").focus();
    return toast("Isi Judul Konten terlebih dahulu agar AI tahu topiknya", true);
  }
  if (state.media.some((m) => m.status === "uploading")) return toast("Tunggu hingga unggahan materi selesai", true);
  const current = $("#caption").value.trim();
  if (current && !confirm("Caption yang sudah ada akan diganti dengan hasil AI. Lanjutkan?")) return;

  const platforms = [...new Set(selectedAccounts().map((a) => a.platform))];
  const status = $("#ai-status");
  btn.disabled = true;
  btn.classList.add("loading");
  btn.lastChild.textContent = "Sedang menulis…";
  status.textContent = "AI sedang menyusun caption, biasanya selesai dalam beberapa detik.";
  try {
    const out = await api("/captions/generate", {
      method: "POST",
      body: {
        title,
        brief: $("#ai-brief").value,
        tone: $("#ai-tone").value,
        language: $("#ai-lang").value,
        hashtags: $("#ai-hashtags").checked,
        emoji: $("#ai-emoji").checked,
        platforms,
        media: getMedia().filter((m) => m.type === "image").map((m) => m.url),
      },
    });
    const cap = $("#caption");
    cap.value = out.caption;
    cap.classList.remove("ai-filled");
    void cap.offsetWidth;
    cap.classList.add("ai-filled");
    renderChecks();
    status.textContent =
      `Selesai: ${[...out.caption].length}/${out.maxChars} karakter` +
      (out.imagesUsed ? `, membaca ${out.imagesUsed} foto` : "") +
      (platforms.length ? "" : " (belum ada platform tujuan, dipakai batas umum)") +
      ". Periksa dan sunting bila perlu, atau klik lagi untuk versi lain.";
    btn.lastChild.textContent = "Buat Ulang";
  } catch (err) {
    status.textContent = "Gagal membuat caption.";
    toast(err.message, true);
    btn.lastChild.textContent = "Buat Caption";
  } finally {
    btn.disabled = !(aiStatus?.available ?? true);
    btn.classList.remove("loading");
  }
});
$("#title").addEventListener("input", renderChecks);

$("#compose-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const later = document.querySelector('input[name="when"]:checked').value === "later";
  const scheduledAt = later ? new Date($("#scheduled-at").value) : undefined;
  if (later && (isNaN(scheduledAt) || scheduledAt < new Date())) return toast("Waktu penjadwalan harus di masa mendatang", true);

  const body = {
    title: $("#title").value.trim(),
    caption: $("#caption").value,
    media: getMedia(),
    scheduledAt: scheduledAt?.toISOString(),
    targets: selectedAccounts().map((a) => ({ accountId: a.id, options: {} })),
  };

  const btn = $("#submit-post");
  btn.disabled = true;
  try {
    await api("/posts", { method: "POST", body });
    toast(later ? "Publikasi berhasil dijadwalkan" : "Publikasi masuk antrean pemrosesan");
    resetCompose();
    showView("posts");
  } catch (err) {
    const problems = err.data?.problems;
    toast(problems ? Object.entries(problems).map(([k, v]) => `${k}: ${v.join(", ")}`).join(" · ") : err.message, true);
  } finally {
    renderChecks();
  }
});

function resetCompose() {
  $("#title").value = "";
  $("#caption").value = "";
  $("#ai-brief").value = "";
  $("#ai-status").textContent = "AI memakai judul, arahan, foto yang diunggah, dan batas karakter platform tujuan.";
  if ($("#ai-generate").lastChild) $("#ai-generate").lastChild.textContent = "Buat Caption";
  // Berkas sudah dipakai publikasi: cukup kosongkan formulir, jangan hapus dari server
  state.media.forEach((m) => m.preview?.startsWith("blob:") && URL.revokeObjectURL(m.preview));
  state.media = [];
  renderMedia();
  document.querySelectorAll("#target-list input").forEach((i) => (i.checked = false));
  renderChecks();
}

// ================= Antrean & Riwayat =================

async function loadPosts() {
  try {
    state.posts = await api("/posts");
    renderPosts();
  } catch (err) {
    toast("Gagal memuat publikasi: " + err.message, true);
  }
}

/** Bingkai materi 9:16. Bisa digeser ke samping bila materinya lebih dari satu. */
function mediaFrame(p, media) {
  if (!media.length)
    return `<div class="post-media text-only">${
      p.caption ? `<p>${esc(p.caption)}</p>` : `<div class="ph">Publikasi teks tanpa materi</div>`
    }</div>`;
  return `<div class="post-media">${media
    .map((m) =>
      m.type === "video"
        ? `<video src="${esc(m.url)}" controls preload="metadata" playsinline></video>`
        : `<a href="${esc(m.url)}" target="_blank" rel="noopener"><img src="${esc(m.url)}" alt="" loading="lazy" /></a>`,
    )
    .join("")}</div>`;
}

function targetLink(t) {
  if (t.status !== "published" || t.externalId?.startsWith("dry-run-")) return "";
  if (t.url) return `<a class="link-btn" href="${esc(t.url)}" target="_blank" rel="noopener" title="Lihat publikasi">Lihat ↗</a>`;
  if (t.account.profileUrl)
    return `<a class="link-btn" href="${esc(t.account.profileUrl)}" target="_blank" rel="noopener" title="Tautan langsung tidak tersedia dari platform ini; membuka profil akun">Profil ↗</a>`;
  return "";
}

/** Angka ringkas insight di bawah kanal (tayangan · suka · komentar), bila sudah terbaca. */
function metricsMini(t) {
  const fmt = (n) => (n >= 10000 ? new Intl.NumberFormat("id-ID", { notation: "compact" }).format(n) : n.toLocaleString("id-ID"));
  const parts = [
    ["eye", t.views, "tayangan"],
    ["heart", t.likes, "suka"],
    ["message", t.comments, "komentar"],
    ["repeat", t.shares, "dibagikan"],
  ].filter(([, v]) => v !== null && v !== undefined);
  if (!parts.length) return "";
  return `<span class="pt-metrics" title="Insight diperbarui ${esc(timeAgo(t.metricsAt))}">${parts
    .map(([icon, v, label]) => `<span aria-label="${fmt(v)} ${label}">${Icon(icon)}${fmt(v)}</span>`)
    .join("")}</span>`;
}

// ---------- Lama posting ----------

/** 48 dtk · 2 mnt 05 dtk */
function fmtDur(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec} dtk`;
  return `${Math.floor(sec / 60)} mnt ${String(sec % 60).padStart(2, "0")} dtk`;
}
/** Stopwatch berjalan: 0:48 · 2:05 */
const fmtClock = (ms) => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};
const stopwatch = (since) => `<span class="stopw" data-since="${esc(since)}">${Icon("clock")}<b>0:00</b></span>`;

/** Durasi akun: stopwatch + langkah saat mengunggah, atau ringkasan yang bisa dibuka setelah selesai. */
function targetTime(t) {
  if (t.status === "publishing" && t.startedAt)
    return `<span class="pt-time live">${stopwatch(t.startedAt)}<span class="pt-step">${esc(t.step ?? "Memproses")}…</span></span>`;
  if (!t.startedAt || !t.finishedAt) return "";
  const steps = JSON.parse(t.stepsJson || "[]");
  const total = new Date(t.finishedAt) - new Date(t.startedAt);
  if (!steps.length) return `<span class="pt-time">${Icon("clock")}${fmtDur(total)}</span>`;
  const max = Math.max(...steps.map((s) => s.ms), 1);
  return `<details class="pt-time"><summary title="Lihat rincian waktu tiap langkah">${Icon("clock")}${fmtDur(total)}</summary><ol>${steps
    .map(
      (s) => `<li><span>${esc(s.name)}</span><i style="--w:${Math.max(2, Math.round((s.ms / max) * 100))}%"></i><b>${(s.ms / 1000).toFixed(1)} dtk</b></li>`,
    )
    .join("")}</ol></details>`;
}

/** Lama posting satu publikasi: dari akun pertama mulai sampai akun terakhir selesai. */
function postTime(p) {
  const started = p.targets.filter((t) => t.startedAt).map((t) => +new Date(t.startedAt));
  if (!started.length) return "";
  const from = new Date(Math.min(...started)).toISOString();
  if (p.targets.some((t) => t.status === "publishing"))
    return ` · <span class="post-time live">Sedang memposting ${stopwatch(from)}</span>`;
  const ended = p.targets.filter((t) => t.finishedAt).map((t) => +new Date(t.finishedAt));
  if (!ended.length) return "";
  return ` · <span class="post-time">Lama posting <b>${fmtDur(Math.max(...ended) - Math.min(...started))}</b></span>`;
}

function tickStopwatches() {
  document.querySelectorAll(".stopw[data-since]").forEach((el) => {
    el.querySelector("b").textContent = fmtClock(Date.now() - new Date(el.dataset.since));
  });
}
setInterval(tickStopwatches, 1000);

function renderPosts() {
  const counts = { scheduled: 0, done: 0, partial: 0, failed: 0 };
  state.posts.forEach((p) => {
    if (p.status === "scheduled" || p.status === "processing") counts.scheduled++;
    else if (p.status in counts) counts[p.status]++;
  });
  $("#stats").innerHTML = [
    ["Dalam antrean", counts.scheduled],
    ["Berhasil", counts.done],
    ["Berhasil sebagian", counts.partial],
    ["Gagal", counts.failed],
  ]
    .map(([l, n]) => `<div class="stat"><span class="muted">${l}</span><b>${n}</b></div>`)
    .join("");

  const filter = $("#status-filter").value;
  const q = $("#post-search").value.trim().toLowerCase();
  const posts = state.posts.filter(
    (p) => (!filter || p.status === filter) && (!q || `${p.title} ${p.caption}`.toLowerCase().includes(q)),
  );
  const list = $("#post-list");
  if (!posts.length) {
    list.innerHTML = `<div class="empty">Belum ada publikasi${filter || q ? " yang sesuai dengan filter" : ""}.</div>`;
    return;
  }
  list.querySelector(":scope > .empty")?.remove();

  // Kartu dibuat sekali per publikasi. Pembaruan berkala hanya mengganti bagian status,
  // sehingga video/gambar yang sudah tampil tidak dimuat ulang dan tidak berhenti diputar.
  const keep = new Set(posts.map((p) => p.id));
  for (const el of [...list.children]) if (!keep.has(el.dataset.id)) el.remove();

  posts.forEach((p, i) => {
    let el = postCards.get(p.id);
    if (!el) {
      el = createPostCard(p);
      postCards.set(p.id, el);
    }
    // Pindahkan hanya bila posisinya berubah (memindahkan elemen akan menghentikan video).
    if (list.children[i] !== el) list.insertBefore(el, list.children[i] ?? null);
    updatePostCard(el, p);
  });
}

const postCards = new Map();

function createPostCard(p) {
  const media = JSON.parse(p.mediaJson || "[]");
  const el = document.createElement("article");
  el.className = "post";
  el.dataset.id = p.id;
  el.innerHTML = `
    <div class="post-frame">
      <div class="post-overlay"><span data-slot="status"></span>${
        media.length > 1 ? `<span class="media-count" data-count="${media.length}">1/${media.length}</span>` : ""
      }</div>
      ${mediaFrame(p, media)}
    </div>
    <div class="post-info">
      <h3 class="post-title" title="${esc(p.title)}">${esc(p.title) || '<span class="muted">(tanpa judul)</span>'}</h3>
      <div class="post-meta" data-slot="meta"></div>
      ${p.caption && media.length ? `<p class="post-caption" title="${esc(p.caption)}">${esc(p.caption)}</p>` : ""}
      <div class="post-targets" data-slot="targets"></div>
      <div class="post-actions" data-slot="actions"></div>
    </div>`;
  return el;
}

function updatePostCard(el, p) {
  const media = JSON.parse(p.mediaJson || "[]");
  const targets = p.targets
    .map(
      (t) => `<div class="pt">
        ${badge(t.account.platform)} <span class="pt-name" title="${esc(t.account.name)}">${esc(t.account.name)}</span> ${
          t.status === "published" && t.externalId?.startsWith("dry-run-")
            ? statusChip("scheduled", "Lolos uji")
            : statusChip(t.status)
        }
        ${targetLink(t)}
        ${targetTime(t)}
        ${t.metricsAt ? metricsMini(t) : ""}
        ${t.attempts > 1 ? `<span class="muted small" title="percobaan ke-${t.attempts}">×${t.attempts}</span>` : ""}
        ${t.screenshot ? `<a class="link-btn" href="/screenshots/${encodeURIComponent(t.screenshot)}" target="_blank" rel="noopener" title="Tangkapan layar">Layar</a>` : ""}
        ${t.error ? `<span class="err" title="${esc(t.error)}">${esc(t.error)}</span>` : ""}
      </div>`,
    )
    .join("");
  setSlot(el, "status", statusChip(p.status));
  setSlot(
    el,
    "meta",
    `${p.status === "scheduled" ? "Dijadwalkan" : "Waktu terbit"}: ${esc(fmtDate(p.scheduledAt))} · ${media.length} materi${
      p.createdBy ? ` · oleh ${esc(p.createdBy.displayName)}` : ""
    }${postTime(p)}`,
  );
  setSlot(el, "targets", targets);
  tickStopwatches();
  setSlot(el, "actions", p.status === "scheduled" ? `<button class="btn danger" data-cancel="${esc(p.id)}">Batalkan</button>` : "");
}

/** Ganti isi satu bagian kartu hanya bila memang berubah. */
function setSlot(el, name, html) {
  const slot = el.querySelector(`[data-slot="${name}"]`);
  if (slot && slot.dataset.html !== html) {
    slot.innerHTML = html;
    slot.dataset.html = html;
  }
}

// Penanda "2/3" saat materi digeser ke samping
$("#post-list").addEventListener(
  "scroll",
  (e) => {
    const box = e.target;
    if (!box.classList?.contains("post-media")) return;
    const count = box.parentElement.querySelector(".media-count");
    if (count) count.textContent = `${Math.round(box.scrollLeft / box.clientWidth) + 1}/${count.dataset.count}`;
  },
  true,
);

$("#status-filter").addEventListener("change", renderPosts);
$("#post-search").addEventListener("input", renderPosts);
$("#post-list").addEventListener("click", async (e) => {
  const id = e.target.dataset?.cancel;
  if (!id || !confirm("Batalkan publikasi ini?")) return;
  try {
    await api(`/posts/${id}`, { method: "DELETE" });
    toast("Publikasi dibatalkan");
    loadPosts();
  } catch (err) {
    toast(err.message, true);
  }
});

// ================= Manajemen Akun =================

async function loadAccounts() {
  state.accounts = await api("/accounts");
  renderAccounts();
  renderTargets();
  renderChecks();
}

const isProblem = (a) => ["expired", "error"].includes(a.sessionStatus) && (a.authType === "cookie" || Boolean(a.oauthProvider));

function renderAccTabs() {
  const count = (p) => state.accounts.filter((a) => a.platform === p).length;
  const problems = state.accounts.filter(isProblem).length;
  const tabs = [["all", "Semua", state.accounts.length], ...PLATFORMS.map((p) => [p, PLATFORM_LABEL[p], count(p)])];
  if (problems) tabs.push(["problem", "Perlu tindakan", problems]);
  if (state.accTab === "problem" && !problems) state.accTab = "all";
  $("#acc-tabs").innerHTML = tabs
    .map(
      ([key, label, n]) =>
        `<button type="button" role="tab" class="pf-tab ${key === state.accTab ? "active" : ""} ${key === "problem" ? "warn" : ""}" data-tab="${key}" aria-selected="${key === state.accTab}">
          ${PLATFORMS.includes(key) ? `<i class="pf-dot pf-${key}"></i>` : ""}${esc(label)} <span class="count">${n}</span></button>`,
    )
    .join("");
}

function renderAccounts() {
  renderAccTabs();
  const q = $("#acc-search").value.trim().toLowerCase();
  const list = state.accounts.filter(
    (a) =>
      (state.accTab === "all" || (state.accTab === "problem" ? isProblem(a) : a.platform === state.accTab)) &&
      (!q || `${a.name} ${a.externalId} ${PLATFORM_LABEL[a.platform]}`.toLowerCase().includes(q)),
  );
  const where = state.accTab === "all" ? "" : state.accTab === "problem" ? " yang memerlukan tindakan" : ` ${PLATFORM_LABEL[state.accTab]}`;
  $("#account-list").innerHTML = list.length
    ? list
        .map((a) => {
          const [label, cls] = a.oauthProvider
            ? isProblem(a) ? ["Perlu ditautkan ulang", "failed"] : ["Tertaut · API resmi", "done"]
            : a.authType === "token" ? ["Token API", "done"] : SESSION_LABEL[a.sessionStatus] ?? SESSION_LABEL.unknown;
          const checked = a.sessionCheckedAt ? ` · divalidasi ${esc(timeAgo(a.sessionCheckedAt))}` : "";
          return `<div class="acc acc-row ${isProblem(a) ? "problem" : ""}">
            <div class="acc-pf">${badge(a.platform)}</div>
            <div class="acc-main">
              <div class="acc-name"><b>${esc(a.name)}</b> ${statusChip(cls, label)}</div>
              <div class="muted small">ID: ${esc(a.externalId)}${checked}</div>
              ${a.profileUrl ? `<a class="small" href="${esc(a.profileUrl)}" target="_blank" rel="noopener">Buka profil ↗</a>` : ""}
              ${a.sessionMessage ? `<div class="err small">${esc(a.sessionMessage)}</div>` : ""}
            </div>
            <div class="acc-actions">
              ${a.oauthProvider ? `<button class="btn" data-relink="${esc(a.platform)}">Hubungkan ulang</button>` : ""}
              ${isProblem(a) && a.authType === "cookie" ? `<button class="btn" data-renew="${esc(a.id)}">Perbarui cookie</button>` : ""}
              ${a.authType === "cookie" ? `<button class="btn" data-check="${esc(a.id)}" ${a.sessionStatus === "checking" ? "disabled" : ""}>Validasi sesi</button>` : ""}
              <button class="btn danger" data-del="${esc(a.id)}">Hapus</button>
            </div>
          </div>`;
        })
        .join("")
    : `<p class="muted">${q ? `Tidak ditemukan akun${where} dengan kata kunci "${esc(q)}".` : `Belum ada akun${where} yang terhubung.`}</p>`;
}

$("#acc-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]")?.dataset.tab;
  if (!tab) return;
  state.accTab = tab;
  if (PLATFORMS.includes(tab)) selectPlatform(tab);
  renderAccounts();
});
$("#acc-search").addEventListener("input", renderAccounts);

$("#account-list").addEventListener("click", async (e) => {
  const { del, check, renew, relink } = e.target.dataset ?? {};
  try {
    if (relink) {
      await startLink(relink);
    } else if (renew) {
      const a = state.accounts.find((x) => x.id === renew);
      selectPlatform(a.platform);
      $('#account-form [name="name"]').value = a.name;
      $("#account-form").scrollIntoView({ behavior: "smooth" });
      $("#cookie-fields input")?.focus();
      toast(`Masukkan cookie terbaru untuk ${PLATFORM_LABEL[a.platform]} — ${a.name}`);
    } else if (check) {
      await api(`/accounts/${check}/check`, { method: "POST" });
      toast("Validasi sesi berjalan di latar belakang…");
      loadAccounts();
    } else if (del && confirm("Hapus akun ini? Riwayat publikasi akun ini turut terhapus.")) {
      await api(`/accounts/${del}`, { method: "DELETE" });
      toast("Akun berhasil dihapus");
      loadAccounts();
      loadAlerts();
    }
  } catch (err) {
    toast(err.message, true);
  }
});

// ---- Tautkan akun lewat API resmi (OAuth) ----

async function loadLinkProviders() {
  const { baseUrlReady, providers } = await api("/oauth/providers");
  $("#link-buttons").innerHTML = providers
    .map(
      (p) => `<button type="button" class="link-btn" data-link="${esc(p.platform)}" ${p.configured ? "" : "disabled"}>
        <span class="link-logo pf-${esc(p.platform)}">${esc(p.label.slice(0, 1))}</span>
        <span class="link-text"><b>${esc(p.label)}</b><small>${esc(p.configured ? p.note : "Belum diatur oleh admin sistem")}</small></span>
        <span class="link-go" aria-hidden="true">›</span>
      </button>`,
    )
    .join("");
  const setup = $("#link-setup");
  const missing = !baseUrlReady || providers.some((p) => !p.configured);
  setup.classList.toggle("hidden", !missing || state.me?.role !== "owner");
  setup.textContent = !baseUrlReady
    ? "Untuk mengaktifkan tombol ini, isi PUBLIC_BASE_URL (alamat https dasbor) dan ID/secret aplikasi developer tiap platform di file .env, lalu nyalakan ulang server."
    : "Platform yang abu-abu belum punya ID/secret aplikasi developer di file .env.";
}

async function startLink(platform) {
  const { url } = await api(`/oauth/${encodeURIComponent(platform)}/start`, { method: "POST" });
  // Buka di tab yang sama: di HP, halaman izin platform bisa langsung membuka aplikasinya
  location.assign(url);
}

$("#link-buttons").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-link]");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  try {
    await startLink(btn.dataset.link);
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

/** Hasil kembali dari halaman izin platform: ?linked=tiktok&n=1 atau ?link_error=... */
function consumeLinkResult() {
  const q = new URLSearchParams(location.search);
  const linked = q.get("linked");
  const error = q.get("link_error");
  if (!linked && !error) return false;
  history.replaceState(null, "", location.pathname);
  if (linked) {
    const n = Number(q.get("n") || 1);
    toast(`${PLATFORM_LABEL[linked] ?? linked}: ${n > 1 ? `${n} akun` : "akun"} berhasil ditautkan`);
  } else toast(error, true);
  return true;
}

// ---- Formulir hubungkan akun: pemilihan platform per tab ----

function renderPlatformPicker() {
  const cur = $("#acc-platform").value;
  $("#acc-platform-tabs").innerHTML = Object.keys(state.platforms)
    .map(
      (p) =>
        `<button type="button" role="radio" aria-checked="${p === cur}" class="pf-tab ${p === cur ? "active" : ""}" data-pick="${p}"><i class="pf-dot pf-${p}"></i>${PLATFORM_LABEL[p]}</button>`,
    )
    .join("");
}

function selectPlatform(p) {
  if ($("#acc-platform").value === p) return;
  $("#acc-platform").value = p;
  renderPlatformPicker();
  renderCookieHelp();
}

$("#acc-platform-tabs").addEventListener("click", (e) => {
  const p = e.target.closest("[data-pick]")?.dataset.pick;
  if (p) selectPlatform(p);
});

const cookieMode = () => document.querySelector('input[name="cookie-mode"]:checked').value;

function renderCookieHelp() {
  const p = $("#acc-platform").value;
  const fields = COOKIE_FIELDS[p] ?? [];
  const label = PLATFORM_LABEL[p] ?? p;
  $("#acc-required").textContent = fields.filter((f) => f.required).map((f) => f.name).join(", ");
  $("#acc-site").textContent = PLATFORM_SITE[p] ?? p;
  $("#acc-site2").textContent = PLATFORM_SITE[p] ?? p;
  $("#acc-cookie-title").textContent = `Token login ${label}`;

  // Kolom per token, judulnya = nama cookie di platform tsb.
  $("#cookie-fields").innerHTML = fields
    .map(
      (f) => `<label class="token-field">
        <span class="token-name"><code>${esc(f.name)}</code>
          ${f.required ? `<b class="req">wajib</b>` : `<span class="muted small">opsional</span>`}</span>
        <input data-cookie="${esc(f.name)}" spellcheck="false" autocomplete="off"
          placeholder="${esc(f.name)} — contoh: ${esc(f.example)}" />
        <small class="muted">${esc(f.note)}</small>
      </label>`,
    )
    .join("");

  const header = fields.map((f) => `${f.name}=…`).join("; ");
  $("#acc-cookies").placeholder =
    `Format ${label}:\n${header}\n\natau tempel JSON hasil Export dari Cookie-Editor:\n[{"name":"${fields[0]?.name}","value":"…","domain":".${PLATFORM_SITE[p]}"}, …]`;
}

document.querySelectorAll('input[name="cookie-mode"]').forEach((r) =>
  r.addEventListener("change", () => {
    const raw = cookieMode() === "raw";
    $("#cookie-fields").classList.toggle("hidden", raw);
    $("#acc-cookies").classList.toggle("hidden", !raw);
  }),
);

/** Rapikan nilai yang ditempel: buang tanda kutip, spasi, dan awalan "nama=" kalau ikut tersalin. */
function cleanCookieValue(name, value) {
  let v = value.trim().replace(/^["']|["']$/g, "");
  if (v.startsWith(name + "=")) v = v.slice(name.length + 1);
  return v.replace(/;$/, "").trim();
}

/** Gabungkan isian per token menjadi format header "nama=nilai; nama2=nilai2". */
function cookiesFromFields(platform) {
  const parts = [];
  const missing = [];
  for (const f of COOKIE_FIELDS[platform] ?? []) {
    const input = document.querySelector(`#cookie-fields [data-cookie="${CSS.escape(f.name)}"]`);
    const v = cleanCookieValue(f.name, input?.value ?? "");
    if (v) parts.push(`${f.name}=${v}`);
    else if (f.required) missing.push(f.name);
  }
  if (missing.length) throw new Error(`Token wajib belum diisi: ${missing.join(", ")}`);
  return parts.join("; ");
}

$("#account-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const platform = $("#acc-platform").value;
  try {
    const cookies = cookieMode() === "raw" ? $("#acc-cookies").value.trim() : cookiesFromFields(platform);
    if (!cookies) throw new Error("Cookie belum diisi");
    const body = { platform, name: form.querySelector('[name="name"]').value, cookies };
    await api("/accounts", { method: "POST", body });
    toast("Akun tersimpan. Validasi sesi berjalan di latar belakang.");
    $("#acc-cookies").value = "";
    document.querySelectorAll("#cookie-fields input").forEach((i) => (i.value = ""));
    state.accTab = platform;
    loadAccounts();
  } catch (err) {
    toast(err.message, true);
  }
});

// Pantau status sesi selama ada akun yang sedang divalidasi
setInterval(() => {
  if (state.accounts.some((a) => a.sessionStatus === "checking")) loadAccounts().then(loadAlerts).catch(() => {});
}, 3000);

// ================= Log Aktivitas =================

async function loadActivity() {
  try {
    const level = $("#activity-level").value;
    state.activity = await api(`/activity?limit=300${level ? `&level=${level}` : ""}`);
    renderActivity();
  } catch (err) {
    toast("Gagal memuat log aktivitas: " + err.message, true);
  }
}

function renderActivity() {
  const q = $("#activity-search").value.trim().toLowerCase();
  const rows = state.activity.filter(
    (a) => !q || `${ACTION_LABEL[a.action] ?? a.action} ${a.detail} ${a.user}`.toLowerCase().includes(q),
  );
  const LVL = { info: "Informasi", warn: "Peringatan", error: "Kesalahan" };
  $("#activity-table").innerHTML = `<thead><tr><th>Waktu</th><th>Tingkat</th><th>Pelaku</th><th>Aktivitas</th><th>Keterangan</th></tr></thead>
    <tbody>${
      rows.length
        ? rows
            .map(
              (a) => `<tr class="lvl-${esc(a.level)}">
          <td class="nowrap">${esc(fmtDate(a.createdAt))}</td>
          <td><span class="lvl-tag">${esc(LVL[a.level] ?? a.level)}</span></td>
          <td class="nowrap">${esc(a.user)} <span class="muted small">${esc(ROLE_LABEL[a.role] ?? "")}</span></td>
          <td class="nowrap">${esc(ACTION_LABEL[a.action] ?? a.action)}</td>
          <td>${esc(a.detail)}</td></tr>`,
            )
            .join("")
        : `<tr><td colspan="5" class="muted center">Tidak ada catatan aktivitas.</td></tr>`
    }</tbody>`;
}
$("#activity-level").addEventListener("change", loadActivity);
$("#activity-search").addEventListener("input", renderActivity);

// ================= Manajemen Pengguna (Owner) =================

async function loadUsers() {
  if (state.me?.role !== "owner") return;
  try {
    const { users, maxAdmins } = await api("/users");
    const admins = users.filter((u) => u.role === "admin").length;
    $("#admin-quota").textContent = `Kuota Admin: ${admins} dari ${maxAdmins} terpakai.`;
    $("#user-form").querySelectorAll("input, button").forEach((el) => (el.disabled = admins >= maxAdmins));
    if (admins >= maxAdmins) $("#admin-quota").textContent += " Hapus salah satu Admin untuk menambahkan yang baru.";
    $("#user-list").innerHTML = users
      .map((u) => {
        const st = !u.active
          ? statusChip("failed", "Nonaktif")
          : !u.totpEnabled
            ? statusChip("processing", "Menunggu aktivasi TOTP")
            : statusChip("done", "Aktif");
        const self = u.id === state.me.id;
        return `<div class="acc">
          <div class="acc-info"><div class="avatar sm">${esc(initials(u.displayName))}</div>
            <div><b>${esc(u.displayName)}</b> <span class="role role-${esc(u.role)}">${esc(ROLE_LABEL[u.role])}</span> ${st}
              <div class="muted small">@${esc(u.username)} · ${u.lastLoginAt ? `terakhir masuk ${esc(timeAgo(u.lastLoginAt))}` : "belum pernah masuk"}</div>
            </div></div>
          ${
            self || u.role === "owner"
              ? `<span class="muted small">${self ? "Akun Anda" : ""}</span>`
              : `<div class="row nowrap">
                  <button class="btn" data-toggle="${esc(u.id)}" data-active="${u.active}">${u.active ? "Nonaktifkan" : "Aktifkan"}</button>
                  <button class="btn" data-reset="${esc(u.id)}">Reset kredensial</button>
                  <button class="btn danger" data-udel="${esc(u.id)}">Hapus</button>
                </div>`
          }
        </div>`;
      })
      .join("");
  } catch (err) {
    toast("Gagal memuat pengguna: " + err.message, true);
  }
}

function randomPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  let s = [...bytes].map((b) => chars[b % chars.length]).join("");
  if (!/\d/.test(s)) s = s.slice(0, -1) + "7";
  if (!/[a-z]/i.test(s)) s = "k" + s.slice(1);
  return s;
}

$("#gen-password").addEventListener("click", () => {
  $('#user-form [name="password"]').value = randomPassword();
});

$("#user-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target));
  try {
    await api("/users", { method: "POST", body: v });
    toast(`Admin ${v.displayName} ditambahkan. Sampaikan kata sandi sementara secara langsung.`);
    e.target.reset();
    loadUsers();
  } catch (err) {
    toast(err.message, true);
  }
});

$("#user-list").addEventListener("click", async (e) => {
  const { toggle, active, reset, udel } = e.target.dataset ?? {};
  try {
    if (toggle) {
      await api(`/users/${toggle}`, { method: "PATCH", body: { active: active !== "true" } });
      toast(active === "true" ? "Pengguna dinonaktifkan" : "Pengguna diaktifkan kembali");
    } else if (reset) {
      const password = randomPassword();
      if (!confirm("Reset kata sandi & autentikasi dua langkah pengguna ini? Seluruh sesinya akan diakhiri.")) return;
      await api(`/users/${reset}/reset`, { method: "POST", body: { password } });
      prompt("Kredensial direset. Salin kata sandi sementara berikut dan sampaikan secara langsung:", password);
    } else if (udel) {
      if (!confirm("Hapus pengguna ini secara permanen? Tindakan ini tidak dapat dibatalkan.")) return;
      await api(`/users/${udel}`, { method: "DELETE" });
      toast("Pengguna dihapus");
    } else return;
    loadUsers();
  } catch (err) {
    toast(err.message, true);
  }
});

// ================= Keamanan Akun =================

$("#password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target));
  if (v.newPassword !== v.newPassword2) return toast("Konfirmasi kata sandi baru tidak sama", true);
  try {
    await fetch("/api/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: v.currentPassword, newPassword: v.newPassword, code: v.code }),
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
    });
    toast("Kata sandi berhasil diperbarui");
    e.target.reset();
  } catch (err) {
    toast(err.message, true);
  }
});

// ================= Init =================

async function init() {
  const meRes = await fetch("/api/auth/me");
  if (!meRes.ok) return location.replace("/login.html");
  state.me = await meRes.json();
  renderMe();

  const [health, platforms] = await Promise.all([fetch("/health").then((r) => r.json()), api("/platforms")]);
  state.platforms = platforms;
  if (health.csEnabled === false) {
    document.querySelector('.nav-item[data-view="cs"]')?.classList.add("hidden");
    window.loadCs = undefined;
  }
  const mode = $("#mode");
  mode.textContent = health.dryRun ? "Mode uji (DRY_RUN): tidak ada konten yang dipublikasikan" : "Mode produksi: publikasi aktif";
  mode.className = "mode " + (health.dryRun ? "dry" : "live");
  mode.title = mode.textContent;
  $("#acc-platform").value = Object.keys(platforms)[0];
  renderPlatformPicker();
  renderCookieHelp();
  maxUploadMb = health.maxUploadMb ?? maxUploadMb;
  $("#max-upload").textContent = maxUploadMb;
  await loadAccounts();
  loadAlerts();
  loadLinkProviders().catch(() => {});
  if (consumeLinkResult()) return showView("accounts");

  const start = location.hash.slice(1);
  const valid = [...document.querySelectorAll(".nav-item")].some((b) => b.dataset.view === start && !b.classList.contains("hidden"));
  showView(valid ? start : "overview");
}

// Pembaruan berkala
setInterval(loadAlerts, 30_000);
setInterval(() => {
  const v = currentView();
  if (v === "overview") loadOverview();
  if (v === "posts") loadPosts();
}, 5000);
// Selama ada yang sedang diunggah, perbarui langkah lebih sering
setInterval(() => {
  if (currentView() === "posts" && state.posts.some((p) => p.targets.some((t) => t.status === "publishing"))) loadPosts();
}, 2000);

init().catch((err) => toast("Gagal memuat dasbor: " + err.message, true));
