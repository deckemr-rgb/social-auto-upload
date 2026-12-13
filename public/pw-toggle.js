// Tombol mata di setiap kolom kata sandi: tampilkan / sembunyikan isi agar salah ketik mudah terlihat.
// Kata sandi selalu disembunyikan lagi saat formulir dikirim atau dikosongkan.

(() => {
  function attach(input) {
    if (input.dataset.pwToggle) return;
    input.dataset.pwToggle = "1";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pw-toggle";
    const set = (visible) => {
      input.type = visible ? "text" : "password";
      btn.innerHTML = window.Icon(visible ? "eyeOff" : "eye");
      const label = visible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi";
      btn.setAttribute("aria-label", label);
      btn.title = label;
      btn.setAttribute("aria-pressed", String(visible));
    };
    set(false);

    btn.addEventListener("mousedown", (e) => e.preventDefault()); // kursor tetap di kolom
    btn.addEventListener("click", () => set(input.type === "password"));

    const ff = input.closest(".ff");
    if (ff) {
      ff.classList.add("has-pw");
      ff.appendChild(btn);
    } else {
      const wrap = document.createElement("span");
      wrap.className = "pw-wrap";
      input.replaceWith(wrap);
      wrap.append(input, btn);
    }
    input.form?.addEventListener("submit", () => set(false));
    input.form?.addEventListener("reset", () => set(false));
  }

  window.attachPasswordToggles = (root = document) => root.querySelectorAll('input[type="password"]').forEach(attach);
  window.attachPasswordToggles();
})();
