// Ruang Kendali: kantor pixel art top-down yang hidup mengikuti kerja sistem.
// Aset (lantai, dinding, perabot, karakter) dari Pixel Agents — github.com/pixel-agents-hq/pixel-agents
// (MIT, © Pablo De Lucca; karakter berbasis "Metro City" oleh JIK-A-4). Lisensi: /office/LICENSE-pixel-agents.txt
//
// Tampilan HD: dunia digambar tajam (tanpa smoothing) pada kelipatan bulat ukuran piksel, lalu diskalakan
// ke lebar kartu sesuai devicePixelRatio. Semua teks (label zona, papan meja, nama, gelembung, HUD) digambar
// langsung pada resolusi layar sehingga tidak buram. Data dari /api/overview via Office.update().

(() => {
  const canvas = document.getElementById("office");
  if (!canvas) return;
  const main = canvas.getContext("2d");

  // ---------- dunia ----------
  const T = 16; // ukuran ubin (px dunia)
  const COLS = 30;
  const ROWS = 17;
  const W = COLS * T;
  const H = (ROWS - 1) * T + 3; // baris dinding paling bawah cukup tampil sebagai garis tepi
  const HUD_TOP = 34; // px CSS
  const HUD_BOTTOM = 30;
  const ASSET = "office/";
  const FONT = '"Inter", "Segoe UI", system-ui, sans-serif';

  const PF_LABEL = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", x: "X", threads: "Threads" };
  const PF_COLOR = { instagram: "#e1306c", facebook: "#1877f2", tiktok: "#14b8a6", x: "#94a3b8", threads: "#8b5cf6" };

  // Jenis ubin: 0 dinding, 1..9 lantai (floor_{n-1}.png), 255 kosong
  const VOID = 255;
  const WALL = 0;
  const WOOD = 7;
  const LOUNGE = 1;
  const CHECK = 9;
  const TILE_COLOR = {
    [WALL]: { h: 214, s: 30, b: -100, c: -55 },
    [WOOD]: { h: 25, s: 48, b: -43, c: -88 },
    [LOUNGE]: { h: 209, s: 39, b: -25, c: -80 },
    [CHECK]: { h: 209, s: 0, b: -16, c: -8 },
    4: { h: 160, s: 22, b: -30, c: -70 }, // lantai pos keamanan
  };

  const grid = Array.from({ length: ROWS }, () => new Array(COLS).fill(VOID));
  const setRect = (c0, r0, c1, r1, v) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r][c] = v;
  };
  setRect(0, 1, COLS - 1, ROWS - 1, WALL);
  setRect(1, 2, 17, 15, WOOD); // ruang konten
  setRect(19, 2, 28, 8, LOUNGE); // lounge
  setRect(19, 10, 23, 15, CHECK); // pantry
  setRect(24, 10, 28, 15, 4); // pos keamanan
  setRect(18, 6, 18, 7, WOOD); // pintu ke lounge
  setRect(18, 12, 18, 13, WOOD); // pintu ke pantry
  setRect(22, 9, 23, 9, LOUNGE); // pintu lounge ↔ pantry

  // ---------- aset ----------
  const IMG = {};
  const FURN = [
    "BIN", "BOOKSHELF", "CACTUS", "CLOCK", "COFFEE", "COFFEE_TABLE", "CUSHIONED_BENCH", "DESK_FRONT", "DOUBLE_BOOKSHELF",
    "HANGING_PLANT", "LARGE_PAINTING", "LARGE_PLANT", "PC_FRONT_OFF", "PC_FRONT_ON_1", "PC_FRONT_ON_2", "PC_FRONT_ON_3",
    "PC_SIDE", "PLANT", "PLANT_2", "POT", "SMALL_PAINTING", "SMALL_PAINTING_2", "SMALL_TABLE_FRONT", "SOFA_BACK",
    "SOFA_FRONT", "SOFA_SIDE", "WHITEBOARD", "WOODEN_CHAIR_BACK", "CUSHIONED_CHAIR_BACK",
  ];
  const CAST = ["nadia", "bima", "sari", "yoga", "laras", "fajar", "hendra"];
  const loadImg = (src) =>
    new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = src;
    });
  function toCanvas(im) {
    const c = document.createElement("canvas");
    c.width = im.width;
    c.height = im.height;
    c.getContext("2d").drawImage(im, 0, 0);
    return c;
  }
  function hsl2rgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = h / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
    const m = l - c / 2;
    return [r + m, g + m, b + m].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))));
  }
  /** Mode "Colorize" Pixel Agents: piksel abu-abu → HSL tetap (kontras & kecerahan disesuaikan). */
  function colorize(im, { h, s, b, c }) {
    const cv = toCanvas(im);
    const x = cv.getContext("2d");
    const d = x.getImageData(0, 0, cv.width, cv.height);
    for (let i = 0; i < d.data.length; i += 4) {
      if (!d.data[i + 3]) continue;
      let l = (0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2]) / 255;
      if (c) l = 0.5 + (l - 0.5) * ((100 + c) / 100);
      if (b) l += b / 200;
      [d.data[i], d.data[i + 1], d.data[i + 2]] = hsl2rgb(h, s / 100, Math.max(0, Math.min(1, l)));
    }
    x.putImageData(d, 0, 0);
    return cv;
  }
  function tintRed(im) {
    const cv = toCanvas(im);
    const x = cv.getContext("2d");
    const d = x.getImageData(0, 0, cv.width, cv.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const l = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
      // layar (piksel terang kebiruan/kehijauan) menjadi merah
      if (d.data[i + 3] && (d.data[i + 1] > d.data[i] + 20 || d.data[i + 2] > d.data[i] + 20)) {
        d.data[i] = Math.min(255, 120 + l);
        d.data[i + 1] = 30;
        d.data[i + 2] = 40;
      }
    }
    x.putImageData(d, 0, 0);
    return cv;
  }
  function mirror(im) {
    const cv = document.createElement("canvas");
    cv.width = im.width;
    cv.height = im.height;
    const x = cv.getContext("2d");
    x.translate(im.width, 0);
    x.scale(-1, 1);
    x.drawImage(im, 0, 0);
    return cv;
  }

  let ready = false;
  const floorCv = {};
  const wallPieces = [];
  const sheets = {};
  async function loadAssets() {
    const [wall, ...rest] = await Promise.all([
      loadImg(`${ASSET}walls/wall_0.png`),
      ...[0, 3, 6, 8].map((n) => loadImg(`${ASSET}floors/floor_${n}.png`)),
    ]);
    const floors = { 1: rest[0], 4: rest[1], 7: rest[2], 9: rest[3] };
    for (const [k, im] of Object.entries(floors)) if (im) floorCv[k] = colorize(im, TILE_COLOR[k]);
    if (wall) {
      const wc = colorize(wall, TILE_COLOR[WALL]);
      for (let m = 0; m < 16; m++) {
        const p = document.createElement("canvas");
        p.width = 16;
        p.height = 32;
        p.getContext("2d").drawImage(wc, (m % 4) * 16, Math.floor(m / 4) * 32, 16, 32, 0, 0, 16, 32);
        wallPieces[m] = p;
      }
    }
    const furn = await Promise.all(FURN.map((f) => loadImg(`${ASSET}furniture/${f}.png`)));
    FURN.forEach((f, i) => furn[i] && (IMG[f] = furn[i]));
    if (IMG.SOFA_SIDE) IMG.SOFA_SIDE_L = mirror(IMG.SOFA_SIDE);
    if (IMG.PC_FRONT_ON_1) IMG.PC_ALERT = tintRed(IMG.PC_FRONT_ON_1);
    const chars = await Promise.all(CAST.map((n) => loadImg(`${ASSET}characters/${n}.png`)));
    CAST.forEach((n, i) => {
      if (!chars[i]) return;
      sheets[n] = { img: chars[i], left: mirror(chars[i]) };
    });
    ready = true;
    bgCache = null;
    start();
  }

  // ---------- tata letak perabot ----------
  // z: urutan gambar (sumbu y dunia). Perabot = dasar sprite; kursi/sofa sedikit di belakang yang duduk.
  const furniture = [];
  const blocked = new Set();
  const key = (c, r) => `${c},${r}`;
  function place(name, c, r, o = {}) {
    const item = { name, c, r, ...o };
    furniture.push(item);
    for (const [bc, br] of o.block ?? []) blocked.add(key(bc, br));
    return item;
  }
  const blockRect = (c0, r0, w, h) => {
    const out = [];
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) out.push([c, r]);
    return out;
  };

  // Ruang konten: 3 meja di baris atas, 2 di baris bawah; kursi di selatan meja (staf menghadap monitor)
  const DESKS = [
    { p: "instagram", c: 2, r: 3 },
    { p: "facebook", c: 7, r: 3 },
    { p: "tiktok", c: 12, r: 3 },
    { p: "x", c: 4, r: 9 },
    { p: "threads", c: 10, r: 9 },
  ];
  for (const d of DESKS) {
    d.seat = { c: d.c + 1, r: d.r + 2 };
    d.drop = { c: d.c + 2, r: d.r + 2 }; // kurir meletakkan berkas
    d.check = { c: d.c, r: d.r + 2 }; // petugas memeriksa
    d.stand = { c: d.c + 1, r: d.r + 3 }; // staf berdiri saat alarm
    place("DESK_FRONT", d.c, d.r, { block: blockRect(d.c, d.r, 3, 2), desk: d });
    d.pc = place("PC", d.c + 1, d.r, { desk: d, z: (d.r + 2) * T + 0.5 });
    place("CUSHIONED_BENCH", d.seat.c, d.seat.r, { z: d.seat.r * T + 1 });
  }
  const deskOf = (p) => DESKS.find((d) => d.p === p);

  // dekorasi dinding (baris 1)
  place("HANGING_PLANT", 1, 0, { z: 32.1 });
  place("DOUBLE_BOOKSHELF", 3, 0, { z: 32.1 });
  place("CLOCK", 6, 0, { z: 32.1 });
  place("WHITEBOARD", 9, 0, { z: 32.1 });
  place("SMALL_PAINTING", 12, 0, { z: 32.1 });
  place("DOUBLE_BOOKSHELF", 14, 0, { z: 32.1 });
  place("HANGING_PLANT", 17, 0, { z: 32.1 });
  place("LARGE_PAINTING", 23, 0, { z: 32.1 });
  place("SMALL_PAINTING", 20, 0, { z: 32.1 });
  place("SMALL_PAINTING_2", 26, 0, { z: 32.1 });

  // meja antrean (kiri bawah) + tanaman ruang konten
  const COUNTER = { c: 1, r: 13 };
  place("SMALL_TABLE_FRONT", COUNTER.c, COUNTER.r, { block: blockRect(1, 13, 2, 2), queue: true });
  const COURIER_HOME = { c: 3, r: 14 };
  place("LARGE_PLANT", 15, 13, { block: blockRect(15, 14, 2, 2) });
  place("PLANT", 17, 2, { block: [[17, 3]] });
  place("CACTUS", 1, 8, { block: [[1, 9]] });
  place("BIN", 8, 15, { block: [[8, 15]] });
  place("POT", 16, 8, { block: [[16, 8]] });

  // lounge
  place("PLANT", 19, 2, { block: [[19, 3]] });
  place("PLANT_2", 28, 2, { block: [[28, 3]] });
  place("SOFA_FRONT", 23, 4, { z: 4 * T + 1, block: blockRect(23, 4, 2, 1) });
  place("COFFEE_TABLE", 23, 5, { block: blockRect(23, 5, 2, 2) });
  place("COFFEE", 23.5, 5.4, { z: 7 * T + 0.5 });
  place("SOFA_BACK", 23, 7, { block: blockRect(23, 7, 2, 1) });
  place("SOFA_SIDE", 21, 5, { z: 5 * T + 1, block: blockRect(21, 5, 1, 2) });
  place("SOFA_SIDE_L", 26, 5, { z: 5 * T + 1, block: blockRect(26, 5, 1, 2) });
  place("LARGE_PLANT", 27, 6, { block: blockRect(27, 7, 2, 2) });
  const LOUNGE_SEATS = [
    { c: 21, r: 5, face: "right" },
    { c: 26, r: 6, face: "left" },
    { c: 23, r: 4, face: "down" },
    { c: 21, r: 6, face: "right" },
    { c: 24, r: 4, face: "down" },
  ];

  // pantry
  place("SMALL_TABLE_FRONT", 19, 10, { block: blockRect(19, 10, 2, 2) });
  place("COFFEE", 19.1, 10.45, { z: 12 * T + 0.5 });
  place("COFFEE", 20.1, 10.45, { z: 12 * T + 0.5 });
  place("PLANT_2", 23, 14, { block: [[23, 15]] });
  const COFFEE_SPOTS = [
    { c: 19, r: 12 },
    { c: 20, r: 12 },
  ];

  // pos keamanan
  const GUARD_DESK = { c: 25, r: 11 };
  place("DESK_FRONT", 25, 11, { block: blockRect(25, 11, 3, 2) });
  place("PC", 26, 11, { z: 13 * T + 0.5, guardPc: true });
  place("CUSHIONED_BENCH", 26, 13, { z: 13 * T + 1 });
  place("BOOKSHELF", 27, 9, { z: 10 * T + 0.1 });
  const GUARD_SEAT = { c: 26, r: 13 };
  const PATROL = [
    { c: 9, r: 7 },
    { c: 16, r: 6 },
    { c: 24, r: 3 },
    { c: 21, r: 13 },
    { c: 6, r: 12 },
  ];

  // label zona (koordinat dunia, di lantai)
  const ZONES = [
    { text: "RUANG KONTEN", c: 14.3, r: 7.55 },
    { text: "MEJA ANTREAN", c: 2, r: 15.45 },
    { text: "LOUNGE", c: 24, r: 2.1 },
    { text: "PANTRY", c: 21.5, r: 15.45 },
    { text: "POS KEAMANAN", c: 26.5, r: 15.45 },
  ];

  // ---------- jalur (BFS 4 arah pada ubin) ----------
  const walkable = (c, r) =>
    c >= 0 && r >= 0 && c < COLS && r < ROWS && grid[r][c] !== VOID && grid[r][c] !== WALL && !blocked.has(key(c, r));
  function findPath(from, to) {
    if (from.c === to.c && from.r === to.r) return [];
    const prev = new Map([[key(from.c, from.r), null]]);
    const q = [from];
    while (q.length) {
      const cur = q.shift();
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = { c: cur.c + dc, r: cur.r + dr };
        const k = key(n.c, n.r);
        if (prev.has(k)) continue;
        const isGoal = n.c === to.c && n.r === to.r;
        if (!isGoal && !walkable(n.c, n.r)) continue;
        prev.set(k, cur);
        if (isGoal) {
          const path = [];
          for (let p = n; p && !(p.c === from.c && p.r === from.r); p = prev.get(key(p.c, p.r))) path.unshift(p);
          return path;
        }
        q.push(n);
      }
    }
    return [];
  }

  // ---------- data dari server ----------
  let data = null;
  function deskState(p) {
    if (!data) return { hasAccount: true, problem: false, checking: false, working: false };
    const accs = data.accounts.filter((a) => a.platform === p);
    const work = data.working.find((w) => w.platform === p);
    return {
      hasAccount: accs.length > 0,
      problem: accs.length > 0 && accs.every((a) => ["expired", "error"].includes(a.sessionStatus)),
      checking: accs.some((a) => a.sessionStatus === "checking"),
      working: !!work,
      title: work?.title,
    };
  }

  // ---------- karakter ----------
  const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
  const rand = (a, b) => a + Math.random() * (b - a);
  const same = (a, b) => a && b && a.c === b.c && a.r === b.r;

  class Agent {
    constructor(o) {
      Object.assign(this, { speed: 3.2, path: [], pose: "stand", face: "down", phase: 0, timer: 0, task: null, bubble: null, carry: false }, o);
      this.tile = { ...o.home };
      this.x = this.tile.c * T + T / 2;
      this.y = this.tile.r * T + T / 2;
    }
    go(target) {
      const goal = this.path.length ? this.path[this.path.length - 1] : this.tile;
      if (same(goal, target)) return;
      this.path = findPath(this.tile, target);
      this.pose = "stand";
    }
    at(p) {
      return !this.path.length && same(this.tile, p);
    }
    say(text, kind = "info", secs = 2.6) {
      this.bubble = { text, kind, until: performance.now() + secs * 1000 };
    }
    hold(text, kind) {
      this.bubble = { text, kind, until: performance.now() + 400 };
    }
    move(dt) {
      if (!this.path.length) return;
      const n = this.path[0];
      const tx = n.c * T + T / 2;
      const ty = n.r * T + T / 2;
      const dx = tx - this.x;
      const dy = ty - this.y;
      const dist = Math.hypot(dx, dy);
      const sp = this.speed * T * dt;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) this.face = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
      if (dist <= sp) {
        this.x = tx;
        this.y = ty;
        this.tile = { c: n.c, r: n.r };
        this.path.shift();
      } else {
        this.x += (dx / dist) * sp;
        this.y += (dy / dist) * sp;
      }
      this.phase += dt;
    }
  }

  const STAFF = [
    { name: "Nadia", sheet: "nadia", p: "instagram" },
    { name: "Bima", sheet: "bima", p: "facebook" },
    { name: "Sari", sheet: "sari", p: "tiktok" },
    { name: "Yoga", sheet: "yoga", p: "x" },
    { name: "Laras", sheet: "laras", p: "threads" },
  ].map((s, i) => new Agent({ ...s, role: `Staf ${PF_LABEL[s.p]}`, idx: i, home: deskOf(s.p).seat, tag: PF_COLOR[s.p] }));
  const courier = new Agent({ name: "Fajar", sheet: "fajar", role: "Kurir antrean", speed: 3.8, home: COURIER_HOME, tag: "#f59e0b" });
  const guard = new Agent({ name: "Hendra", sheet: "hendra", role: "Petugas validasi sesi", speed: 2.8, home: GUARD_SEAT, tag: "#10b981" });
  const agents = [...STAFF, courier, guard];
  STAFF.forEach((a) => {
    a.pose = "desk";
    a.face = "up";
  });
  guard.pose = "read";
  guard.face = "up";

  const IDLE_LINES = ["Memantau kanal", "Cek komentar", "Menyusun draf", "Riset tren", "Rapikan jadwal"];

  function thinkStaff(a, dt) {
    const desk = deskOf(a.p);
    const st = deskState(a.p);
    const mode = st.working ? "work" : st.problem ? "alert" : !st.hasAccount ? "absent" : "idle";
    a.status = { work: "Sedang mengunggah", alert: "Sesi akun bermasalah", absent: "Belum ada akun", idle: "Siaga" }[mode];
    if (mode !== a.mode) {
      a.mode = mode;
      a.task = null;
      a.bubble = null;
    }
    if (a.path.length) return;

    const sitAt = (seat, face, pose) => {
      a.pose = pose;
      a.face = face;
    };
    if (mode === "work") {
      if (!a.at(desk.seat)) return a.go(desk.seat);
      sitAt(desk.seat, "up", "type");
      return a.hold(`Mengunggah: ${clip(st.title || "konten", 22)}`, "work");
    }
    if (mode === "alert") {
      if (!a.at(desk.stand)) return a.go(desk.stand);
      a.pose = "stand";
      a.face = "down";
      return a.hold("Sesi kedaluwarsa!", "alert");
    }
    if (mode === "absent") {
      const spot = LOUNGE_SEATS[a.idx];
      if (!a.at(spot)) return a.go(spot);
      sitAt(spot, spot.face, "sit");
      if (!a.bubble && Math.random() < dt * 0.12) a.say("Belum ada akun", "muted", 3);
      return;
    }

    // siaga: bergantian antara meja, rehat kopi, dan lounge
    if (!a.task) {
      a.task = "desk";
      a.timer = rand(6, 14);
    }
    const target = a.task === "desk" ? desk.seat : a.task === "coffee" ? COFFEE_SPOTS[a.idx % 2] : LOUNGE_SEATS[a.idx];
    if (!a.at(target)) return a.go(target);
    if (a.task === "desk") sitAt(target, "up", "desk");
    else if (a.task === "coffee") {
      a.pose = "stand";
      a.face = "up";
    } else sitAt(target, target.face, "sit");
    a.timer -= dt;
    if (!a.bubble && Math.random() < dt * 0.1)
      a.say(a.task === "desk" ? IDLE_LINES[Math.floor(Math.random() * IDLE_LINES.length)] : a.task === "coffee" ? "Rehat kopi" : "Ngobrol santai", a.task === "lounge" ? "chat" : "info", 2.6);
    if (a.timer <= 0) {
      // ruang yang sama hanya boleh dipakai satu orang
      const busy = (kind, i) => STAFF.some((s) => s !== a && s.task === kind && (kind === "coffee" ? s.idx % 2 === i % 2 : true));
      const r = Math.random();
      let next = a.task !== "desk" ? "desk" : r < 0.3 ? "coffee" : r < 0.55 ? "lounge" : "desk";
      if (next === "coffee" && busy("coffee", a.idx)) next = "desk";
      a.task = next;
      a.timer = next === "desk" ? rand(8, 16) : next === "coffee" ? rand(4, 6) : rand(6, 10);
    }
  }

  function thinkCourier(a, dt) {
    const queue = data?.queue ?? [];
    a.status = queue.length ? `Mengantar ${queue.length} berkas antrean` : "Antrean kosong";
    if (!queue.length) {
      a.carry = false;
      a.task = null;
      if (!a.at(COURIER_HOME)) return a.go(COURIER_HOME);
      a.pose = "stand";
      a.face = "left";
      if (!a.bubble && Math.random() < dt * 0.06) a.say("Antrean kosong", "muted", 2.5);
      return;
    }
    if (a.path.length) return;
    const item = queue[0];
    const desk = deskOf(item.platforms?.[0]) ?? DESKS[0];
    if (!a.task) a.task = "pickup";
    if (a.task === "pickup") {
      if (!a.at(COURIER_HOME)) return a.go(COURIER_HOME);
      a.face = "left";
      if (!a.timer) {
        a.timer = 1.3;
        a.say(`Ambil berkas (${queue.length})`, "queue", 1.3);
      }
      a.timer -= dt;
      if (a.timer <= 0) {
        a.timer = 0;
        a.carry = true;
        a.task = "deliver";
        a.say(clip(item.title || "Publikasi", 22), "queue", 3);
      }
    } else if (a.task === "deliver") {
      if (!a.at(desk.drop)) return a.go(desk.drop);
      a.face = "up";
      if (!a.timer) {
        a.timer = 1.5;
        const staff = STAFF.find((s) => s.p === desk.p);
        a.say(`Untuk ${staff.name}`, "queue", 1.5);
      }
      a.timer -= dt;
      if (a.timer <= 0) {
        a.timer = 0;
        a.carry = false;
        a.task = "pickup";
      }
    }
  }

  function thinkGuard(a, dt) {
    const problem = DESKS.find((d) => deskState(d.p).problem);
    const lastRun = data?.monitor?.lastRunAt ? new Date(data.monitor.lastRunAt).getTime() : 0;
    const checking = data && (data.accounts.some((x) => x.sessionStatus === "checking") || (lastRun && Date.now() - lastRun < 60_000));
    const mode = problem ? "alert" : checking ? "check" : "idle";
    a.status = { alert: `Menangani sesi ${problem ? PF_LABEL[problem.p] : ""}`, check: "Memvalidasi sesi akun", idle: "Berjaga di pos" }[mode];
    if (mode !== a.mode) {
      a.mode = mode;
      a.task = null;
      a.timer = 0;
      a.bubble = null;
    }
    if (a.path.length) return;

    if (mode === "alert") {
      if (!a.at(problem.check)) return a.go(problem.check);
      a.pose = "stand";
      a.face = "up";
      return a.hold(`Sesi ${PF_LABEL[problem.p]} bermasalah`, "alert");
    }
    if (mode === "check") {
      const list = DESKS.filter((d) => deskState(d.p).hasAccount);
      if (!list.length) return;
      a.task ??= 0;
      const d = list[a.task % list.length];
      if (!a.at(d.check)) return a.go(d.check);
      a.pose = "stand";
      a.face = "up";
      if (!a.timer) {
        a.timer = 2.4;
        a.say(`Validasi ${PF_LABEL[d.p]}`, "check", 2.4);
      }
      a.timer -= dt;
      if (a.timer <= 0) {
        a.timer = 0;
        a.task++;
      }
      return;
    }
    a.task ??= { kind: "post", left: rand(10, 18) };
    if (a.task.kind === "post") {
      if (!a.at(GUARD_SEAT)) return a.go(GUARD_SEAT);
      a.pose = "read";
      a.face = "up";
      a.task.left -= dt;
      if (!a.bubble && Math.random() < dt * 0.04) a.say("Pos keamanan aman", "check", 2.5);
      if (a.task.left <= 0) a.task = { kind: "patrol", stop: 0, wait: 0 };
    } else {
      const p = PATROL[a.task.stop];
      if (!p) return (a.task = { kind: "post", left: rand(12, 20) });
      if (!a.at(p)) return a.go(p);
      a.pose = "stand";
      a.task.wait += dt;
      if (a.task.wait > 1.2) {
        a.task.wait = 0;
        a.task.stop++;
      }
    }
  }

  // ---------- gambar sprite ----------
  const ROW = { down: 0, up: 1, right: 2, left: 2 };
  const SIT_OFFSET = 6;
  function charFrame(a, t) {
    if (a.path.length) return [0, 1, 2, 1][Math.floor(a.phase * 8) % 4];
    if (a.pose === "type") return 3 + (Math.floor(t / 180) % 2);
    if (a.pose === "read") return 5 + (Math.floor(t / 900) % 2);
    if (a.pose === "desk" || a.pose === "sit") return 7;
    return 1;
  }
  const seated = (a) => !a.path.length && (a.pose === "type" || a.pose === "read" || a.pose === "desk" || a.pose === "sit");

  function drawAgent(g, a, t) {
    const sh = sheets[a.sheet];
    if (!sh) return;
    const f = charFrame(a, t);
    const row = ROW[a.face];
    const left = a.face === "left";
    const sx = left ? (7 - f) * 16 : f * 16;
    const oy = seated(a) ? SIT_OFFSET : 0;
    const dx = Math.round(a.x - 8);
    const dy = Math.round(a.y - 32 + oy);
    a.box = { x: dx, y: dy, w: 16, h: 32 };
    // bayangan
    if (!seated(a)) {
      g.fillStyle = "rgba(0,0,0,.22)";
      g.beginPath();
      g.ellipse(a.x, a.y + 0.5, 5, 1.8, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (a.hover) {
      // garis tepi sorotan
      g.save();
      g.globalAlpha = 0.9;
      for (const [ox, oyy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        g.filter = "brightness(0) invert(1)";
        g.drawImage(left ? sh.left : sh.img, sx, row * 32, 16, 32, dx + ox, dy + oyy, 16, 32);
      }
      g.restore();
    }
    g.drawImage(left ? sh.left : sh.img, sx, row * 32, 16, 32, dx, dy, 16, 32);
    if (a.carry) {
      // berkas di tangan
      const bx = Math.round(a.x - 4);
      const by = Math.round(a.y - 14);
      g.fillStyle = "#f8fafc";
      g.fillRect(bx, by, 8, 6);
      g.fillStyle = "#cbd5e1";
      g.fillRect(bx, by, 8, 1);
      g.fillStyle = "#94a3b8";
      g.fillRect(bx + 2, by + 2, 4, 1);
      g.fillRect(bx + 2, by + 4, 3, 1);
    }
  }

  function wallMask(c, r) {
    const isW = (cc, rr) => rr >= 0 && cc >= 0 && rr < ROWS && cc < COLS && grid[rr][cc] === WALL;
    return (isW(c, r - 1) ? 1 : 0) | (isW(c + 1, r) ? 2 : 0) | (isW(c, r + 1) ? 4 : 0) | (isW(c - 1, r) ? 8 : 0);
  }

  function drawFurniture(g, it, t) {
    let img = IMG[it.name];
    if (it.name === "PC") {
      if (it.guardPc) img = IMG[`PC_FRONT_ON_${1 + (Math.floor(t / 500) % 3)}`];
      else {
        const st = deskState(it.desk.p);
        if (!st.hasAccount) img = IMG.PC_FRONT_OFF;
        else if (st.problem) img = Math.floor(t / 400) % 2 ? IMG.PC_ALERT : IMG.PC_FRONT_OFF;
        else if (st.working) img = IMG[`PC_FRONT_ON_${1 + (Math.floor(t / 220) % 3)}`];
        else img = IMG.PC_FRONT_ON_1;
      }
    }
    if (!img) return;
    g.drawImage(img, it.c * T, it.r * T);
    if (it.desk && it.name === "DESK_FRONT") {
      // strip warna platform di tepi depan meja
      const st = deskState(it.desk.p);
      g.fillStyle = st.hasAccount ? PF_COLOR[it.desk.p] : "#64748b";
      g.fillRect(it.c * T + 3, it.r * T + 22, 42, 2);
    }
    if (it.queue) {
      const n = Math.min(data?.queue?.length ?? 0, 12);
      for (let i = 0; i < n; i++) {
        const x = it.c * T + 5 + Math.floor(i / 6) * 12;
        const y = it.r * T + 13 - (i % 6) * 2;
        g.fillStyle = i % 2 ? "#e2e8f0" : "#f8fafc";
        g.fillRect(x, y, 10, 2);
        g.fillStyle = "#94a3b8";
        g.fillRect(x, y + 2, 10, 1);
      }
    }
  }

  // ---------- latar statis ----------
  let bgCache = null;
  function buildBackground() {
    bgCache = document.createElement("canvas");
    bgCache.width = W;
    bgCache.height = H;
    const g = bgCache.getContext("2d");
    g.fillStyle = "#0b1324";
    g.fillRect(0, 0, W, H);
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const v = grid[r][c];
        if (v === VOID || v === WALL) continue;
        const fc = floorCv[v];
        if (fc) g.drawImage(fc, c * T, r * T);
        else {
          g.fillStyle = "#334155";
          g.fillRect(c * T, r * T, T, T);
        }
      }
  }

  // ---------- skala HD ----------
  let dpr = 1;
  let devW = 0;
  let scale = 1; // px perangkat per px dunia
  let top = 0;
  let k = 2; // faktor pembesaran bulat untuk kanvas dunia (tajam)
  let U = 1; // skala teks (px perangkat per px CSS, disesuaikan lebar kanvas)
  let compact = false; // layar sempit: label nama & zona disembunyikan
  const world = document.createElement("canvas");
  const wctx = world.getContext("2d");
  function resize() {
    const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 640;
    dpr = Math.min(3, window.devicePixelRatio || 1);
    devW = Math.round(cssW * dpr);
    scale = devW / W;
    const cssScale = cssW / W;
    U = dpr * Math.max(0.62, Math.min(1.15, cssScale / 2.15));
    compact = cssScale < 1.25;
    top = Math.round(HUD_TOP * U);
    const devH = top + Math.round(H * scale) + Math.round(HUD_BOTTOM * U);
    if (canvas.width !== devW || canvas.height !== devH) {
      canvas.width = devW;
      canvas.height = devH;
    }
    canvas.style.height = `${devH / dpr}px`;
    k = Math.max(2, Math.ceil(scale));
    world.width = W * k;
    world.height = H * k;
  }
  new ResizeObserver(() => {
    resize();
    start();
  }).observe(canvas.parentElement || canvas);
  window.addEventListener("resize", resize);
  resize();

  const wx = (x) => x * scale;
  const wy = (y) => top + y * scale;

  // ---------- teks HD ----------
  function font(px, weight = 600) {
    main.font = `${weight} ${Math.round(px * U)}px ${FONT}`;
  }
  /** Potong teks agar muat dalam lebar tertentu (px perangkat). */
  function fit(text, maxW) {
    if (main.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && main.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t + "…";
  }
  function pill(x, y, w, h, r, fill) {
    main.fillStyle = fill;
    main.beginPath();
    main.roundRect(x, y, w, h, r);
    main.fill();
  }
  const BUBBLE = {
    work: ["#dbeafe", "#1e3a8a"],
    alert: ["#dc2626", "#ffffff"],
    info: ["#ffffff", "#0f172a"],
    chat: ["#ffffff", "#0f172a"],
    muted: ["#334155", "#e2e8f0"],
    queue: ["#fef3c7", "#92400e"],
    check: ["#d1fae5", "#065f46"],
  };
  function drawBubble(cx, by, msg, kind, placed) {
    const [bg, fg] = BUBBLE[kind] ?? BUBBLE.info;
    font(11.5, 600);
    const padX = 7 * U;
    const h = 20 * U;
    const w = Math.ceil(main.measureText(msg).width) + padX * 2;
    let x = Math.max(4 * U, Math.min(devW - w - 4 * U, Math.round(cx - w / 2)));
    let y = Math.round(by - h - 6 * U);
    const hit = (r) => x < r.x + r.w + 3 && x + w + 3 > r.x && y < r.y + r.h + 3 && y + h + 3 > r.y;
    for (let i = 0; i < 6 && placed.some(hit); i++) y = Math.min(...placed.filter(hit).map((r) => r.y)) - h - 4 * U;
    y = Math.max(top + 2 * U, y);
    placed.push({ x, y, w, h });
    main.save();
    main.shadowColor = "rgba(0,0,0,.35)";
    main.shadowBlur = 6 * U;
    main.shadowOffsetY = 2 * U;
    pill(x, y, w, h, 7 * U, bg);
    main.restore();
    // ekor
    const tx = Math.max(x + 8 * U, Math.min(x + w - 8 * U, cx));
    main.fillStyle = bg;
    main.beginPath();
    main.moveTo(tx - 5 * U, y + h - 1);
    main.lineTo(tx + 5 * U, y + h - 1);
    main.lineTo(tx, Math.min(by - 1 * U, y + h + 6 * U));
    main.closePath();
    main.fill();
    main.fillStyle = fg;
    main.textAlign = "left";
    main.textBaseline = "middle";
    main.fillText(msg, x + padX, y + h / 2 + 0.5 * U);
  }
  function drawNameTag(a, tags) {
    const cx = wx(a.x);
    let y = wy(a.y + (seated(a) ? SIT_OFFSET : 0)) + 3 * U;
    font(10.5, 600);
    const tw = main.measureText(a.name).width;
    const w = tw + 20 * U;
    const h = 16 * U;
    const x = Math.round(cx - w / 2);
    // dua karakter berdekatan: label berikutnya turun satu baris agar tidak bertumpuk
    const hit = (r) => x < r.x + r.w + 2 * U && x + w + 2 * U > r.x && y < r.y + r.h + 2 * U && y + h + 2 * U > r.y;
    for (let i = 0; i < 4 && tags.some(hit); i++) y = Math.max(...tags.filter(hit).map((r) => r.y + r.h)) + 2 * U;
    tags.push({ x, y, w, h });
    pill(x, y, w, h, 8 * U, "rgba(15,23,42,.86)");
    main.fillStyle = a.tag;
    main.beginPath();
    main.arc(x + 8 * U, y + h / 2, 3 * U, 0, Math.PI * 2);
    main.fill();
    main.fillStyle = "#f1f5f9";
    main.textAlign = "left";
    main.textBaseline = "middle";
    main.fillText(a.name, x + 14 * U, y + h / 2 + 0.5 * U);
  }
  const plates = [];
  const lightBg = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  };
  function drawDeskPlate(d) {
    const st = deskState(d.p);
    const label = PF_LABEL[d.p] + (st.hasAccount ? "" : " · kosong");
    const cx = wx(d.c * T + 24);
    const y = wy(d.r * T - 14);
    font(11, 700);
    const w = main.measureText(label).width + 22 * U;
    const h = 18 * U;
    const x = Math.round(cx - w / 2);
    main.save();
    main.shadowColor = "rgba(0,0,0,.3)";
    main.shadowBlur = 4 * U;
    const bg = st.hasAccount ? PF_COLOR[d.p] : "#475569";
    pill(x, y - h / 2, w, h, 9 * U, bg);
    main.restore();
    plates.push({ x, y: y - h / 2, w, h });
    const dark = lightBg(bg);
    // titik status
    const dot = st.problem ? "#dc2626" : st.working ? "#16a34a" : dark ? "rgba(15,23,42,.55)" : "rgba(255,255,255,.7)";
    main.fillStyle = dot;
    main.beginPath();
    main.arc(x + 9 * U, y, 3 * U, 0, Math.PI * 2);
    main.fill();
    main.fillStyle = dark ? "#0f172a" : "#fff";
    main.textAlign = "left";
    main.textBaseline = "middle";
    main.fillText(label, x + 15 * U, y + 0.5 * U);
  }
  function drawZone(z) {
    font(9.5, 700);
    const label = z.text;
    main.letterSpacing = `${1 * U}px`;
    const w = main.measureText(label).width + 14 * U;
    const h = 16 * U;
    const x = Math.round(wx(z.c * T) - w / 2);
    const y = Math.round(wy(z.r * T) - h / 2);
    pill(x, y, w, h, 4 * U, "rgba(11,19,36,.55)");
    main.fillStyle = "rgba(241,245,249,.92)";
    main.textAlign = "center";
    main.textBaseline = "middle";
    main.fillText(label, x + w / 2, y + h / 2 + 0.5 * U);
    main.letterSpacing = "0px";
  }
  // ---------- HUD ----------
  function drawHud(now, t, problems) {
    const bandTop = top;
    main.fillStyle = "#0b1324";
    main.fillRect(0, 0, devW, bandTop);
    const live = Math.floor(t / 700) % 2;
    main.fillStyle = problems ? "#ef4444" : "#22c55e";
    main.globalAlpha = live ? 1 : 0.35;
    main.beginPath();
    main.arc(14 * U, bandTop / 2, 4 * U, 0, Math.PI * 2);
    main.fill();
    main.globalAlpha = 1;
    font(12, 700);
    main.fillStyle = "#e2e8f0";
    main.textAlign = "left";
    main.textBaseline = "middle";
    main.fillText("RUANG KENDALI · LANGSUNG", 26 * U, bandTop / 2);
    font(12, 600);
    main.textAlign = "right";
    main.fillText(now.toLocaleTimeString("id-ID"), devW - 12 * U, bandTop / 2);

    const by = top + Math.round(H * scale);
    main.fillStyle = "#0b1324";
    main.fillRect(0, by, devW, canvas.height - by);
    const status = !data
      ? "Memuat data operasional…"
      : [
          data.working.length ? `${data.working.length} unggahan berjalan` : "Tidak ada unggahan berjalan",
          `antrean ${data.queue.length}`,
          `terbit hari ini ${data.today.published}`,
          problems ? `${problems} sesi bermasalah` : "seluruh sesi sehat",
          data.dryRun ? "mode uji" : null,
        ]
          .filter(Boolean)
          .join("   ·   ");
    font(11.5, 600);
    main.fillStyle = problems ? "#fca5a5" : "#a5f3fc";
    main.textAlign = "left";
    main.fillText(fit(status, devW - 24 * U), 12 * U, by + (canvas.height - by) / 2);
  }

  function drawTooltip(a) {
    const lines = [a.name, a.role, a.status || ""].filter(Boolean);
    font(11, 600);
    const w = Math.max(...lines.map((l, i) => (font(i ? 11 : 12, i ? 500 : 700), main.measureText(l).width))) + 20 * U;
    const lh = 16 * U;
    const h = lines.length * lh + 10 * U;
    let x = wx(a.x) + 14 * U;
    if (x + w > devW - 4 * U) x = wx(a.x) - w - 14 * U;
    const y = Math.max(top + 4 * U, wy(a.y - 30));
    main.save();
    main.shadowColor = "rgba(0,0,0,.4)";
    main.shadowBlur = 10 * U;
    pill(x, y, w, h, 8 * U, "rgba(15,23,42,.95)");
    main.restore();
    main.fillStyle = a.tag;
    main.fillRect(x, y + 8 * U, 3 * U, h - 16 * U);
    lines.forEach((l, i) => {
      font(i ? 11 : 12, i ? 500 : 700);
      main.fillStyle = i ? "#cbd5e1" : "#f8fafc";
      main.textAlign = "left";
      main.textBaseline = "middle";
      main.fillText(l, x + 12 * U, y + 5 * U + lh * i + lh / 2);
    });
  }

  // ---------- interaksi: sorot karakter ----------
  let hovered = null;
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    const px = ((e.clientX - r.left) * dpr) / scale;
    const py = ((e.clientY - r.top) * dpr - top) / scale;
    hovered = null;
    for (const a of [...agents].sort((p, q) => q.y - p.y)) {
      const b = a.box;
      if (b && px >= b.x + 2 && px <= b.x + b.w - 2 && py >= b.y + 4 && py <= b.y + b.h) {
        hovered = a;
        break;
      }
    }
    agents.forEach((a) => (a.hover = a === hovered));
    canvas.style.cursor = hovered ? "pointer" : "default";
  }
  canvas.addEventListener("mousemove", pick);
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") pick(e);
  });
  canvas.addEventListener("mouseleave", () => {
    hovered = null;
    agents.forEach((a) => (a.hover = false));
  });

  // ---------- loop ----------
  let visible = true;
  let raf = 0;
  let last = 0;

  function frame(ts) {
    const dt = Math.min(0.1, last ? (ts - last) / 1000 : 0);
    last = ts;
    const t = ts;
    const now = new Date();

    STAFF.forEach((a) => thinkStaff(a, dt));
    thinkCourier(courier, dt);
    thinkGuard(guard, dt);
    agents.forEach((a) => a.move(dt));
    const nowMs = performance.now();
    agents.forEach((a) => {
      if (a.bubble && a.bubble.until < nowMs) a.bubble = null;
    });

    if (!ready) {
      main.fillStyle = "#0b1324";
      main.fillRect(0, 0, canvas.width, canvas.height);
      font(12, 600);
      main.fillStyle = "#94a3b8";
      main.textAlign = "center";
      main.fillText("Menyiapkan ruang kerja…", canvas.width / 2, canvas.height / 2);
    } else {
      if (!bgCache) buildBackground();
      // dunia pada kelipatan bulat (tajam)
      const g = wctx;
      g.setTransform(k, 0, 0, k, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(bgCache, 0, 0);

      const items = [];
      for (let r = 0; r < ROWS; r++)
        for (let c = 0; c < COLS; c++)
          if (grid[r][c] === WALL && wallPieces.length && r < ROWS - 1) {
            const piece = wallPieces[wallMask(c, r)];
            items.push({ z: (r + 1) * T, fn: () => g.drawImage(piece, c * T, r * T - T) });
          }
      for (const it of furniture) {
        const im = IMG[it.name] ?? IMG.PC_FRONT_ON_1;
        const z = it.z ?? it.r * T + (im ? im.height : T);
        items.push({ z, fn: () => drawFurniture(g, it, t) });
      }
      for (const a of agents) items.push({ z: a.y + (seated(a) ? 2 : 0), fn: () => drawAgent(g, a, t) });
      items.sort((p, q) => p.z - q.z).forEach((it) => it.fn());

      const problems = DESKS.filter((d) => deskState(d.p).problem).length;
      if (problems) {
        const on = Math.floor(t / 350) % 2 === 0;
        g.fillStyle = `rgba(239,68,68,${on ? 0.12 : 0.04})`;
        g.fillRect(0, 0, W, H);
      }

      // komposisi ke kanvas layar
      main.setTransform(1, 0, 0, 1, 0, 0);
      main.imageSmoothingEnabled = true;
      main.imageSmoothingQuality = "high";
      main.drawImage(world, 0, top, devW, Math.round(H * scale));

      // lapisan teks HD
      if (!compact) ZONES.forEach(drawZone);
      plates.length = 0;
      DESKS.forEach(drawDeskPlate);
      if (!compact) {
        const tags = [];
        [...agents].sort((p, q) => p.y - q.y).forEach((a) => drawNameTag(a, tags));
      }
      const placed = [...plates];
      agents
        .filter((a) => a.bubble)
        .sort((p, q) => q.y - p.y)
        .forEach((a) => drawBubble(wx(a.x), wy(a.y + (seated(a) ? SIT_OFFSET : 0) - 30), a.bubble.text, a.bubble.kind, placed));
      drawHud(now, t, problems);
      if (hovered) drawTooltip(hovered);
    }

    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
    else {
      raf = 0;
      last = 0;
    }
  }

  function start() {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", start);

  window.Office = {
    update(ov) {
      data = ov;
      start();
    },
    setVisible(v) {
      visible = v;
      if (v) resize();
      start();
    },
  };
  loadAssets();
  start();
})();
