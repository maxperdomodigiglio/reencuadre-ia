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
    const prog = (v) => {
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, v));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(pr);
      return gl.getProgramParameter(pr, gl.LINK_STATUS) ? pr : null;
    };
    const unis = (pr) => ({ src: gl.getUniformLocation(pr, 'u_src'), img: gl.getUniformLocation(pr, 'u_img'),
      lut: gl.getUniformLocation(pr, 'u_lut'), n: gl.getUniformLocation(pr, 'u_n'), usar: gl.getUniformLocation(pr, 'u_usar') });
    const pr = prog(vs);
    if (!pr) { this.ok = false; return; }
    this.pr = pr;
    this.u = unis(pr);
    // recuadro plano: un rectángulo de la textura
    this.vaoPlano = gl.createVertexArray();
    gl.bindVertexArray(this.vaoPlano);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    // malla: cada vértice trae su coordenada de textura (cámara virtual girada hacia el sujeto)
    const vs2 = `#version 300 es
      in vec2 p; in vec2 t; out vec2 uv;
      void main() { uv = t; gl_Position = vec4(p, 0.0, 1.0); }`;
    this.pr2 = prog(vs2);
    if (this.pr2) {
      this.u2 = unis(this.pr2);
      this.vaoMalla = gl.createVertexArray();
      gl.bindVertexArray(this.vaoMalla);
      this.bufPos = gl.createBuffer();
      this.bufUv = gl.createBuffer();
      this.bufIdx = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos);
      const lp = gl.getAttribLocation(this.pr2, 'p');
      gl.enableVertexAttribArray(lp);
      gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufUv);
      const lt = gl.getAttribLocation(this.pr2, 't');
      gl.enableVertexAttribArray(lt);
      gl.vertexAttribPointer(lt, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      this.mallaNx = 0;
      this.mallaNy = 0;
    }
    gl.bindVertexArray(null);
    gl.useProgram(pr);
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
    if (this.pr2) {
      gl.useProgram(this.pr2);
      gl.uniform1i(this.u2.img, 0);
      gl.uniform1i(this.u2.lut, 1);
      gl.useProgram(pr);
    }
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
    gl.bindVertexArray(this.vaoPlano);
    gl.uniform4f(this.u.src, sx / vw, sy / vh, sw / vw, sh / vh);
    gl.uniform1f(this.u.n, this.n || 2);
    gl.uniform1f(this.u.usar, (conColor && this.usar) ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  /* Malla (nx x ny celdas): uvs = Float32Array((nx+1)*(ny+1)*2) con la coordenada (0..1) del video para cada
     vértice, de arriba a la izquierda, por filas. Si no hay WebGL2, se dibuja el rectángulo que la contiene. */
  dibujarMalla(fuente, uvs, nx, ny, conColor) {
    if (!this.ok || !this.pr2) {
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (let i = 0; i < uvs.length; i += 2) { x0 = Math.min(x0, uvs[i]); x1 = Math.max(x1, uvs[i]); y0 = Math.min(y0, uvs[i + 1]); y1 = Math.max(y1, uvs[i + 1]); }
      const vw = fuente.videoWidth, vh = fuente.videoHeight;
      return this.dibujar(fuente, x0 * vw, y0 * vh, (x1 - x0) * vw, (y1 - y0) * vh, conColor);
    }
    const vw = fuente.videoWidth;
    if (!vw) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.c.width, this.c.height);
    gl.useProgram(this.pr2);
    gl.bindVertexArray(this.vaoMalla);
    if (nx !== this.mallaNx || ny !== this.mallaNy) {
      const pos = new Float32Array((nx + 1) * (ny + 1) * 2);
      for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k += 2) { pos[k] = -1 + 2 * i / nx; pos[k + 1] = 1 - 2 * j / ny; }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      const idx = new Uint16Array(nx * ny * 6);
      for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        idx.set([a, c, b, b, c, d], k); k += 6;
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      this.mallaNx = nx; this.mallaNy = ny;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufUv);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.DYNAMIC_DRAW);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fuente); } catch (e) { gl.bindVertexArray(null); return; }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.uniform1f(this.u2.n, this.n || 2);
    gl.uniform1f(this.u2.usar, (conColor && this.usar) ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, nx * ny * 6, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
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

/* Histograma: cuántos píxeles hay en cada nivel (0 a la izquierda, 100 % a la derecha), en rojo, verde y azul
   superpuestos (donde coinciden se ve blanco) y la luminancia como línea. Las marcas de los costados avisan si hay
   negros o blancos recortados. */
function dibujarHistograma(origen, destino) {
  const w = 192, h = Math.max(60, Math.round(w * origen.height / Math.max(1, origen.width)));
  if (!dibujarHistograma.tmp) dibujarHistograma.tmp = document.createElement('canvas');
  const t = dibujarHistograma.tmp;
  t.width = w; t.height = h;
  const tc = t.getContext('2d', { willReadFrequently: true });
  tc.drawImage(origen, 0, 0, w, h);
  const px = tc.getImageData(0, 0, w, h).data;
  const N = 256, r = new Float32Array(N), g = new Float32Array(N), b = new Float32Array(N), l = new Float32Array(N);
  for (let i = 0; i < px.length; i += 4) {
    r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
    l[Math.min(255, Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]))]++;
  }
  const total = w * h;
  // escala con raíz (se ven las colas) normalizada al pico sin contar los extremos
  let pico = 1;
  for (const a of [r, g, b, l]) for (let i = 2; i < N - 2; i++) pico = Math.max(pico, a[i]);
  const W = 256, H = 110;
  destino.width = W; destino.height = H;
  const c = destino.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(255,255,255,0.12)';
  for (const f of [0.25, 0.5, 0.75]) c.fillRect(Math.round(f * (W - 1)), 0, 1, H);
  c.globalCompositeOperation = 'lighter';
  const capa = (a, color) => {
    c.fillStyle = color;
    c.beginPath(); c.moveTo(0, H);
    for (let i = 0; i < N; i++) c.lineTo(i * (W - 1) / (N - 1), H - Math.min(1, Math.sqrt(a[i] / pico)) * (H - 4));
    c.lineTo(W, H); c.closePath(); c.fill();
  };
  capa(r, 'rgba(255,60,60,0.55)'); capa(g, 'rgba(60,255,90,0.5)'); capa(b, 'rgba(70,120,255,0.6)');
  c.globalCompositeOperation = 'source-over';
  c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 1;
  c.beginPath();
  for (let i = 0; i < N; i++) { const x = i * (W - 1) / (N - 1), y = H - Math.min(1, Math.sqrt(l[i] / pico)) * (H - 4); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
  c.stroke();
  // recortes: más del 0,5 % de los píxeles en 0 o en 255
  const neg = (r[0] + g[0] + b[0]) / (3 * total), bla = (r[255] + g[255] + b[255]) / (3 * total);
  c.font = '10px system-ui';
  if (neg > 0.005) { c.fillStyle = '#45c8ff'; c.fillRect(0, 0, 4, H); c.fillText(T('negros ' + Math.round(neg * 100) + '%'), 7, 12); }
  if (bla > 0.005) { c.fillStyle = '#ff5a5a'; c.fillRect(W - 4, 0, 4, H); const txt = T('blancos ' + Math.round(bla * 100) + '%'); c.fillText(txt, W - 8 - c.measureText(txt).width, 12); }
}
