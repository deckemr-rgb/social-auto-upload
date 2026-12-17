// TEMA NATAL (SEMENTARA): salju turun di latar + lencana ucapan di bilah atas.
// Salju digambar di kanvas di belakang isi halaman, jadi tidak menghalangi klik.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function greet() {
    const bar = document.querySelector(".topbar");
    if (!bar || bar.querySelector(".xmas-greet")) return;
    const el = document.createElement("span");
    el.className = "xmas-greet";
    el.textContent = "🎄 Selamat Natal & Tahun Baru";
    bar.prepend(el);
  }

  function snow() {
    const c = document.createElement("canvas");
    c.id = "xmas-snow";
    c.setAttribute("aria-hidden", "true");
    document.body.prepend(c);
    const ctx = c.getContext("2d");
    let w = 0, h = 0, flakes = [];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const make = (y) => ({
      x: Math.random() * w, y: y ?? Math.random() * h,
      r: 1 + Math.random() * 2.6, s: 0.35 + Math.random() * 0.9,
      d: Math.random() * Math.PI * 2, o: 0.45 + Math.random() * 0.5,
    });
    const resize = () => {
      w = c.clientWidth; h = c.clientHeight;
      c.width = w * dpr; c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(110, (w * h) / 14000));
      flakes = Array.from({ length: n }, () => make());
    };
    const color = () => {
      const t = document.documentElement.dataset.theme;
      const dark = !document.body.classList.contains("auth-body") && (t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches);
      return dark ? "255,255,255" : "148,178,210";
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const col = color();
      for (const f of flakes) {
        ctx.beginPath();
        ctx.fillStyle = `rgba(${col},${f.o})`;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const step = () => {
      for (const f of flakes) {
        f.d += 0.01;
        f.y += f.s;
        f.x += Math.sin(f.d) * 0.4;
        if (f.y > h + 5) Object.assign(f, make(-5));
        if (f.x > w + 5) f.x = -5; else if (f.x < -5) f.x = w + 5;
      }
      draw();
      if (!document.hidden) requestAnimationFrame(step);
    };
    resize();
    window.addEventListener("resize", resize);
    if (reduce) { draw(); return; }
    document.addEventListener("visibilitychange", () => { if (!document.hidden) requestAnimationFrame(step); });
    requestAnimationFrame(step);
  }

  const start = () => { greet(); snow(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
