// Halaman Insight Konten: KPI, grafik harian (SVG buatan sendiri, tanpa pustaka), interaksi per
// platform, waktu terbit terbaik, pengikut, dan konten teratas. Memakai helper dari app.js
// ($, esc, api, badge, toast, fmtDate, timeAgo, PLATFORMS, PLATFORM_LABEL, state).

(() => {
  const SVGNS = "http://www.w3.org/2000/svg";
  const nf = new Intl.NumberFormat("id-ID");
  const cf = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 });
  const full = (n) => (n === null || n === undefined ? "—" : nf.format(n));
  const compact = (n) => (n === null || n === undefined ? "—" : n < 10000 ? nf.format(n) : cf.format(n));
  const pct = (r) => (r === null || r === undefined ? "—" : `${(r * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`);
  const dayLabel = (iso, opts = { day: "numeric", month: "short" }) =>
    new Date(iso + "T00:00:00").toLocaleDateString("id-ID", opts);

  const SERIES = [
    ["likes", "Suka"],
    ["comments", "Komentar"],
    ["shares", "Dibagikan"],
    ["saves", "Disimpan"],
  ];
  const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  const DAYS_LONG = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

  let data = null;
  let polling = null;

  // ---------------------------------------------------------------- tooltip bersama
  const tip = document.createElement("div");
  tip.className = "viz-tip";
  tip.setAttribute("role", "status");
  tip.hidden = true;
  document.body.appendChild(tip);
  function showTip(html, x, y) {
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14;
    let top = y - r.height - 12;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top < 8) top = y + 16;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
  const hideTip = () => (tip.hidden = true);

  const el = (tag, attrs = {}) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };

  /** Angka sumbu yang "bulat": 0, 250, 500… */
  function niceTicks(max, count = 4) {
    if (max <= 0) return [0, 1];
    const raw = max / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const ticks = [];
    for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v));
    if (ticks.at(-1) < max) ticks.push(ticks.at(-1) + step);
    return ticks;
  }

  /** Path persegi dengan sudut membulat hanya di atas (ujung data), datar di garis dasar. */
  function topRounded(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function frame(container, height) {
    container.innerHTML = "";
    const width = Math.max(280, container.clientWidth);
    const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, width, height, class: "viz-svg" });
    container.appendChild(svg);
    return { svg, width, height };
  }

  function yAxis(svg, ticks, y, left, right) {
    for (const t of ticks) {
      svg.appendChild(el("line", { x1: left, x2: right, y1: y(t), y2: y(t), class: "viz-grid" }));
      const label = el("text", { x: left - 8, y: y(t) + 4, class: "viz-tick", "text-anchor": "end" });
      label.textContent = compact(t);
      svg.appendChild(label);
    }
  }

  function xLabels(svg, series, x, bottom) {
    const every = Math.ceil(series.length / Math.max(2, Math.floor((x(series.length - 1) - x(0)) / 70)));
    series.forEach((d, i) => {
      if (i % every && i !== series.length - 1) return;
      const t = el("text", { x: x(i), y: bottom + 18, class: "viz-tick", "text-anchor": "middle" });
      t.textContent = dayLabel(d.date);
      svg.appendChild(t);
    });
  }

  // ---------------------------------------------------------------- grafik garis: tayangan harian
  function lineChart(container, series) {
    const { svg, width, height } = frame(container, 240);
    const m = { top: 16, right: 56, bottom: 28, left: 48 };
    const max = Math.max(...series.map((d) => d.views), 0);
    const ticks = niceTicks(max);
    const top = ticks.at(-1);
    const x = (i) => m.left + (series.length < 2 ? 0 : (i * (width - m.left - m.right)) / (series.length - 1));
    const y = (v) => height - m.bottom - (v / top) * (height - m.top - m.bottom);
    yAxis(svg, ticks, y, m.left, width - m.right);
    xLabels(svg, series, x, height - m.bottom);

    const pts = series.map((d, i) => [x(i), y(d.views)]);
    const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px},${py}`).join("");
    svg.appendChild(el("path", { d: `${line}L${x(series.length - 1)},${y(0)}L${x(0)},${y(0)}Z`, class: "viz-area s1" }));
    svg.appendChild(el("path", { d: line, class: "viz-line s1" }));
    // titik akhir + label nilai terakhir
    const [lx, ly] = pts.at(-1);
    svg.appendChild(el("circle", { cx: lx, cy: ly, r: 4, class: "viz-dot s1" }));
    const end = el("text", { x: lx + 8, y: ly + 4, class: "viz-value" });
    end.textContent = compact(series.at(-1).views);
    svg.appendChild(end);

    // lapisan hover: garis bantu + titik + tooltip
    const cross = el("line", { y1: m.top, y2: height - m.bottom, class: "viz-cross", visibility: "hidden" });
    const dot = el("circle", { r: 5, class: "viz-dot s1", visibility: "hidden" });
    svg.append(cross, dot);
    const hit = el("rect", { x: m.left - 10, y: 0, width: width - m.left - m.right + 20, height, fill: "transparent" });
    svg.appendChild(hit);
    const at = (clientX) => {
      const r = svg.getBoundingClientRect();
      const px = ((clientX - r.left) / r.width) * width;
      return Math.max(0, Math.min(series.length - 1, Math.round(((px - m.left) / (width - m.left - m.right)) * (series.length - 1))));
    };
    hit.addEventListener("pointermove", (e) => {
      const i = at(e.clientX);
      const [px, py] = pts[i];
      cross.setAttribute("x1", px);
      cross.setAttribute("x2", px);
      dot.setAttribute("cx", px);
      dot.setAttribute("cy", py);
      cross.setAttribute("visibility", "visible");
      dot.setAttribute("visibility", "visible");
      const d = series[i];
      showTip(
        `<b>${esc(dayLabel(d.date, { weekday: "long", day: "numeric", month: "long" }))}</b>
         <div class="tip-row"><i class="sw s1"></i>Tayangan baru <b>${full(d.views)}</b></div>
         <div class="tip-row muted">Interaksi baru ${full(d.interactions)}</div>`,
        e.clientX,
        e.clientY,
      );
    });
    hit.addEventListener("pointerleave", () => {
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      hideTip();
    });
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Tayangan baru per hari, total ${full(series.reduce((a, d) => a + d.views, 0))}`);
  }

  // ---------------------------------------------------------------- kolom bertumpuk: interaksi harian
  function stackedColumns(container, series) {
    const { svg, width, height } = frame(container, 220);
    const m = { top: 12, right: 12, bottom: 28, left: 44 };
    const totals = series.map((d) => SERIES.reduce((a, [k]) => a + d[k], 0));
    const ticks = niceTicks(Math.max(...totals, 0));
    const top = ticks.at(-1);
    const band = (width - m.left - m.right) / series.length;
    const bw = Math.max(2, Math.min(24, band * 0.62));
    const x = (i) => m.left + band * i + band / 2;
    const y = (v) => height - m.bottom - (v / top) * (height - m.top - m.bottom);
    yAxis(svg, ticks, y, m.left, width - m.right);
    xLabels(svg, series, x, height - m.bottom);

    series.forEach((d, i) => {
      const g = el("g", { class: "viz-col" });
      let acc = 0;
      const parts = SERIES.map(([k], si) => ({ k, si, v: d[k] })).filter((p) => p.v > 0);
      parts.forEach((p, pi) => {
        const y0 = y(acc);
        const y1 = y(acc + p.v);
        acc += p.v;
        const gap = pi ? 2 : 0; // celah 2px berwarna permukaan antarsegmen
        const h = Math.max(0, y0 - y1 - gap);
        const isTop = pi === parts.length - 1;
        g.appendChild(
          el("path", {
            d: isTop ? topRounded(x(i) - bw / 2, y1, bw, h, 4) : `M${x(i) - bw / 2},${y1}h${bw}v${h}h${-bw}Z`,
            class: `viz-bar s${p.si + 1}`,
          }),
        );
      });
      const hit = el("rect", { x: x(i) - band / 2, y: m.top, width: band, height: height - m.top - m.bottom, fill: "transparent" });
      g.appendChild(hit);
      hit.addEventListener("pointermove", (e) =>
        showTip(
          `<b>${esc(dayLabel(d.date, { weekday: "long", day: "numeric", month: "long" }))}</b>${SERIES.map(
            ([k, label], si) => `<div class="tip-row"><i class="sw s${si + 1}"></i>${label} <b>${full(d[k])}</b></div>`,
          ).join("")}`,
          e.clientX,
          e.clientY,
        ),
      );
      hit.addEventListener("pointerleave", hideTip);
      svg.appendChild(g);
    });
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Interaksi baru per hari menurut jenis: suka, komentar, dibagikan, disimpan");
  }

  // ---------------------------------------------------------------- batang mendatar: per platform
  function platformBars(container, rows) {
    container.innerHTML = "";
    if (!rows.length) {
      container.innerHTML = `<p class="muted small ins-empty">Belum ada konten terbit dalam periode ini.</p>`;
      return;
    }
    const sorted = [...rows].map((r) => ({ ...r, inter: r.likes + r.comments + r.shares + r.saves })).sort((a, b) => b.inter - a.inter);
    const max = Math.max(...sorted.map((r) => r.inter), 1);
    const list = document.createElement("div");
    list.className = "hbars";
    for (const r of sorted) {
      const row = document.createElement("div");
      row.className = "hbar";
      row.tabIndex = 0;
      row.innerHTML = `<span class="hbar-label">${badge(r.platform)}</span>
        <span class="hbar-track"><i class="hbar-fill s1" style="width:${Math.max(r.inter ? 1.5 : 0, (r.inter / max) * 100)}%"></i></span>
        <b class="hbar-value">${compact(r.inter)}</b>`;
      const html = `<b>${esc(PLATFORM_LABEL[r.platform] ?? r.platform)}</b>
        <div class="tip-row">Konten terbit <b>${full(r.posts)}</b> (${full(r.tracked)} terbaca)</div>
        <div class="tip-row">Tayangan <b>${r.views ? full(r.views) : "tidak tersedia"}</b></div>
        ${SERIES.map(([k, label], si) => `<div class="tip-row"><i class="sw s${si + 1}"></i>${label} <b>${full(r[k])}</b></div>`).join("")}
        <div class="tip-row">Rasio interaksi <b>${pct(r.er)}</b></div>`;
      row.addEventListener("pointermove", (e) => showTip(html, e.clientX, e.clientY));
      row.addEventListener("pointerleave", hideTip);
      row.addEventListener("focus", () => {
        const b = row.getBoundingClientRect();
        showTip(html, b.right - 40, b.top);
      });
      row.addEventListener("blur", hideTip);
      list.appendChild(row);
    }
    container.appendChild(list);
  }

  // ---------------------------------------------------------------- peta panas: waktu terbit
  function heatmap(container, heat) {
    const avg = heat.map((row) => row.map((c) => (c.posts ? c.interactions / c.posts : null)));
    const max = Math.max(...avg.flat().filter((v) => v !== null), 0);
    const any = avg.flat().some((v) => v !== null);
    const best = any && max > 0
      ? avg.flatMap((row, d) => row.map((v, b) => ({ v, d, b }))).filter((c) => c.v !== null).sort((a, b) => b.v - a.v)[0]
      : null;
    const hours = Array.from({ length: 8 }, (_, b) => `${String(b * 3).padStart(2, "0")}`);
    let html = `<div class="heat" role="grid" aria-label="Rata-rata interaksi per konten menurut hari dan jam terbit">
      <span></span>${hours.map((h) => `<span class="heat-h">${h}</span>`).join("")}`;
    avg.forEach((row, d) => {
      html += `<span class="heat-d">${DAYS[d]}</span>`;
      row.forEach((v, b) => {
        const step = v === null ? -1 : max ? Math.min(6, Math.floor((v / max) * 6.999)) : 0;
        const label = `${DAYS_LONG[d]} ${hours[b]}.00–${String(b * 3 + 3).padStart(2, "0")}.00: ${
          v === null ? "belum ada konten" : `${heat[d][b].posts} konten, rata-rata ${full(Math.round(v))} interaksi`
        }`;
        html += `<span class="heat-c ${step < 0 ? "none" : `q${step}`}" tabindex="0" aria-label="${esc(label)}" data-tip="${esc(label)}"></span>`;
      });
    });
    html += `</div>
      <div class="heat-foot">
        <span class="heat-scale"><span class="muted small">rendah</span>${[0, 1, 2, 3, 4, 5, 6].map((q) => `<i class="heat-c q${q}"></i>`).join("")}<span class="muted small">tinggi</span></span>
        <span class="small">${
          best
            ? `Terbaik: <b>${DAYS_LONG[best.d]}, ${hours[best.b]}.00–${String(best.b * 3 + 3).padStart(2, "0")}.00</b>`
            : `<span class="muted">${any ? "Belum ada interaksi untuk dibandingkan." : "Akan terisi setelah ada konten yang angkanya terbaca."}</span>`
        }</span>
      </div>`;
    container.innerHTML = html;
    container.querySelectorAll(".heat-c[data-tip]").forEach((c) => {
      c.addEventListener("pointermove", (e) => showTip(esc(c.dataset.tip), e.clientX, e.clientY));
      c.addEventListener("pointerleave", hideTip);
      c.addEventListener("focus", () => {
        const b = c.getBoundingClientRect();
        showTip(esc(c.dataset.tip), b.right, b.top);
      });
      c.addEventListener("blur", hideTip);
    });
  }

  // ---------------------------------------------------------------- pengikut
  function sparkline(trend) {
    if (trend.length < 2) return "";
    const w = 84;
    const h = 26;
    const vs = trend.map((p) => p.v);
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    const pts = vs.map((v, i) => [(i / (vs.length - 1)) * (w - 6) + 3, hi === lo ? h / 2 : h - 3 - ((v - lo) / (hi - lo)) * (h - 6)]);
    const [ex, ey] = pts.at(-1);
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
      <path d="${pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("")}" class="spark-line"/>
      <circle cx="${ex}" cy="${ey}" r="3" class="spark-dot"/></svg>`;
  }

  function delta(change, suffix = "") {
    if (change === null || change === undefined) return "";
    if (change === 0) return `<span class="delta flat">tetap${suffix}</span>`;
    const up = change > 0;
    return `<span class="delta ${up ? "up" : "down"}">${up ? "▲" : "▼"} ${up ? "+" : "−"}${full(Math.abs(change))}${suffix}</span>`;
  }

  function renderFollowers(rows) {
    const box = $("#ins-followers");
    if (!rows.length) return (box.innerHTML = `<p class="muted small ins-empty">Belum ada akun.</p>`);
    box.innerHTML = `<div class="fl">${rows
      .map((r) => {
        const status = !r.supported
          ? `<span class="muted small">Akun token API: insight belum didukung</span>`
          : r.metricsError
            ? `<span class="err small" title="${esc(r.metricsError)}">${esc(r.metricsError)}</span>`
            : !r.metricsAt
              ? `<span class="muted small">${r.sessionActive ? "Belum diambil" : "Sesi tidak aktif"}</span>`
              : `<span class="muted small">diperbarui ${esc(timeAgo(r.metricsAt))}</span>`;
        return `<div class="fl-row">
          <span class="acc-pf">${badge(r.platform)}</span>
          <span class="fl-main"><b>${esc(r.name)}</b>${status}</span>
          ${sparkline(r.trend)}
          <span class="fl-num"><b>${r.followers === null ? "—" : compact(r.followers)}</b>${delta(r.change)}</span>
        </div>`;
      })
      .join("")}</div>`;
  }

  // ---------------------------------------------------------------- KPI
  function kpiDelta(cur, prev, days, isRatio = false) {
    if (cur === null || prev === null || prev === undefined) return `<span class="kpi-note muted">belum ada pembanding</span>`;
    if (!prev) return cur ? `<span class="kpi-note">baru dalam ${days} hari terakhir</span>` : `<span class="kpi-note muted">belum ada data</span>`;
    const ch = isRatio ? (cur - prev) * 100 : ((cur - prev) / prev) * 100;
    const up = ch >= 0;
    const amount = `${Math.abs(ch).toLocaleString("id-ID", { maximumFractionDigits: 1 })}${isRatio ? " poin" : "%"}`;
    return `<span class="kpi-note delta ${Math.abs(ch) < 0.05 ? "flat" : up ? "up" : "down"}">${up ? "▲" : "▼"} ${amount} vs ${days} hari sebelumnya</span>`;
  }

  function renderKpis(d) {
    const k = d.kpi;
    const days = d.range.days;
    const tiles = [
      ["eye", "Tayangan baru", compact(k.views.value), kpiDelta(k.views.value, k.views.previous, days), k.views.value, "compact"],
      ["heart", "Interaksi baru", compact(k.interactions.value), kpiDelta(k.interactions.value, k.interactions.previous, days), k.interactions.value, "compact"],
      ["activity", "Rasio interaksi", pct(k.er.value), kpiDelta(k.er.value, k.er.previous, days, true), k.er.value, "pct"],
      ["send", "Konten terbit", full(k.posts.value), kpiDelta(k.posts.value, k.posts.previous, days), k.posts.value, "full"],
      [
        "users",
        "Total pengikut",
        compact(k.followers.value),
        k.followers.change === null
          ? `<span class="kpi-note muted">tren tersedia setelah 2× pengambilan</span>`
          : `<span class="kpi-note">${delta(k.followers.change, ` dalam ${days} hari`)}</span>`,
        k.followers.value,
        "compact",
      ],
    ];
    $("#ins-kpis").innerHTML = tiles
      .map(
        ([icon, label, value, note, raw, fmt]) =>
          `<div class="kpi"><i class="kpi-ic">${Icon(icon)}</i><span class="kpi-label">${label}</span><b${
            raw === null || raw === undefined ? "" : ` data-count="${raw}" data-fmt="${fmt}"`
          }>${value}</b>${note}</div>`,
      )
      .join("");
  }

  // ---------------------------------------------------------------- tabel
  function renderTop(posts) {
    $("#ins-top-sub").textContent = posts.length ? `${posts.length} konten, diurutkan menurut tayangan` : "";
    const table = $("#ins-top");
    if (!posts.length) {
      table.innerHTML = `<tbody><tr><td class="muted">Belum ada konten terbit dalam periode ini.</td></tr></tbody>`;
      return;
    }
    const thumb = (m) =>
      !m
        ? `<span class="ins-thumb text">Aa</span>`
        : m.type === "video"
          ? `<video class="ins-thumb" src="${esc(m.url)}#t=0.5" preload="metadata" muted playsinline></video>`
          : `<img class="ins-thumb" src="${esc(m.url)}" alt="" loading="lazy" />`;
    const n = (v) => `<td class="num">${v === null || v === undefined ? '<span class="muted">—</span>' : full(v)}</td>`;
    table.innerHTML = `<thead><tr>
        <th>Konten</th><th>Kanal</th><th class="num">Tayangan</th><th class="num">Suka</th><th class="num">Komentar</th>
        <th class="num">Dibagikan</th><th class="num">Disimpan</th><th class="num">Rasio</th><th></th></tr></thead>
      <tbody>${posts
        .map(
          (p) => `<tr>
          <td><div class="ins-post">${thumb(p.media)}<div><b class="ins-title" title="${esc(p.title)}">${esc(p.title)}</b>
            <span class="muted small">${esc(fmtDate(p.publishedAt))}</span></div></div></td>
          <td><div class="ins-chan">${badge(p.platform)}<span class="small">${esc(p.account)}</span></div></td>
          ${
            p.metricsAt
              ? `${n(p.views)}${n(p.likes)}${n(p.comments)}${n(p.shares)}${n(p.saves)}<td class="num">${pct(p.er)}</td>`
              : `<td colspan="6" class="muted small">Belum terbaca: postingan belum ditemukan di profil akun</td>`
          }
          <td>${p.url ? `<a class="link-btn" href="${esc(p.url)}" target="_blank" rel="noopener">Lihat ↗</a>` : ""}</td>
        </tr>`,
        )
        .join("")}</tbody>`;
  }

  function renderDaily(series) {
    $("#ins-daily").innerHTML = `<thead><tr><th>Tanggal</th><th class="num">Tayangan</th>${SERIES.map(
      ([, l]) => `<th class="num">${l}</th>`,
    ).join("")}</tr></thead><tbody>${[...series]
      .reverse()
      .map(
        (d) =>
          `<tr><td>${esc(dayLabel(d.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" }))}</td><td class="num">${full(
            d.views,
          )}</td>${SERIES.map(([k]) => `<td class="num">${full(d[k])}</td>`).join("")}</tr>`,
      )
      .join("")}</tbody>`;
  }

  // ---------------------------------------------------------------- batang mendatar generik
  /** rows: [{ label (html), value (angka), text (html nilai), tip (html), sub? (html kecil) }] */
  function hbarList(container, rows, emptyText) {
    container.innerHTML = "";
    if (!rows.length) {
      container.innerHTML = `<p class="muted small ins-empty">${emptyText}</p>`;
      return;
    }
    const max = Math.max(...rows.map((r) => r.value ?? 0), 1);
    const list = document.createElement("div");
    list.className = "hbars";
    for (const r of rows) {
      const row = document.createElement("div");
      row.className = "hbar";
      row.tabIndex = 0;
      row.innerHTML = `<span class="hbar-label">${r.label}${r.sub ? `<span class="muted small hbar-sub">${r.sub}</span>` : ""}</span>
        <span class="hbar-track"><i class="hbar-fill s1" style="width:${Math.max(r.value ? 1.5 : 0, ((r.value ?? 0) / max) * 100)}%"></i></span>
        <b class="hbar-value">${r.text}</b>`;
      bindTip(row, r.tip);
      list.appendChild(row);
    }
    container.appendChild(list);
  }

  function bindTip(node, html) {
    node.addEventListener("pointermove", (e) => showTip(html, e.clientX, e.clientY));
    node.addEventListener("pointerleave", hideTip);
    node.addEventListener("focus", () => {
      const b = node.getBoundingClientRect();
      showTip(html, b.right - 40, b.top);
    });
    node.addEventListener("blur", hideTip);
  }

  const groupTip = (r, title) => `<b>${esc(title)}</b>
    <div class="tip-row">Konten <b>${full(r.posts)}</b> (${full(r.tracked)} terbaca)</div>
    <div class="tip-row">Total interaksi <b>${full(r.interactions)}</b></div>
    <div class="tip-row">Rata-rata interaksi/konten <b>${r.avgInteractions === null ? "—" : avg(r.avgInteractions)}</b></div>
    <div class="tip-row">Rata-rata tayangan/konten <b>${r.avgViews === null ? "—" : avg(r.avgViews)}</b></div>
    <div class="tip-row">Rasio interaksi <b>${pct(r.er)}</b></div>`;
  const avg = (v) => (v === null || v === undefined ? "—" : v.toLocaleString("id-ID", { maximumFractionDigits: v < 10 ? 1 : 0 }));

  function groupBars(container, rows, emptyText) {
    hbarList(
      container,
      rows.map((r) => ({
        label: `<span class="hbar-name">${esc(r.label ?? r.name)}</span>`,
        sub: `${full(r.posts)} konten`,
        value: r.avgInteractions ?? 0,
        text: r.avgInteractions === null ? '<span class="muted">—</span>' : avg(r.avgInteractions),
        tip: groupTip(r, r.label ?? r.name),
      })),
      emptyText,
    );
  }

  // ---------------------------------------------------------------- kolom tunggal: konten terbit per hari
  function columns(container, series, key, label) {
    const { svg, width, height } = frame(container, 200);
    const m = { top: 12, right: 12, bottom: 28, left: 36 };
    const ticks = niceTicks(Math.max(...series.map((d) => d[key]), 0), 3);
    const top = ticks.at(-1);
    const band = (width - m.left - m.right) / series.length;
    const bw = Math.max(2, Math.min(22, band - 2)); // celah ≥2px antarkolom
    const x = (i) => m.left + band * i + band / 2;
    const y = (v) => height - m.bottom - (v / top) * (height - m.top - m.bottom);
    yAxis(svg, ticks, y, m.left, width - m.right);
    xLabels(svg, series, x, height - m.bottom);
    series.forEach((d, i) => {
      if (d[key] > 0) svg.appendChild(el("path", { d: topRounded(x(i) - bw / 2, y(d[key]), bw, y(0) - y(d[key]), 4), class: "viz-bar s1" }));
      const hit = el("rect", { x: x(i) - band / 2, y: m.top, width: band, height: height - m.top - m.bottom, fill: "transparent" });
      hit.addEventListener("pointermove", (e) =>
        showTip(`<b>${esc(dayLabel(d.date, { weekday: "long", day: "numeric", month: "long" }))}</b>
          <div class="tip-row">${label} <b>${full(d[key])}</b></div>`, e.clientX, e.clientY),
      );
      hit.addEventListener("pointerleave", hideTip);
      svg.appendChild(hit);
    });
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${label} per hari, total ${full(series.reduce((a, d) => a + d[key], 0))}`);
  }

  // ---------------------------------------------------------------- keandalan publikasi (warna status + label)
  const REL = [
    ["published", "Berhasil", "st-good", "checkCircle"],
    ["failed", "Gagal", "st-critical", "alert"],
    ["pending", "Menunggu", "st-warning", "clock"],
  ];
  function reliabilityBars(container, rows) {
    $("#legend-rel").innerHTML = REL.map(([, l, c, ic]) => `<span><i class="sw ${c}"></i>${Icon(ic)}${l}</span>`).join("");
    if (!rows.length) {
      container.innerHTML = `<p class="muted small ins-empty">Belum ada publikasi dalam periode ini.</p>`;
      return;
    }
    container.innerHTML = "";
    const list = document.createElement("div");
    list.className = "rel";
    for (const r of [...rows].sort((a, b) => b.published + b.failed - (a.published + a.failed))) {
      const total = r.published + r.failed + r.pending;
      const rate = r.published + r.failed ? r.published / (r.published + r.failed) : null;
      const row = document.createElement("div");
      row.className = "rel-row";
      row.tabIndex = 0;
      row.innerHTML = `<span class="hbar-label">${badge(r.platform)}</span>
        <span class="rel-track">${REL.filter(([k]) => r[k] > 0)
          .map(([k, , c]) => `<i class="rel-seg ${c}" style="flex:${r[k]}"></i>`)
          .join("")}</span>
        <span class="rel-num"><b>${rate === null ? "—" : pct(rate)}</b><span class="muted small">${full(r.published)}/${full(total)}</span></span>
        ${r.topError ? `<span class="rel-err small">${Icon("alert")} ${esc(r.topError)}</span>` : ""}`;
      bindTip(
        row,
        `<b>${esc(PLATFORM_LABEL[r.platform] ?? r.platform)}</b>${REL.map(
          ([k, l, c]) => `<div class="tip-row"><i class="sw ${c}"></i>${l} <b>${full(r[k])}</b></div>`,
        ).join("")}<div class="tip-row">Tingkat berhasil <b>${pct(rate)}</b></div>`,
      );
      list.appendChild(row);
    }
    container.appendChild(list);
  }

  // ---------------------------------------------------------------- temuan & rekomendasi
  const TONE = {
    good: ["Positif", "checkCircle"],
    warn: ["Perlu perhatian", "alert"],
    tip: ["Peluang", "sparkles"],
    info: ["Catatan", "activity"],
  };
  const CONF = { awal: "Petunjuk awal", sedang: "Cukup yakin", kuat: "Kuat" };
  function renderFindings(list) {
    $("#ins-findings").innerHTML = list.length
      ? list
          .map(
            (f) => `<article class="finding ${f.tone}">
          <i class="finding-ic">${Icon(f.icon)}</i>
          <div class="finding-body">
            <div class="finding-meta"><span class="tone-tag ${f.tone}">${Icon(TONE[f.tone][1])}${TONE[f.tone][0]}</span>
              <span class="conf conf-${f.confidence}" title="Tingkat keyakinan berdasarkan jumlah data">${CONF[f.confidence]}</span></div>
            <b class="finding-title">${esc(f.title)}</b>
            <p>${esc(f.detail)}</p>
            <p class="finding-action">${Icon("arrowRight")}<span>${esc(f.action)}</span></p>
          </div></article>`,
          )
          .join("")
      : `<p class="muted small ins-empty">Belum ada temuan. Terbitkan konten dan ambil data insight terlebih dahulu.</p>`;
  }

  // ---------------------------------------------------------------- tabel perbandingan
  const numCell = (v, fmt = full) => `<td class="num">${v === null || v === undefined ? '<span class="muted">—</span>' : fmt(v)}</td>`;

  function renderPlatformTable(rows) {
    const t = $("#ins-platform-table");
    if (!rows.length) return (t.innerHTML = `<tbody><tr><td class="muted">Belum ada konten terbit dalam periode ini.</td></tr></tbody>`);
    const list = rows
      .map((r) => {
        const inter = r.likes + r.comments + r.shares + r.saves;
        return { ...r, inter, avgInter: r.tracked ? inter / r.tracked : null };
      })
      .sort((a, b) => (b.avgInter ?? -1) - (a.avgInter ?? -1));
    const best = list[0]?.avgInter ? list[0].platform : null;
    t.innerHTML = `<thead><tr><th>Platform</th><th class="num">Konten</th><th class="num">Terbaca</th><th class="num">Tayangan</th>
      <th class="num">Interaksi</th><th class="num">Rata-rata/konten</th><th class="num">Rasio</th></tr></thead>
      <tbody>${list
        .map(
          (r) => `<tr${r.platform === best ? ' class="row-best"' : ""}><td><div class="ins-chan">${badge(r.platform)}${
            r.platform === best ? `<span class="best-tag">${Icon("trophy")}Terbaik</span>` : ""
          }</div></td>${numCell(r.posts)}${numCell(r.tracked)}${numCell(r.views || null)}${numCell(r.inter)}${numCell(r.avgInter, avg)}${numCell(r.er, pct)}</tr>`,
        )
        .join("")}</tbody>`;
  }

  function renderAccountTable(rows) {
    const t = $("#ins-account-table");
    if (!rows.length) return (t.innerHTML = `<tbody><tr><td class="muted">Belum ada konten terbit dalam periode ini.</td></tr></tbody>`);
    t.innerHTML = `<thead><tr><th>Akun</th><th class="num">Pengikut</th><th class="num">Konten</th><th class="num">Tayangan</th>
      <th class="num">Interaksi</th><th class="num">Rata-rata/konten</th><th class="num">Rasio</th></tr></thead>
      <tbody>${[...rows]
        .sort((a, b) => (b.avgInteractions ?? -1) - (a.avgInteractions ?? -1))
        .map(
          (r) => `<tr><td><div class="ins-chan">${badge(r.platform)}<span class="small">${esc(r.name)}</span></div></td>
            <td class="num">${r.followers === null ? '<span class="muted">—</span>' : `${full(r.followers)} ${delta(r.followersChange)}`}</td>
            ${numCell(r.posts)}${numCell(r.views || null)}${numCell(r.interactions)}${numCell(r.avgInteractions, avg)}${numCell(r.er, pct)}</tr>`,
        )
        .join("")}</tbody>`;
  }

  function renderTeam(rows) {
    groupBars($("#viz-team"), rows, "Belum ada publikasi dalam periode ini.");
    const t = $("#ins-team-table");
    if (!rows.length) return (t.innerHTML = "");
    t.innerHTML = `<thead><tr><th>Pembuat</th><th class="num">Publikasi</th><th class="num">Kanal</th><th class="num">Terbaca</th>
      <th class="num">Interaksi</th><th class="num">Rata-rata/konten</th><th class="num">Rasio</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr><td><b>${esc(r.name)}</b></td>${numCell(r.posts)}${numCell(r.platforms)}${numCell(r.tracked)}${numCell(
            r.interactions,
          )}${numCell(r.avgInteractions, avg)}${numCell(r.er, pct)}</tr>`,
        )
        .join("")}</tbody>`;
  }

  // ---------------------------------------------------------------- manfaat data bagi pemilik
  function renderValue(d) {
    const best = [...d.platforms]
      .map((r) => ({ p: r.platform, a: r.tracked ? (r.likes + r.comments + r.shares + r.saves) / r.tracked : 0 }))
      .sort((a, b) => b.a - a.a)[0];
    const rel = d.reliability.reduce((a, r) => ({ ok: a.ok + r.published, bad: a.bad + r.failed }), { ok: 0, bad: 0 });
    const followers = d.kpi.followers.value;
    const items = [
      ["layers", "Prioritas kanal & alokasi anggaran",
        "Tahu platform mana yang paling banyak menghasilkan tayangan dan interaksi per konten, sehingga waktu tim dan anggaran iklan diarahkan ke kanal yang benar-benar bekerja.",
        best?.a ? `Saat ini: ${PLATFORM_LABEL[best.p] ?? best.p} memimpin rata-rata interaksi per konten.` : "Akan terlihat setelah konten mulai mendapat interaksi.", "channels"],
      ["clock", "Jadwal terbit yang optimal",
        "Peta waktu terbit menunjukkan hari dan jam yang menghasilkan interaksi tertinggi. Jadwal otomatis bisa diatur ke jam tersebut agar setiap konten mendapat jangkauan maksimal.",
        "Lihat peta Waktu terbit terbaik di tab Konten.", "content"],
      ["image", "Format & gaya konten yang disukai audiens",
        "Perbandingan video, gambar, carousel, dan teks serta panjang caption membantu tim kreatif memproduksi lebih banyak jenis konten yang terbukti berhasil dan mengurangi yang tidak.",
        "Lihat grafik Format konten dan Panjang caption.", "content"],
      ["userPlus", "Pertumbuhan merek",
        "Jumlah pengikut yang dicatat berkala memperlihatkan apakah merek tumbuh, stagnan, atau turun, dan bisa dikaitkan dengan kampanye atau konten tertentu.",
        followers ? `Total pengikut tercatat: ${full(followers)}.` : "Pengikut tercatat untuk Instagram, X, dan Threads.", "channels"],
      ["userCheck", "Evaluasi kinerja tim",
        "Setiap publikasi tercatat siapa pembuatnya. Pemilik perusahaan bisa melihat produktivitas (jumlah konten) sekaligus kualitas (interaksi rata-rata) tiap anggota tim secara objektif.",
        "Lihat tab Tim.", "team"],
      ["checkCircle", "Keandalan operasional & risiko",
        "Tingkat berhasil unggah per platform dan penyebab kegagalan terbanyak membantu mendeteksi masalah lebih awal, misalnya sesi login kedaluwarsa atau akun yang dibatasi platform.",
        rel.ok + rel.bad ? `Periode ini: ${full(rel.ok)} berhasil, ${full(rel.bad)} gagal.` : "Belum ada publikasi dalam periode ini.", "channels"],
      ["trophy", "Pelajaran dari konten terbaik",
        "Daftar konten teratas menunjukkan topik, judul, dan visual yang paling menarik audiens, menjadi acuan untuk ide konten berikutnya dan materi promosi berbayar.",
        d.posts[0]?.metricsAt ? `Teratas saat ini: “${d.posts[0].title}”.` : "Akan terisi setelah angka konten terbaca.", "content"],
      ["upload", "Laporan berkala untuk manajemen & klien",
        "Semua angka bisa diunduh sebagai CSV dan dibuka di Excel atau Google Sheets untuk laporan mingguan/bulanan, presentasi ke direksi, atau bukti kinerja ke klien dan sponsor.",
        "Gunakan tombol Unduh CSV di tab Konten.", "content"],
    ];
    $("#ins-value").innerHTML = items
      .map(
        ([icon, title, body, now, tab]) => `<article class="value-card">
        <i class="value-ic">${Icon(icon)}</i>
        <b>${esc(title)}</b>
        <p>${esc(body)}</p>
        <p class="value-now small">${esc(now)}</p>
        <button type="button" class="link-btn small" data-goto-tab="${tab}">Lihat datanya ${Icon("arrowRight")}</button>
      </article>`,
      )
      .join("") +
      `<div class="value-note small muted">${Icon("lock")}<span>Semua data diambil dengan membaca halaman akun Anda sendiri (tanpa menyukai, berkomentar, atau memposting).
        Angka adalah perkiraan dari yang ditampilkan platform dan bisa berbeda sedikit dari dasbor resmi tiap platform.</span></div>`;
  }

  // ---------------------------------------------------------------- CSV
  // Excel memakai pemisah daftar sesuai pengaturan wilayah Windows: di Indonesia ";" (desimal ","),
  // di AS "," (desimal "."). Pemisah ditebak dari format desimal browser agar kolom langsung terpisah.
  function downloadCsv() {
    if (!data) return;
    const decimal = (1.5).toLocaleString().includes(",") ? "," : ".";
    const SEP = decimal === "," ? ";" : ",";
    const cell = (v) => {
      if (v === null || v === undefined) return "";
      let s = String(v).replace(/\r?\n+/g, " ").trim();
      if (/^[=+\-@\t]/.test(s)) s = "'" + s; // cegah teks dibaca sebagai rumus
      return s.includes(SEP) || /["\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const num = (v) => (v === null || v === undefined ? "" : String(v));
    const pad = (n) => String(n).padStart(2, "0");
    const date = (iso) => {
      const d = new Date(iso);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const ratio = (r) => (r === null || r === undefined ? "" : `${(r * 100).toFixed(2).replace(".", decimal)}%`);
    // Tautan dibuat bisa diklik di Excel; argumen rumus memakai pemisah yang sama dengan kolom
    const link = (url) => (url ? `=HYPERLINK("${url.replace(/"/g, "")}"${SEP}"${url.replace(/"/g, "")}")` : "");

    const head = ["No", "Judul konten", "Platform", "Akun", "Dibuat oleh", "Tanggal terbit", "Tayangan", "Suka",
      "Komentar", "Dibagikan", "Disimpan", "Total interaksi", "Rasio interaksi", "Status data", "Tautan"];
    const rows = data.posts.map((p, i) => [
      i + 1,
      cell(p.title),
      cell(PLATFORM_LABEL[p.platform] ?? p.platform),
      cell(p.account),
      cell(p.creator ?? "Tidak tercatat"),
      date(p.publishedAt),
      num(p.views), num(p.likes), num(p.comments), num(p.shares), num(p.saves), num(p.interactions),
      ratio(p.er),
      p.metricsAt ? "Terbaca" : "Belum terbaca",
      link(p.url),
    ]);
    const csv = "\ufeff" + [head.map(cell), ...rows].map((r) => r.join(SEP)).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const now = new Date();
    a.download = `insight-konten_${data.range.days}-hari_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
    toast(`${rows.length} konten diunduh sebagai CSV`);
  }

  // ---------------------------------------------------------------- animasi masuk grafik
  // Hanya saat data dimuat / tab dibuka, tidak saat gambar ulang karena ukuran jendela berubah.
  const M = () => window.Motion;
  function animateCharts(root) {
    const mo = M();
    if (!mo || mo.reduced || !root) return;
    const E = mo.EASE_ENTER;
    root.querySelectorAll(".viz-line, .spark-line").forEach((path) => {
      const len = path.getTotalLength?.() || 0;
      if (!len) return;
      path.animate([{ strokeDasharray: len, strokeDashoffset: len }, { strokeDasharray: len, strokeDashoffset: 0 }], {
        duration: 900, easing: mo.EASE_STD,
      });
    });
    root.querySelectorAll(".viz-area").forEach((n) => mo.play(n, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 350, easing: "linear" }));
    root.querySelectorAll(".viz-dot:not([visibility]), .viz-value, .spark-dot").forEach((n) =>
      mo.play(n, [{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 800, easing: "linear" }),
    );
    // kolom tumbuh dari garis dasar, berurutan dari kiri
    root.querySelectorAll(".viz-svg").forEach((svg) => {
      const bars = svg.querySelectorAll(".viz-bar");
      bars.forEach((b, i) => {
        b.style.transformBox = "fill-box";
        b.style.transformOrigin = "50% 100%";
        mo.play(b, [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { duration: 520, delay: Math.min(i * 14, 380) });
      });
    });
    // batang mendatar & segmen keandalan memanjang dari kiri (clip-path menjaga sudut membulat tetap rapi)
    root.querySelectorAll(".hbar-fill, .rel-track").forEach((n, i) =>
      mo.play(n, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 700, delay: 80 + i * 55 }),
    );
    // peta panas: sel muncul menyapu diagonal
    root.querySelectorAll(".heat").forEach((heat) => {
      heat.querySelectorAll(".heat-c").forEach((c, i) => {
        const d = Math.floor(i / 8) + (i % 8);
        mo.play(c, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: d * 22 });
      });
    });
  }

  function animateKpis() {
    const mo = M();
    if (!mo) return;
    const fmt = { compact: (v) => compact(Math.round(v)), full: (v) => full(Math.round(v)), pct: (v) => pct(v) };
    document.querySelectorAll("#ins-kpis [data-count]").forEach((b) => {
      const f = fmt[b.dataset.fmt] ?? fmt.full;
      const to = Number(b.dataset.count);
      mo.countUp(b, to, (v, done) => (done ? f(to) : f(v)));
    });
  }

  const visiblePanel = () => document.querySelector("[data-ins-panel]:not(.hidden)");

  // ---------------------------------------------------------------- tab
  let activeTab = "summary";
  const TAB_ORDER = ["summary", "content", "channels", "team", "value"];
  function setTab(name) {
    if (name === activeTab) return;
    const dir = TAB_ORDER.indexOf(name) > TAB_ORDER.indexOf(activeTab) ? 1 : -1;
    activeTab = name;
    document.querySelectorAll("[data-ins-tab]").forEach((b) => {
      const on = b.dataset.insTab === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    document.querySelectorAll("[data-ins-panel]").forEach((p) => p.classList.toggle("hidden", p.dataset.insPanel !== name));
    hideTip();
    render(); // grafik digambar ulang sesuai lebar panel yang kini terlihat
    // Shared axis (Material): panel baru meluncur masuk dari arah tab yang dituju
    const panel = visiblePanel();
    M()?.play(panel, [{ opacity: 0, transform: `translateX(${dir * 28}px)` }, { opacity: 1, transform: "none" }], { duration: 340 });
    M()?.reveal(panel, undefined, { force: true });
    animateCharts(panel);
    const btn = document.querySelector(`[data-ins-tab="${name}"]`);
    if (!M()?.reduced) btn?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }

  // ---------------------------------------------------------------- status pengambilan
  function syncText(c) {
    if (c.running) return `Mengambil data ${c.done}/${c.total}${c.current ? ` · ${esc(c.current)}` : ""}…`;
    const last = c.finishedAt ? `Terakhir diperbarui ${esc(timeAgo(c.finishedAt))}` : "Belum pernah diperbarui";
    return c.intervalMin > 0 ? `${last} · otomatis tiap ${c.intervalMin >= 60 ? `${c.intervalMin / 60} jam` : `${c.intervalMin} menit`}` : last;
  }

  function setSync(c) {
    $("#ins-sync").innerHTML = syncText(c);
    const btn = $("#ins-refresh");
    btn.disabled = c.running;
    btn.classList.toggle("loading", c.running);
  }

  function poll() {
    if (polling) return;
    polling = setInterval(async () => {
      const c = await api("/insights/status").catch(() => null);
      if (!c) return;
      setSync(c);
      if (!c.running) {
        clearInterval(polling);
        polling = null;
        if (currentView() === "insights") load();
      }
    }, 2500);
  }

  // ---------------------------------------------------------------- muat & gambar
  function render() {
    if (!data) return;
    const d = data;
    renderKpis(d);
    const views = d.series.reduce((a, s) => a + s.views, 0);
    $("#ins-views-sub").textContent = `${full(views)} tayangan baru dalam ${d.range.days} hari`;
    if (d.series.some((s) => s.views)) lineChart($("#viz-views"), d.series);
    else $("#viz-views").innerHTML = `<p class="muted small ins-empty">Belum ada pertambahan tayangan yang tercatat dalam periode ini. Grafik terisi setelah data diambil beberapa kali.</p>`;
    $("#legend-inter").innerHTML = SERIES.map(([, l], i) => `<span><i class="sw s${i + 1}"></i>${l}</span>`).join("");
    if (d.series.some((s) => s.interactions)) stackedColumns($("#viz-inter"), d.series);
    else $("#viz-inter").innerHTML = `<p class="muted small ins-empty">Belum ada pertambahan interaksi dalam periode ini.</p>`;
    platformBars($("#viz-platform"), d.platforms);
    heatmap($("#viz-heat"), d.heat);
    renderFollowers(d.followers);
    renderTop(d.posts);
    renderDaily(d.series);
    renderFindings(d.findings ?? []);
    groupBars($("#viz-format"), d.formats ?? [], "Belum ada konten terbit dalam periode ini.");
    groupBars($("#viz-caption"), d.captions ?? [], "Belum ada konten terbit dalam periode ini.");
    const cad = d.cadence ?? [];
    const cadTotal = cad.reduce((a, c) => a + c.posts, 0);
    $("#ins-cadence-sub").textContent = cad.length ? `${full(cadTotal)} konten · rata-rata ${avg(cadTotal / Math.max(1, cad.length / 7))} per minggu` : "";
    if (cadTotal) columns($("#viz-cadence"), cad, "posts", "Konten terbit");
    else $("#viz-cadence").innerHTML = `<p class="muted small ins-empty">Belum ada konten terbit dalam periode ini.</p>`;
    renderPlatformTable(d.platforms);
    renderAccountTable(d.accounts ?? []);
    reliabilityBars($("#viz-reliability"), d.reliability ?? []);
    renderTeam(d.team ?? []);
    renderValue({ ...d, reliability: d.reliability ?? [] });

    const errors = d.followers.filter((f) => f.metricsError);
    const cov = d.coverage;
    $("#ins-notice").innerHTML = [
      cov.published > cov.tracked
        ? `<div class="ins-note">${full(cov.tracked)} dari ${full(cov.published)} konten dalam periode ini sudah terbaca angkanya. Postingan dicari di halaman profil
           tiap akun (postingan terbaru); konten yang belum ditemukan akan dicoba lagi pada pengambilan berikutnya.</div>`
        : "",
      errors.length
        ? `<div class="ins-note warn">${errors.length} akun gagal dibaca: ${errors.map((e) => esc(`${PLATFORM_LABEL[e.platform]} · ${e.name}`)).join(", ")}. Lihat bagian Pengikut akun.</div>`
        : "",
    ].join("");
    setSync(d.collector);
    if (d.collector.running) poll();
  }

  async function load() {
    const days = document.querySelector('input[name="ins-days"]:checked').value;
    const params = new URLSearchParams({ days, platform: $("#ins-platform").value, accountId: $("#ins-account").value });
    try {
      const first = !data;
      data = await api(`/insights?${params}`);
      render();
      animateKpis();
      animateCharts(visiblePanel());
      if (!first) M()?.reveal(visiblePanel(), ".finding, .value-card", { force: true });
    } catch (err) {
      toast("Gagal memuat insight: " + err.message, true);
    }
  }

  function fillFilters() {
    const pSel = $("#ins-platform");
    if (pSel.options.length === 1)
      for (const p of PLATFORMS) pSel.add(new Option(PLATFORM_LABEL[p], p));
    const aSel = $("#ins-account");
    const keep = aSel.value;
    const list = state.accounts.filter((a) => !pSel.value || a.platform === pSel.value);
    aSel.innerHTML = `<option value="">Semua akun</option>${list
      .map((a) => `<option value="${esc(a.id)}">${esc(`${PLATFORM_LABEL[a.platform]} · ${a.name}`)}</option>`)
      .join("")}`;
    aSel.value = list.some((a) => a.id === keep) ? keep : "";
  }

  window.loadInsights = async () => {
    if (!state.accounts.length) await loadAccounts().catch(() => {});
    fillFilters();
    load();
  };

  document.querySelectorAll('input[name="ins-days"]').forEach((r) => r.addEventListener("change", load));
  $("#ins-platform").addEventListener("change", () => {
    fillFilters();
    load();
  });
  $("#ins-account").addEventListener("change", load);
  document.querySelectorAll("[data-ins-tab]").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.insTab)));
  window.Motion?.tabInk(document.querySelector(".ins-tabs"));
  $("#ins-csv").addEventListener("click", downloadCsv);
  $("#ins-value").addEventListener("click", (e) => {
    const b = e.target.closest("[data-goto-tab]");
    if (b) setTab(b.dataset.gotoTab);
  });
  $("#ins-refresh").addEventListener("click", async () => {
    try {
      await api("/insights/refresh", { method: "POST" });
      toast("Mengambil data insight dari setiap akun di latar belakang…");
      setSync({ running: true, done: 0, total: 0, current: null });
      poll();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // Gambar ulang grafik saat lebar berubah (sidebar diciutkan, jendela diubah ukurannya)
  let lastW = 0;
  new ResizeObserver(() => {
    const w = $("#view-insights").clientWidth;
    if (data && currentView() === "insights" && Math.abs(w - lastW) > 4) {
      lastW = w;
      render();
    }
  }).observe($("#view-insights"));
})();
