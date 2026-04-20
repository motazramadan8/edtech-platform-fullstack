import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export default function HeroCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    camera.position.z = 4.2;

    // Colour palette
    const C_MAYA   = new THREE.Color('#9CCBE6');
    const C_ASTRAL = new THREE.Color('#377EA3');
    const C_GOLD   = new THREE.Color('#C9922A');
    const C_LGOLD  = new THREE.Color('#E8B84B');
    const C_WHITE  = new THREE.Color('#F2F2F2');
    const palette  = [C_MAYA, C_MAYA, C_ASTRAL, C_ASTRAL, C_GOLD, C_LGOLD, C_WHITE];

    // Sharp circular texture — small bright core, fast falloff
    const dotCvs = document.createElement('canvas');
    dotCvs.width = 32; dotCvs.height = 32;
    const ctx2d = dotCvs.getContext('2d')!;
    const g = ctx2d.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0,    'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.3)');
    g.addColorStop(1,    'rgba(255,255,255,0)');
    ctx2d.fillStyle = g;
    ctx2d.fillRect(0, 0, 32, 32);
    const particleTex = new THREE.CanvasTexture(dotCvs);

    // ── Main particle globe ──────────────────────────────────────
    const TOTAL = 6000;
    const positions = new Float32Array(TOTAL * 3);
    const colors    = new Float32Array(TOTAL * 3);

    for (let i = 0; i < TOTAL; i++) {
      const theta   = Math.random() * Math.PI * 2;
      const phi     = Math.acos(2 * Math.random() - 1);
      const onShell = Math.random() < 0.80;
      const r = onShell
        ? 1.65 + (Math.random() - 0.5) * 0.22   // dense shell
        : 0.3  + Math.random() * 1.3;            // sparse fill

      positions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);

      const col = palette[Math.floor(Math.random() * palette.length)];
      colors[i * 3]     = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      map: particleTex,
      alphaTest: 0.15,           // cuts the soft halo → particles look crisp
      vertexColors: true,
      transparent: true,
      opacity: 0.90,
      sizeAttenuation: true,
      size: 0.022,               // small, star-like
      depthWrite: false,
    });

    const sphere = new THREE.Points(geo, mat);
    scene.add(sphere);

    // ── Outer dust cloud ─────────────────────────────────────────
    const DUST = 1500;
    const dPos = new Float32Array(DUST * 3);
    const dCol = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i++) {
      const t = Math.random() * Math.PI * 2;
      const p = Math.acos(2 * Math.random() - 1);
      const r = 2.0 + Math.random() * 2.0;
      dPos[i * 3]     = r * Math.sin(p) * Math.cos(t);
      dPos[i * 3 + 1] = r * Math.sin(p) * Math.sin(t);
      dPos[i * 3 + 2] = r * Math.cos(p);
      const c = Math.random() < 0.6 ? C_MAYA : C_ASTRAL;
      dCol[i * 3] = c.r; dCol[i * 3 + 1] = c.g; dCol[i * 3 + 2] = c.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dustGeo.setAttribute('color',    new THREE.BufferAttribute(dCol, 3));
    const dustMat = new THREE.PointsMaterial({
      map: particleTex,
      alphaTest: 0.15,
      vertexColors: true,
      transparent: true,
      opacity: 0.18,
      size: 0.010,
      sizeAttenuation: true,
      depthWrite: false,
    });
    scene.add(new THREE.Points(dustGeo, dustMat));

    // ── Torus rings ───────────────────────────────────────────────
    const makeRing = (radius: number, tube: number, color: number, opacity: number, rx: number, ry: number) => {
      const mesh = new THREE.Mesh(
        new THREE.TorusGeometry(radius, tube, 2, 300),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity })
      );
      mesh.rotation.x = rx; mesh.rotation.y = ry;
      scene.add(mesh);
      return mesh;
    };
    const ring1 = makeRing(2.15, 0.005, 0xC9922A, 0.60, Math.PI / 5,   0);
    const ring2 = makeRing(1.88, 0.003, 0x9CCBE6, 0.28, Math.PI / 3.5, Math.PI / 6);
    const ring3 = makeRing(2.42, 0.003, 0xE8B84B, 0.22, -Math.PI / 7,  Math.PI / 4);

    // Lights
    scene.add(new THREE.AmbientLight(0x194E6B, 0.8));
    const pLight = new THREE.PointLight(0xC9922A, 2.5, 10);
    pLight.position.set(2, 2, 2);
    scene.add(pLight);

    // Mouse parallax
    let mx = 0, my = 0;
    const onMouseMove = (e: MouseEvent) => {
      mx = (e.clientX / window.innerWidth  - 0.5) * 2;
      my = -(e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', onMouseMove);

    // Resize — read from parent so we get real layout dimensions
    const resize = () => {
      const parent = canvas.parentElement;
      const w = (parent?.offsetWidth  || window.innerWidth);
      const h = (parent?.offsetHeight || window.innerHeight);
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement ?? document.body);
    requestAnimationFrame(resize);

    // Animate
    const clock = new THREE.Clock();
    let animId: number;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      sphere.rotation.y  = t * 0.055;
      sphere.rotation.x  = t * 0.020;
      ring1.rotation.y   = t * 0.085;
      ring2.rotation.z   = t * 0.050;
      ring3.rotation.x  += 0.0022;

      mat.opacity = 0.82 + Math.sin(t * 0.5) * 0.10;

      camera.position.x += (mx * 0.30 - camera.position.x) * 0.03;
      camera.position.y += (my * 0.30 - camera.position.y) * 0.03;
      camera.lookAt(scene.position);

      pLight.position.x = Math.sin(t * 0.3) * 3;
      pLight.position.z = Math.cos(t * 0.3) * 3;

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('mousemove', onMouseMove);
      ro.disconnect();
      renderer.dispose();
      geo.dispose(); mat.dispose(); particleTex.dispose();
      dustGeo.dispose(); dustMat.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
      style={{ display: 'block' }}
    />
  );
}
