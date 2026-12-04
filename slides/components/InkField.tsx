"use client";
// Slide 7 (local try-out): slow ink smoke behind the AI Freedom showcase, in WebGL. Pale wisps and a faint
// seal-red warmth drift across the dark slide, transparent everywhere else so the slide's own background
// (mottle + the 自由 stamp) shows through. Drawn at half resolution (it is blurry by nature), and only while
// the slide is mounted (the deck keeps only the current slide in the page). Reduced motion: one still frame.
import { useEffect, useRef } from "react";

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec2 res;
uniform float t;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int k = 0; k < 5; k++){ v += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = uv * vec2(res.x / res.y, 1.0) * 2.2;
  float s = t * 0.035;
  vec2 q = vec2(fbm(p + vec2(0.0, s)), fbm(p + vec2(5.2, -s)));
  vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + s * 0.7), fbm(p + 3.0 * q + vec2(8.3, 2.8) - s * 0.5));
  float f = fbm(p + 2.6 * r);
  // Pale smoke: only the dense ridges show, kept faint so text keeps its contrast.
  float smoke = smoothstep(0.52, 0.85, f) * 0.16;
  // Seal-red warmth, strongest toward the stamp on the right, breathing with the smoke.
  float warm = smoothstep(0.35, 0.8, f) * smoothstep(0.25, 1.0, uv.x) * 0.10;
  vec3 paper = vec3(0.93, 0.89, 0.82), seal = vec3(0.70, 0.19, 0.11);
  float a = smoke + warm;
  vec3 c = (paper * smoke + seal * warm) / max(a, 1e-4);
  gl_FragColor = vec4(c * a, a);
}`;

export function InkField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const gl = cv?.getContext("webgl", { premultipliedAlpha: true, antialias: false });
    if (!cv || !gl) return;
    cv.width = 960;
    cv.height = 540;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, 960, 540);
    gl.uniform2f(gl.getUniformLocation(prog, "res"), 960, 540);
    const tLoc = gl.getUniformLocation(prog, "t");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now() - 40000; // start mid-drift, not from the noise's origin
    let raf = 0;
    const draw = (now: number) => {
      gl.uniform1f(tLoc, (now - t0) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="ink-field" aria-hidden="true" />;
}
