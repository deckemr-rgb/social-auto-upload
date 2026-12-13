// Halaman masuk: pendaftaran Owner, kata sandi + TOTP, aktivasi TOTP.

const $ = (s) => document.querySelector(s);
$("#year").textContent = new Date().getFullYear();
let pending = null; // { username, password } menunggu kode TOTP
let ticket = null; // tiket aktivasi TOTP

function show(id) {
  document.querySelectorAll(".auth-step").forEach((f) => f.classList.toggle("hidden", f.id !== id));
  setError("");
  const first = $(`#${id} input`);
  if (first) first.focus();
}

function setError(msg) {
  const el = $("#auth-error");
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
  // kartu bisa lebih tinggi dari layar: pastikan pesan terlihat
  if (msg) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function post(path, body) {
  const res = await fetch("/api/auth" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Permintaan gagal (HTTP ${res.status})`), { status: res.status });
  return data;
}

function busy(form, on) {
  form.querySelectorAll("button, input").forEach((el) => (el.disabled = on));
}

/** Tangani jawaban server: lanjut ke langkah berikutnya. */
function next(data) {
  if (data.step === "done") return location.replace("/");
  if (data.step === "totp") return show("totp-form");
  if (data.step === "enroll") {
    ticket = data.ticket;
    $("#enroll-qr").src = data.qr;
    $("#enroll-secret").textContent = data.secret.replace(/(.{4})/g, "$1 ").trim();
    $("#new-password-fields").classList.toggle("hidden", !data.mustChangePassword);
    $("#new-password-fields").querySelectorAll("input").forEach((i) => (i.required = data.mustChangePassword));
    return show("enroll-form");
  }
}

function handle(formId, fn) {
  const form = $(formId);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("");
    // baca isian dulu: input yang dinonaktifkan tidak ikut terbaca oleh FormData
    const values = Object.fromEntries(new FormData(form));
    busy(form, true);
    try {
      next(await fn(values));
    } catch (err) {
      setError(err.message);
    } finally {
      busy(form, false);
    }
  });
}

handle("#setup-form", (v) => {
  if (v.password !== v.password2) throw new Error("Konfirmasi kata sandi tidak sama");
  return post("/setup", { username: v.username, displayName: v.displayName, password: v.password });
});

handle("#login-form", async (v) => {
  // isian yang masih terkunci (readonly) tidak ikut divalidasi browser, jadi periksa di sini
  if (!v.username || !v.password) throw new Error("Isi nama pengguna dan kata sandi terlebih dahulu.");
  pending = { username: v.username, password: v.password };
  return post("/login", pending);
});

handle("#totp-form", async (v) => {
  try {
    return await post("/login", { ...pending, code: v.code });
  } catch (err) {
    $("#totp-form [name=code]").value = "";
    throw err;
  }
});

handle("#enroll-form", (v) => {
  if (!$("#new-password-fields").classList.contains("hidden") && v.newPassword !== v.newPassword2)
    throw new Error("Konfirmasi kata sandi baru tidak sama");
  return post("/enroll", { ticket, code: v.code, newPassword: v.newPassword || undefined });
});

// Isian masuk dikunci (readonly) saat halaman dimuat agar Chrome tidak langsung mengisinya sendiri.
// Kunci dibuka begitu pengguna mengklik atau mengetik; saat itu Chrome menampilkan daftar akun
// tersimpan sebagai pilihan, dan baru terisi bila pengguna memilihnya.
document.querySelectorAll("input[data-manual-fill]").forEach((input) => {
  const unlock = () => input.removeAttribute("readonly");
  input.addEventListener("pointerdown", unlock);
  input.addEventListener("keydown", unlock);
});

$("#forgot-btn").addEventListener("click", () => {
  $("#recover-form").reset();
  const typed = $("#li-user").value.trim();
  show("recover-form");
  if (typed) {
    $("#rc-user").value = typed;
    $("#rc-pass").focus();
  }
});

handle("#recover-form", (v) => {
  if (v.newPassword !== v.newPassword2) throw new Error("Konfirmasi kata sandi baru tidak sama");
  return post("/recover", { username: v.username, newPassword: v.newPassword, code: v.code }).catch((err) => {
    // kosongkan kode hanya bila kodenya yang ditolak, bukan karena kata sandi lemah atau batas waktu
    if (err.status === 401) $("#rc-code").value = "";
    throw err;
  });
});

document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => {
    pending = null;
    $("#login-form").reset();
    show("login-form");
  }),
);

// Kolom kode: hanya angka, kirim otomatis setelah 6 digit
document.querySelectorAll("input.otp").forEach((i) =>
  i.addEventListener("input", () => {
    i.value = i.value.replace(/\D/g, "").slice(0, 6);
    const form = i.form;
    const others = [...form.querySelectorAll("input[required]")].filter((x) => x !== i);
    if (i.value.length === 6 && others.every((x) => x.value)) form.requestSubmit();
  }),
);

(async () => {
  try {
    const s = await fetch("/api/auth/status").then((r) => r.json());
    if (s.user) return location.replace("/");
    show(s.needsSetup ? "setup-form" : "login-form");
  } catch {
    setError("Server tidak dapat dihubungi. Muat ulang halaman ini.");
  }
})();
