// Latar "asap" WebGL untuk halaman masuk. Mengikuti gerak kursor secara halus.
// Tanpa pustaka. Bila WebGL tidak tersedia, halaman tetap memakai latar gradien dari CSS.

(() => {
  const canvas = document.getElementById("smokey");
  if (!canvas) return;
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
  if (!gl) return document.body.classList.add("no-webgl");

  const COLOR = canvas.dataset.color || "#1E40AF";
  const SCALE = 0.75; // dirender sedikit lebih kecil: hemat GPU, toh latarnya diburamkan
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const VERT = `attribute vec4 a_position; void main(){ gl_Position = a_position; }`;
  const FRAG = `
precision mediump float;
uniform vec2 iResolution;
uniform float iTime;
uniform vec2 iMouse;
uniform vec3 u_color;
void main(){
  vec2 fragCoord = gl_FragCoord.xy;
  vec2 centeredUV = (2.0 * fragCoord - iResolution.xy) / min(iResolution.x, iResolution.y);
  float time = iTime * 0.5;
  vec2 rippleCenter = 2.0 * (iMouse / iResolution) - 1.0;
  vec2 d = centeredUV;
  for (float i = 1.0; i < 8.0; i++) {
    d.x += 0.5 / i * cos(i * 2.0 * d.y + time + rippleCenter.x * 3.1415);
    d.y += 0.5 / i * cos(i * 2.0 * d.x + time + rippleCenter.y * 3.1415);
  }
  float wave = abs(sin(d.x + d.y + time));
  float glow = smoothstep(0.9, 0.2, wave);
  gl_FragColor = vec4(u_color * glow, 1.0);
}`;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error("Shader gagal dikompilasi:", gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return document.body.classList.add("no-webgl");
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return document.body.classList.add("no-webgl");
  gl.useProgram(prog);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(prog, "a_position");
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, "iResolution");
  const uTime = gl.getUniformLocation(prog, "iTime");
  const uMouse = gl.getUniformLocation(prog, "iMouse");
  const hex = COLOR.replace("#", "");
  gl.uniform3f(
    gl.getUniformLocation(prog, "u_color"),
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  );

  // Posisi kursor (0..1, sumbu y ke atas). Saat kursor di luar jendela kembali ke tengah.
  const target = { x: 0.5, y: 0.5 };
  const mouse = { x: 0.5, y: 0.5 };
  if (!reduceMotion) {
    addEventListener("pointermove", (e) => {
      target.x = e.clientX / innerWidth;
      target.y = 1 - e.clientY / innerHeight;
    });
    document.documentElement.addEventListener("pointerleave", () => {
      target.x = target.y = 0.5;
    });
  }

  function resize() {
    const w = Math.max(1, Math.round(canvas.clientWidth * SCALE));
    const h = Math.max(1, Math.round(canvas.clientHeight * SCALE));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    return [w, h];
  }

  const start = performance.now();
  function draw(now) {
    const [w, h] = resize();
    // gerak kursor dihaluskan agar asap tidak melompat
    mouse.x += (target.x - mouse.x) * 0.04;
    mouse.y += (target.y - mouse.y) * 0.04;
    gl.uniform2f(uRes, w, h);
    gl.uniform1f(uTime, reduceMotion ? 8 : (now - start) / 1000);
    gl.uniform2f(uMouse, mouse.x * w, mouse.y * h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  if (reduceMotion) {
    draw(start);
    addEventListener("resize", () => draw(start));
    return;
  }

  let raf = 0;
  const loop = (t) => {
    draw(t);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  // Hentikan animasi saat tab tidak terlihat
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) raf = requestAnimationFrame(loop);
  });
})();
