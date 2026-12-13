// Mode terang / gelap. Dimuat di <head> (tanpa defer) agar tema terpasang sebelum halaman tergambar,
// sehingga tidak ada kilatan putih saat membuka dasbor dalam mode gelap.
// Pilihan pengguna disimpan di localStorage; tanpa pilihan, mengikuti pengaturan sistem.

(() => {
  const KEY = "theme";
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const saved = () => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  };
  const current = () => saved() || (media.matches ? "dark" : "light");
  const apply = (theme) => {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    const btn = document.getElementById("theme-toggle");
    if (!btn) return;
    const dark = theme === "dark";
    const label = dark ? "Beralih ke mode terang" : "Beralih ke mode gelap";
    btn.innerHTML = window.Icon ? window.Icon(dark ? "sun" : "moon") : "";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", String(dark));
  };

  apply(current());
  media.addEventListener("change", () => { if (!saved()) apply(current()); });

  document.addEventListener("DOMContentLoaded", () => {
    apply(current());
    document.getElementById("theme-toggle")?.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(KEY, next); } catch {}
      apply(next);
    });
  });
})();
