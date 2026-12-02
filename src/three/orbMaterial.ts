import { Color, ShaderMaterial } from 'three'

/**
 * "Orb": sfera liquida, deformata da rumore simplex 3D nel vertex shader, con luce morbida,
 * bordo luminoso (fresnel) e riflesso. Colori, frequenza, ampiezza e velocità derivano dalla
 * chiave della persona: ogni orb è unico e riconoscibile, senza volti né foto.
 */

// Simplex noise 3D (Ashima Arts / Stefan Gustavson, licenza MIT).
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
`

const VERT = /* glsl */ `
uniform float uTime; uniform float uFreq; uniform float uAmp; uniform float uSpeed; uniform float uSeed;
varying vec3 vN; varying vec3 vPos; varying float vD;
${NOISE}
void main(){
  vec3 p = position;
  float d = snoise(p * uFreq + vec3(uSeed, uSeed * 0.7, uTime * uSpeed)) * uAmp
          + snoise(p * uFreq * 1.9 - vec3(uTime * uSpeed * 0.5)) * uAmp * 0.12;
  vec3 np = p + normal * d;
  vD = d;
  vPos = np;
  vN = normalize(normalMatrix * (normal + p * d * 0.9));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(np, 1.0);
}
`

const FRAG = /* glsl */ `
uniform vec3 uC1; uniform vec3 uC2; uniform float uGlow;
varying vec3 vN; varying vec3 vPos; varying float vD;
void main(){
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(-0.45, 0.65, 0.65));
  float diff = max(dot(n, L), 0.0);
  float fres = pow(1.0 - max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0), 2.2);
  float t = clamp(vPos.y * 0.45 + 0.5 + vD * 1.6, 0.0, 1.0);
  vec3 col = mix(uC1, uC2, t);
  col *= 0.5 + 0.65 * diff;
  col += fres * mix(uC2, vec3(1.0), 0.55) * (0.55 + uGlow);
  float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 28.0);
  col += spec * 0.55;
  gl_FragColor = vec4(col, 1.0);
}
`

export type OrbParams = { c1: Color; c2: Color; freq: number; amp: number; speed: number; seed: number }

/** Parametri stabili dalla chiave (esadecimale). */
export function orbParams(pubkey: string): OrbParams {
  const byte = (i: number) => parseInt(pubkey.slice(i * 2, i * 2 + 2), 16) || 0
  const hue = (parseInt(pubkey.slice(0, 6), 16) % 360) / 360
  const shift = (40 + (byte(3) % 120)) / 360
  const c1 = new Color().setHSL(hue, 0.58, 0.5)
  const c2 = new Color().setHSL((hue + shift) % 1, 0.72, 0.66)
  return {
    c1,
    c2,
    freq: 0.55 + (byte(4) / 255) * 0.6, // onde larghe: goccia liquida, non superficie ruvida
    amp: 0.08 + (byte(5) / 255) * 0.09,
    speed: 0.16 + (byte(6) / 255) * 0.22,
    seed: byte(7) / 25.5,
  }
}

export function createOrbMaterial(p?: OrbParams) {
  return new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uFreq: { value: p?.freq ?? 1.4 },
      uAmp: { value: p?.amp ?? 0.18 },
      uSpeed: { value: p?.speed ?? 0.3 },
      uSeed: { value: p?.seed ?? 0 },
      uC1: { value: p?.c1 ?? new Color('#e0563f') },
      uC2: { value: p?.c2 ?? new Color('#f2836a') },
      uGlow: { value: 0 },
    },
  })
}

export function applyOrbParams(m: ShaderMaterial, p: OrbParams) {
  m.uniforms.uFreq.value = p.freq
  m.uniforms.uAmp.value = p.amp
  m.uniforms.uSpeed.value = p.speed
  m.uniforms.uSeed.value = p.seed
  ;(m.uniforms.uC1.value as Color).copy(p.c1)
  ;(m.uniforms.uC2.value as Color).copy(p.c2)
}

export const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
