import { VERT } from "./shaders";

export type Target = { t: WebGLTexture; f: WebGLFramebuffer };
export type Prog = { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null };

export function compile(gl: WebGL2RenderingContext, frag: string): Prog {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
  const u: Record<string, WebGLUniformLocation | null> = {};
  return { p, u: (n: string) => (n in u ? u[n]! : (u[n] = gl.getUniformLocation(p, n))) };
}

export function tex(gl: WebGL2RenderingContext, w = 1, h = 1) {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

export function target(gl: WebGL2RenderingContext, w: number, h: number): Target {
  const t = tex(gl, w, h), f = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { t, f };
}

export function freeTargets(gl: WebGL2RenderingContext, list: (Target | undefined)[]) {
  for (const x of list) if (x) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }
}

/** Run one full-screen pass: `src` on unit 0 into `dst` (null = screen). */
export function pass(gl: WebGL2RenderingContext, prog: Prog, src: WebGLTexture, dst: Target | null, time: number) {
  gl.useProgram(prog.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src);
  gl.uniform1i(prog.u("u_texture"), 0); gl.uniform1f(prog.u("u_flipY"), 1); gl.uniform1f(prog.u("u_time"), time);
}
export const draw = (gl: WebGL2RenderingContext) => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

export function hex3(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, hex: string) {
  const n = parseInt(hex.slice(1), 16);
  gl.uniform3f(loc, ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
