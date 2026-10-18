/**
 * Static Comb look (v0.17.1): the Motion-popup Static Comb as a regular look on the picture.
 * Each line of pixels is pushed by a jagged saw-tooth wave. Mask: outline (Sobel edge band), whole
 * picture, peel line (leading edge of an offset peel copy) or all peel layers (3 tinted copies).
 * The jag pattern only re-rolls on a beat/kick at least MIN_KICK_GAP (0.36 s) apart → < 3 changes/s.
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import { MIN_KICK_GAP, COMB_DIRS, COMB_MASKS, type CombDir, type CombMask } from "../comb";
import type { Preset } from "./types";

export interface CombLookTune { strength: number; tooth: number; dir: CombDir; mask: CombMask; follow: "beat" | "bass" }
export const COMB_LOOK_DEFAULT: CombLookTune = { strength: 0.6, tooth: 6, dir: "horizontal", mask: "outline", follow: "beat" };
const KEY = "redactedlive.combLook";
export const combLook: CombLookTune = (() => { try { return { ...COMB_LOOK_DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...COMB_LOOK_DEFAULT }; } })();
export function setCombLook(p: Partial<CombLookTune>) { Object.assign(combLook, p); try { localStorage.setItem(KEY, JSON.stringify(combLook)); } catch { /* private mode */ } }
/** Reseed gate (pure, tested): returns the new seed count; only advances if gap ≥ MIN_KICK_GAP. */
export function combGate(s: { last: number; seed: number }, t: number) { if (t - s.last >= MIN_KICK_GAP) { s.last = t; s.seed++; return true; } return false; }

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_texture; uniform float u_time;
uniform float u_amp, u_tooth, u_seed; uniform int u_dir, u_mask;
in vec2 v_uv; out vec4 outColor;
float hash(float n){ return fract(sin(n*12.9898+u_seed*78.233)*43758.5453); }
float lum(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
float jag(float line){ float saw = fract(line*0.37 + u_seed*0.13)*2.0-1.0; return saw*0.55 + (hash(line)*2.0-1.0)*0.45; }
float edge(vec2 uv, vec2 px){ float gx=0.0, gy=0.0;
  gx = lum(texture(u_texture, uv+vec2(px.x,0)).rgb)-lum(texture(u_texture, uv-vec2(px.x,0)).rgb);
  gy = lum(texture(u_texture, uv+vec2(0,px.y)).rgb)-lum(texture(u_texture, uv-vec2(0,px.y)).rgb);
  return length(vec2(gx,gy)); }
void main(){
  vec2 res = vec2(textureSize(u_texture,0)), px = 1.0/res, p = v_uv*res, c = res*0.5, r = p-c;
  float ang = atan(r.y, r.x), rad = length(r);
  float line; vec2 dirv;
  if (u_dir==0){ line=floor(p.y/u_tooth); dirv=vec2(1,0); }
  else if (u_dir==1){ line=floor(p.x/u_tooth); dirv=vec2(0,1); }
  else if (u_dir==2){ line=floor(p.y/u_tooth); dirv=vec2(sign(r.x),0)*-1.0; }
  else if (u_dir==3){ line=floor(p.y/u_tooth); dirv=vec2(sign(r.x),0); }
  else if (u_dir==4){ line=floor((ang+3.1416)*40.0/u_tooth*6.0); dirv=normalize(r+1e-3); }
  else { line=floor((rad*0.05+ang*3.0)*6.0/u_tooth*6.0); dirv=vec2(-r.y,r.x)/max(rad,1.0); }
  float j = jag(line);
  if (u_dir==2||u_dir==3) j = abs(j);
  vec2 d = dirv*j*u_amp*px;
  vec3 base = texture(u_texture, v_uv).rgb, comb = texture(u_texture, v_uv - d).rgb;
  float m = 1.0;
  if (u_mask==0) m = smoothstep(0.08, 0.25, max(edge(v_uv,px*2.0), edge(v_uv-d,px*2.0)));
  vec3 o = mix(base, comb, m);
  if (u_mask>=2){
    vec2 off = vec2(0.012, 0.008);
    vec3 tints[3]; tints[0]=vec3(0.67,0.43,1.0); tints[1]=vec3(0.94,0.94,1.0); tints[2]=vec3(1.0,0.82,0.27);
    for (int k=2;k>=0;k--){
      vec2 q = v_uv - off*float(k+1);
      float e = smoothstep(0.08,0.25, edge(q - (u_mask==3 || k==2 ? d : vec2(0)), px*2.0));
      if (u_mask==2 && k!=2) e *= 0.35;
      o = mix(o, tints[k], e*0.8);
    }
    o = mix(o, comb, smoothstep(0.08,0.25, edge(v_uv-d,px*2.0))*0.6);
  }
  outColor = vec4(o,1.0);
}`;

export const staticCombLook: Preset = {
  id: "static-comb", name: "Static Comb",
  blurb: "Jagged saw-tooth static on the edges, aimed any direction; re-rolls on the beat (under 3×/s).",
  beatZoom: false,
  create(gl) {
    const P = compile(gl, FRAG);
    let out: Target; const gate = { last: -1e9, seed: 0 }; let env = 0;
    return {
      resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
      render(f) {
        const tune = combLook;
        const kick = f.beat || (tune.follow === "bass" && f.bass > 0.55);
        if (kick && combGate(gate, f.time)) env = 1;
        env *= Math.exp(-f.dt / 0.2);
        const drive = tune.follow === "bass" ? Math.min(1, 0.25 + f.bass * 0.9) * (0.6 + 0.4 * env) : 0.25 + 0.75 * env;
        pass(gl, P, f.base.t, out, f.time);
        gl.uniform1f(P.u("u_amp"), Math.max(1, Math.min(f.W, f.H) * 0.06 * tune.strength * drive * (0.7 + 0.6 * f.mayhem)));
        gl.uniform1f(P.u("u_tooth"), Math.max(1, tune.tooth));
        gl.uniform1f(P.u("u_seed"), gate.seed % 997);
        gl.uniform1i(P.u("u_dir"), Math.max(0, COMB_DIRS.indexOf(tune.dir)));
        gl.uniform1i(P.u("u_mask"), [1, 0, 2, 3][Math.max(0, COMB_MASKS.indexOf(tune.mask))]!);
        draw(gl); return out.t;
      },
    };
  },
};
