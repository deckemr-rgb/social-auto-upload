// Lapisan gerak dasbor (tanpa pustaka). Semua animasi memakai Web Animations API + transform/opacity
// saja (dikomposisi GPU, tidak memicu layout), mengikuti token gerak Material 3:
//   masuk  : cubic-bezier(.05,.7,.1,1)  "emphasized decelerate" — datang cepat, mendarat lembut
//   standar: cubic-bezier(.2,0,0,1)
// Pengguna yang menyalakan "kurangi gerakan" di sistem operasi tidak mendapat animasi apa pun.

(() => {
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  const EASE_ENTER = "cubic-bezier(.05,.7,.1,1)";
  const EASE_STD = "cubic-bezier(.2,0,0,1)";
  const revealed = new WeakSet();

  const Motion = {
    get reduced() {
      return mq.matches;
    },
    EASE_ENTER,
    EASE_STD,

    /** Animasi aman: dilewati bila gerak dikurangi; `fill: backwards` agar keadaan awal berlaku selama jeda. */
    play(node, keyframes, opts = {}) {
      if (mq.matches || !node?.animate) return null;
      return node.animate(keyframes, { duration: 320, easing: EASE_ENTER, fill: "backwards", ...opts });
    },

    /** Elemen masuk berurutan (stagger) dari bawah. Hanya yang terlihat di layar; sisanya menunggu digulir. */
    reveal(root, selector = ".card, .kpi, .finding, .value-card", { force = false } = {}) {
      if (!root) return;
      const items = [...root.querySelectorAll(selector)].filter((n) => n.offsetParent !== null && (force || !revealed.has(n)));
      let i = 0;
      for (const n of items) {
        revealed.add(n);
        if (mq.matches) continue;
        const r = n.getBoundingClientRect();
        if (r.top < innerHeight && r.bottom > 0) {
          Motion.play(n, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], {
            duration: 420,
            delay: Math.min(i++, 8) * 45,
          });
        } else {
          n.classList.add("rv-pending");
          io.observe(n);
        }
      }
    },

    /** Angka bergulir naik dari 0 ke nilai akhir. */
    countUp(node, to, format, duration = 700) {
      if (mq.matches || !Number.isFinite(to) || to === 0) return;
      const start = performance.now();
      const ease = (t) => 1 - Math.pow(1 - t, 4); // easeOutQuart
      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        node.textContent = format(to * ease(t), t === 1);
        if (t < 1) requestAnimationFrame(step);
      };
      node.textContent = format(0, false);
      requestAnimationFrame(step);
    },
  };

  // Elemen di bawah layar: muncul saat digulir ke dalam pandangan (sekali saja)
  const io = new IntersectionObserver(
    (entries) => {
      let i = 0;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const n = e.target;
        n.style.transitionDelay = `${Math.min(i++, 6) * 50}ms`;
        n.classList.add("rv-in");
        n.classList.remove("rv-pending");
        const done = (ev) => {
          if (ev.target !== n || ev.propertyName !== "transform") return;
          n.removeEventListener("transitionend", done);
          n.classList.remove("rv-in");
          n.style.transitionDelay = "";
        };
        n.addEventListener("transitionend", done);
      }
    },
    { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
  );

  /** Indikator tab yang meluncur (transform translateX + lebar), seperti tab Vercel / Material. */
  Motion.tabInk = (bar) => {
    if (!bar || bar.querySelector(".tab-ink")) return;
    const ink = document.createElement("span");
    ink.className = "tab-ink";
    ink.setAttribute("aria-hidden", "true");
    bar.prepend(ink);
    bar.classList.add("has-ink");
    const place = (instant) => {
      const t = bar.querySelector(".pf-tab.active");
      if (!t) return (ink.style.opacity = "0");
      if (instant) ink.style.transition = "none";
      ink.style.opacity = "1";
      ink.style.width = `${t.offsetWidth}px`;
      ink.style.height = `${t.offsetHeight}px`;
      ink.style.transform = `translate(${t.offsetLeft}px, ${t.offsetTop}px)`;
      if (instant) {
        ink.getBoundingClientRect();
        ink.style.transition = "";
      }
    };
    place(true);
    new MutationObserver(() => place(false)).observe(bar, { subtree: true, attributes: true, attributeFilter: ["class"] });
    // Saat lebar berubah (scrollbar muncul, jendela diubah) indikator ikut bergeser halus, bukan melompat
    new ResizeObserver(() => place(false)).observe(bar);
    return place;
  };

  /** Pindah halaman dari sidebar: konten naik pelan + kartu berurutan. */
  Motion.enterView = (view) => {
    if (!view) return;
    Motion.play(view, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 360 });
    requestAnimationFrame(() => Motion.reveal(view, undefined, { force: true }));
  };

  window.Motion = Motion;
})();
