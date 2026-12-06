/**
 * Kadr — WebGL2 GPU Shader Pipeline pro Chroma Key (zelené plátno)
 * a lokální AI oddělení pozadí webkamery v reálném čase.
 */

const VERT_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_tex;
out vec2 v_tex;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_tex = a_tex;
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform int u_chromaEnabled;
uniform vec3 u_chromaColor;
uniform float u_chromaSim;
uniform float u_chromaSmooth;
uniform int u_aiMode; // 0 = off, 1 = remove bg, 2 = blur bg
uniform float u_aiSens;
uniform vec2 u_texelSize;

in vec2 v_tex;
out vec4 outColor;

vec2 rgb2uv(vec3 rgb) {
  float y = 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b;
  return vec2((rgb.b - y) * 0.565, (rgb.r - y) * 0.713);
}

// Lokální GPU segmentace popředí (osoba/tvář/silueta vs statické pozadí)
float estimateForegroundMask(vec2 uv, vec3 col) {
  // Středová váha (osoba před webkamerou sedí v centrální elipse)
  vec2 d = (uv - vec2(0.5, 0.54)) * vec2(1.45, 1.15);
  float centerPrior = 1.0 - smoothstep(0.32, 0.88, length(d));

  // Detekce tónu pleti v YCbCr prostoru
  float cb = 0.5 - 0.1687 * col.r - 0.3313 * col.g + 0.5 * col.b;
  float cr = 0.5 + 0.5 * col.r - 0.4187 * col.g - 0.0813 * col.b;
  float skinDist = length(vec2(cb - 0.41, cr - 0.59));
  float skinScore = 1.0 - smoothstep(0.06, 0.16, skinDist);

  // Lokální kontrast / hrany pro zachování vlasů a ramen
  vec3 cL = texture(u_tex, uv - vec2(u_texelSize.x * 2.0, 0.0)).rgb;
  vec3 cR = texture(u_tex, uv + vec2(u_texelSize.x * 2.0, 0.0)).rgb;
  vec3 cU = texture(u_tex, uv - vec2(0.0, u_texelSize.y * 2.0)).rgb;
  vec3 cD = texture(u_tex, uv + vec2(0.0, u_texelSize.y * 2.0)).rgb;
  float edge = length(cL - cR) + length(cU - cD);

  float score = clamp(centerPrior * 0.72 + skinScore * 0.55 + edge * 0.25, 0.0, 1.0);
  float thresh = mix(0.62, 0.25, u_aiSens);
  return smoothstep(thresh - 0.12, thresh + 0.12, score);
}

vec3 blurSample(vec2 uv) {
  vec3 acc = vec3(0.0);
  float total = 0.0;
  for (int x = -3; x <= 3; x++) {
    for (int y = -3; y <= 3; y++) {
      vec2 off = vec2(float(x), float(y)) * u_texelSize * 3.0;
      acc += texture(u_tex, clamp(uv + off, 0.0, 1.0)).rgb;
      total += 1.0;
    }
  }
  return acc / total;
}

void main() {
  vec4 src = texture(u_tex, v_tex);
  float alpha = src.a;
  vec3 rgb = src.rgb;

  if (u_chromaEnabled == 1) {
    vec2 srcUV = rgb2uv(rgb);
    vec2 keyUV = rgb2uv(u_chromaColor);
    float dist = distance(srcUV, keyUV);
    float mask = smoothstep(u_chromaSim, u_chromaSim + max(0.01, u_chromaSmooth), dist);
    alpha *= mask;
    // Potlačení zeleného/modrého přelivu (despill)
    float maxRB = max(rgb.r, rgb.b);
    if (u_chromaColor.g > u_chromaColor.r && u_chromaColor.g > u_chromaColor.b && rgb.g > maxRB) {
      rgb.g = mix(rgb.g, maxRB, (1.0 - mask) * 0.65 + 0.25);
    }
  }

  if (u_aiMode == 1) {
    float fg = estimateForegroundMask(v_tex, rgb);
    alpha *= fg;
  } else if (u_aiMode == 2) {
    float fg = estimateForegroundMask(v_tex, rgb);
    vec3 bg = blurSample(v_tex);
    rgb = mix(bg, rgb, fg);
  }

  outColor = vec4(rgb, alpha);
}`;

class GpuLayerProcessor {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 640;
    this.canvas.height = 360;
    this.gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false });
    this.ready = false;
    if (this.gl) {
      this._init();
    }
  }

  _compile(type, src) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader error:', gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  _init() {
    const gl = this.gl;
    const vs = this._compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this._compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    this.program = prog;
    gl.useProgram(prog);

    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, 'a_pos');
    const aTex = gl.getAttribLocation(prog, 'a_tex');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aTex);
    gl.vertexAttribPointer(aTex, 2, gl.FLOAT, false, 16, 8);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.uniforms = {
      chromaEnabled: gl.getUniformLocation(prog, 'u_chromaEnabled'),
      chromaColor: gl.getUniformLocation(prog, 'u_chromaColor'),
      chromaSim: gl.getUniformLocation(prog, 'u_chromaSim'),
      chromaSmooth: gl.getUniformLocation(prog, 'u_chromaSmooth'),
      aiMode: gl.getUniformLocation(prog, 'u_aiMode'),
      aiSens: gl.getUniformLocation(prog, 'u_aiSens'),
      texelSize: gl.getUniformLocation(prog, 'u_texelSize'),
    };

    this.ready = true;
  }

  _hexToRgb(hex) {
    const clean = (hex || '#00ff00').replace('#', '');
    const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16) || 0x00ff00;
    return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
  }

  /**
   * Zpracuje zdrojový element (video/img/canvas) přes WebGL2 a vrátí výsledný canvas.
   */
  process(sourceEl, srcW, srcH, layer) {
    if (!this.ready || !srcW || !srcH) return sourceEl;
    const gl = this.gl;

    if (this.canvas.width !== srcW || this.canvas.height !== srcH) {
      this.canvas.width = srcW;
      this.canvas.height = srcH;
    }

    gl.viewport(0, 0, srcW, srcH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceEl);

    const rgb = this._hexToRgb(layer.chromaColor);
    gl.uniform1i(this.uniforms.chromaEnabled, layer.chromaEnabled ? 1 : 0);
    gl.uniform3f(this.uniforms.chromaColor, rgb[0], rgb[1], rgb[2]);
    gl.uniform1f(this.uniforms.chromaSim, layer.chromaSimilarity ?? 0.25);
    gl.uniform1f(this.uniforms.chromaSmooth, layer.chromaSmoothness ?? 0.08);

    const aiModeInt = layer.aiBgMode === 'remove' ? 1 : layer.aiBgMode === 'blur' ? 2 : 0;
    gl.uniform1i(this.uniforms.aiMode, aiModeInt);
    gl.uniform1f(this.uniforms.aiSens, layer.aiSensitivity ?? 0.5);
    gl.uniform2f(this.uniforms.texelSize, 1.0 / srcW, 1.0 / srcH);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

window.GpuLayerProcessor = GpuLayerProcessor;
