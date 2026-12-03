'use strict';
/* Vista previa con color: dibuja el video (o una parte) con un LUT 3D en WebGL2. Si no hay WebGL2, usa canvas 2D sin color. */
class VistaGL {
  constructor(canvas) {
    this.c = canvas;
    this.n = 0;
    this.usar = false;
    this.gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    this.ok = !!this.gl;
    if (!this.ok) { this.ctx = canvas.getContext('2d'); return; }
    const gl = this.gl;
    const vs = `#version 300 es
      in vec2 p; uniform vec4 u_src; out vec2 uv;
      void main() { vec2 q = p * 0.5 + 0.5; uv = vec2(u_src.x + q.x * u_src.z, u_src.y + (1.0 - q.y) * u_src.w); gl_Position = vec4(p, 0.0, 1.0); }`;
    const fs = `#version 300 es
      precision highp float; precision highp sampler3D;
      in vec2 uv; uniform sampler2D u_img; uniform sampler3D u_lut; uniform float u_n; uniform float u_usar; out vec4 o;
      void main() {
        vec3 c = texture(u_img, uv).rgb;
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) c = vec3(0.0);
        if (u_usar > 0.5) { vec3 q = clamp(c, 0.0, 1.0) * ((u_n - 1.0) / u_n) + 0.5 / u_n; c = texture(u_lut, q).rgb; }
        o = vec4(c, 1.0);
      }`;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { this.ok = false; return; }
    this.pr = pr;
    gl.useProgram(pr);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = { src: gl.getUniformLocation(pr, 'u_src'), img: gl.getUniformLocation(pr, 'u_img'), lut: gl.getUniformLocation(pr, 'u_lut'),
      n: gl.getUniformLocation(pr, 'u_n'), usar: gl.getUniformLocation(pr, 'u_usar') };
    this.tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.lut = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(this.u.img, 0);
    gl.uniform1i(this.u.lut, 1);
  }

  setLut(datos, n) {
    if (!this.ok) return;
    if (!datos) { this.usar = false; return; }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, n, n, n, 0, gl.RGB, gl.HALF_FLOAT, datos);
    this.n = n;
    this.usar = true;
  }

  /* fuente: <video>; (sx, sy, sw, sh) en píxeles del video (puede salirse del cuadro: se ve negro) */
  dibujar(fuente, sx, sy, sw, sh, conColor) {
    const vw = fuente.videoWidth, vh = fuente.videoHeight;
    if (!vw) return;
    if (!this.ok) {
      const c = this.ctx;
      c.fillStyle = '#000';
      c.fillRect(0, 0, this.c.width, this.c.height);
      c.imageSmoothingQuality = 'high';
      c.drawImage(fuente, sx, sy, sw, sh, 0, 0, this.c.width, this.c.height);
      return;
    }
    const gl = this.gl;
    gl.viewport(0, 0, this.c.width, this.c.height);
    gl.useProgram(this.pr);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fuente); } catch (e) { return; }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.uniform4f(this.u.src, sx / vw, sy / vh, sw / vw, sh / vh);
    gl.uniform1f(this.u.n, this.n || 2);
    gl.uniform1f(this.u.usar, (conColor && this.usar) ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/* Forma de onda de luminancia (columnas de la imagen, 0 abajo, 100 % arriba) a partir de un canvas. */
function dibujarScope(origen, destino) {
  const w = 180, h = Math.max(60, Math.round(w * origen.height / Math.max(1, origen.width)));
  if (!dibujarScope.tmp) dibujarScope.tmp = document.createElement('canvas');
  const t = dibujarScope.tmp;
  t.width = w; t.height = h;
  const tc = t.getContext('2d', { willReadFrequently: true });
  tc.drawImage(origen, 0, 0, w, h);
  const px = tc.getImageData(0, 0, w, h).data;
  const H = 110;
  const acc = new Float32Array(w * H);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      acc[Math.round((1 - l / 255) * (H - 1)) * w + x] += 1;
    }
  }
  destino.width = w; destino.height = H;
  const dc = destino.getContext('2d');
  const img = dc.createImageData(w, H);
  const k = 255 * 6 / h;
  for (let i = 0; i < w * H; i++) {
    const v = Math.min(255, acc[i] * k);
    img.data[i * 4] = v * 0.55; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v * 0.7; img.data[i * 4 + 3] = 255;
  }
  dc.putImageData(img, 0, 0);
  dc.fillStyle = 'rgba(255,255,255,0.25)';
  for (const f of [0.0, 0.25, 0.5, 0.75, 1.0]) dc.fillRect(0, Math.round(f * (H - 1)), w, 1);
}
