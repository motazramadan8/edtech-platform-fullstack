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
    const camera = new THREE.PerspectiveCamera(60, canvas.clientWidth / canvas.clientHeight, 0.1, 100);
    camera.position.z = 4;

    // ── Colour palette ──────────────────────────────────────────
    const C_MAYA  = new THREE.Color('#9CCBE6');
    const C_ASTRAL = new THREE.Color('#377EA3');
    const C_GOLD  = new THREE.Color('#C9922A');
    const C_WHITE = new THREE.Color('#F2F2F2');
    const palette = [C_MAYA, C_MAYA, C_ASTRAL, C_GOLD, C_WHITE];

    // ── Particle sphere ─────────────────────────────────────────
    const TOTAL = 4000;
    const positions = new Float32Array(TOTAL * 3);
    const colors    = new Float32Array(TOTAL * 3);
    const sizes     = new Float32Array(TOTAL);

    for (let i = 0; i < TOTAL; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi   = Math.acos(2 * Math.random() - 1);
      // Mix shell thickness: 80% on shell, 20% inside
      const onShell = Math.random() < 0.8;
      const r = onShell
        ? 1.6 + (Math.random() - 0.5) * 0.25
        : Math.random() * 1.5;

      positions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);

      const col = palette[Math.floor(Math.random() * palette.length)];
      colors[i * 3]     = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;

      sizes[i] = onShell ? 0.018 + Math.random() * 0.012 : 0.008 + Math.random() * 0.006;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('size',     new THREE.BufferAttribute(sizes, 1));

    // Circular soft-dot texture so particles aren't squares
    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = 64; dotCanvas.height = 64;
    const ctx2d = dotCanvas.getContext('2d')!;
    const grad = ctx2d.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0,   'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.8)');
    grad.addColorStop(1,   'rgba(255,255,255,0)');
    ctx2d.fillStyle = grad;
    ctx2d.fillRect(0, 0, 64, 64);
    const particleTex = new THREE.CanvasTexture(dotCanvas);

    const mat = new THREE.PointsMaterial({
      map: particleTex,
      alphaTest: 0.05,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      sizeAttenuation: true,
      size: 0.035,
      depthWrite: false,
    });

    const sphere = new THREE.Points(geo, mat);
    scene.add(sphere);

    // ── Outer dust cloud ────────────────────────────────────────
    const DUST = 800;
    const dPos = new Float32Array(DUST * 3);
    const dCol = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i++) {
      const t = Math.random() * Math.PI * 2;
      const p = Math.acos(2 * Math.random() - 1);
      const r = 1.9 + Math.random() * 1.5;
      dPos[i * 3]     = r * Math.sin(p) * Math.cos(t);
      dPos[i * 3 + 1] = r * Math.sin(p) * Math.sin(t);
      dPos[i * 3 + 2] = r * Math.cos(p);
      const c = Math.random() < 0.5 ? C_MAYA : C_ASTRAL;
      dCol[i * 3] = c.r; dCol[i * 3 + 1] = c.g; dCol[i * 3 + 2] = c.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dustGeo.setAttribute('color',    new THREE.BufferAttribute(dCol, 3));
    const dustMat = new THREE.PointsMaterial({ vertexColors: true, transparent: true, opacity: 0.3, size: 0.008, sizeAttenuation: true, depthWrite: false });
    scene.add(new THREE.Points(dustGeo, dustMat));

    // ── Gold torus rings ────────────────────────────────────────
    const makeRing = (radius: number, tube: number, color: number, opacity: number, rx: number, ry: number) => {
      const g = new THREE.TorusGeometry(radius, tube, 2, 256);
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, wireframe: false });
      const mesh = new THREE.Mesh(g, m);
      mesh.rotation.x = rx;
      mesh.rotation.y = ry;
      scene.add(mesh);
      return mesh;
    };

    const ring1 = makeRing(2.1, 0.004, 0xC9922A, 0.45, Math.PI / 5, 0);
    const ring2 = makeRing(1.85, 0.003, 0x9CCBE6, 0.25, Math.PI / 3.5, Math.PI / 6);
    const ring3 = makeRing(2.35, 0.002, 0xE8B84B, 0.20, -Math.PI / 7, Math.PI / 4);

    // ── Ambient point lights (for future meshes) ─────────────────
    scene.add(new THREE.AmbientLight(0x194E6B, 0.5));
    const pLight = new THREE.PointLight(0xC9922A, 1.5, 8);
    pLight.position.set(2, 2, 2);
    scene.add(pLight);

    // ── Mouse parallax ──────────────────────────────────────────
    let mx = 0, my = 0;
    const onMouseMove = (e: MouseEvent) => {
      mx = (e.clientX / window.innerWidth  - 0.5) * 2;
      my = -(e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', onMouseMove);

    // ── Resize ──────────────────────────────────────────────────
    const resize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    // ── Animate ─────────────────────────────────────────────────
    const clock = new THREE.Clock();
    let animId: number;

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      sphere.rotation.y = t * 0.07;
      sphere.rotation.x = t * 0.025;

      ring1.rotation.y = t * 0.10;
      ring2.rotation.z = t * 0.06;
      ring3.rotation.x += 0.003;

      // Pulsing opacity
      mat.opacity = 0.75 + Math.sin(t * 0.6) * 0.12;

      // Mouse parallax
      camera.position.x += (mx * 0.4 - camera.position.x) * 0.04;
      camera.position.y += (my * 0.4 - camera.position.y) * 0.04;
      camera.lookAt(scene.position);

      // Gentle point light orbit
      pLight.position.x = Math.sin(t * 0.4) * 3;
      pLight.position.z = Math.cos(t * 0.4) * 3;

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

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />;
}
