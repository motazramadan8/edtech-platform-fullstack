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
    camera.position.z = 5.2;

    // ── Materials ─────────────────────────────────────────────────
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xC9922A,
      emissive: 0xA87020,
      emissiveIntensity: 0.55,
      metalness: 0.95,
      roughness: 0.12,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xE8B84B,
      emissive: 0xD09830,
      emissiveIntensity: 0.85,
      metalness: 1.0,
      roughness: 0.05,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xB8821A,
      emissive: 0x905010,
      emissiveIntensity: 0.40,
      metalness: 0.98,
      roughness: 0.08,
    });

    // ── Ship's Helm (Wheel) ────────────────────────────────────────
    const wheel = new THREE.Group();

    // Outer rim
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.065, 10, 220), brassMat));
    // Decorative inner ring
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(1.68, 0.038, 8, 200), rimMat));
    // Hub ring
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.072, 16, 120), goldMat));
    // Center boss sphere
    wheel.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 32, 32), goldMat));

    // 8 Spokes
    const spokeLen   = 1.50;
    const spokeMidR  = 0.432 + spokeLen / 2; // hub surface + half spoke
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const dir   = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);

      const spoke = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.024, spokeLen, 8),
        brassMat
      );
      spoke.position.copy(dir.clone().multiplyScalar(spokeMidR));
      spoke.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      wheel.add(spoke);

      // Handle peg — cylinder protruding toward viewer at rim
      const peg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.044, 0.28, 10),
        brassMat
      );
      peg.position.set(Math.cos(angle) * 2.0, Math.sin(angle) * 2.0, 0.06);
      peg.rotation.x = Math.PI / 2;
      wheel.add(peg);

      // Peg end cap
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 12), goldMat);
      cap.position.set(Math.cos(angle) * 2.0, Math.sin(angle) * 2.0, 0.20);
      wheel.add(cap);
    }

    scene.add(wheel);

    // ── Static Compass Rose (behind wheel) ────────────────────────
    const compassGroup = new THREE.Group();
    compassGroup.position.z = -0.3;

    const lineMat = new THREE.LineBasicMaterial({
      color: 0x9CCBE6,
      transparent: true,
      opacity: 0.14,
    });

    // 8 cardinal/intercardinal direction lines
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pts = [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.cos(a) * 3.5, Math.sin(a) * 3.5, 0),
      ];
      compassGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat
      ));
    }

    // Outer compass circle
    const circlePts = Array.from({ length: 129 }, (_, i) => {
      const a = (i / 128) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * 3.3, Math.sin(a) * 3.3, 0);
    });
    compassGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(circlePts),
      new THREE.LineBasicMaterial({ color: 0x9CCBE6, transparent: true, opacity: 0.07 })
    ));

    // Middle compass circle
    const midCirclePts = Array.from({ length: 129 }, (_, i) => {
      const a = (i / 128) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * 2.4, Math.sin(a) * 2.4, 0);
    });
    compassGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(midCirclePts),
      new THREE.LineBasicMaterial({ color: 0xC9922A, transparent: true, opacity: 0.08 })
    ));

    scene.add(compassGroup);

    // ── Particle Field ────────────────────────────────────────────
    const TOTAL = 5000;
    const positions = new Float32Array(TOTAL * 3);
    const colors    = new Float32Array(TOTAL * 3);

    const C_MAYA   = new THREE.Color('#9CCBE6');
    const C_ASTRAL = new THREE.Color('#377EA3');
    const C_GOLD   = new THREE.Color('#C9922A');
    const C_LGOLD  = new THREE.Color('#E8B84B');
    const C_WHITE  = new THREE.Color('#F2F2F2');

    for (let i = 0; i < TOTAL; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi   = Math.acos(2 * Math.random() - 1);
      const zone  = Math.random();

      let r: number;
      if (zone < 0.25) {
        r = 1.9 + Math.random() * 0.30; // glowing ring near wheel rim
      } else if (zone < 0.55) {
        r = 0.5 + Math.random() * 1.3;  // inner area
      } else {
        r = 2.6 + Math.random() * 2.2;  // outer starfield
      }

      positions[i * 3]     = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi) * 0.55; // flatten disk-like

      const col = r < 2.3
        ? [C_GOLD, C_LGOLD, C_MAYA, C_WHITE][Math.floor(Math.random() * 4)]
        : [C_MAYA, C_ASTRAL, C_WHITE][Math.floor(Math.random() * 3)];
      colors[i * 3]     = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    const dotCvs = document.createElement('canvas');
    dotCvs.width = 32; dotCvs.height = 32;
    const ctx2d = dotCvs.getContext('2d')!;
    const grd = ctx2d.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0,    'rgba(255,255,255,1)');
    grd.addColorStop(0.25, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.55, 'rgba(255,255,255,0.3)');
    grd.addColorStop(1,    'rgba(255,255,255,0)');
    ctx2d.fillStyle = grd;
    ctx2d.fillRect(0, 0, 32, 32);
    const particleTex = new THREE.CanvasTexture(dotCvs);

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
    const pMat = new THREE.PointsMaterial({
      map: particleTex,
      alphaTest: 0.15,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      sizeAttenuation: true,
      size: 0.021,
      depthWrite: false,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // ── Atmospheric Glow Disc ──────────────────────────────────────
    const glowCvs = document.createElement('canvas');
    glowCvs.width = 256; glowCvs.height = 256;
    const gc = glowCvs.getContext('2d')!;
    const glowGrd = gc.createRadialGradient(128, 128, 0, 128, 128, 128);
    glowGrd.addColorStop(0,   'rgba(201,146,42,0.30)');
    glowGrd.addColorStop(0.3, 'rgba(201,146,42,0.14)');
    glowGrd.addColorStop(0.6, 'rgba(55,126,163,0.08)');
    glowGrd.addColorStop(1,   'rgba(0,0,0,0)');
    gc.fillStyle = glowGrd;
    gc.fillRect(0, 0, 256, 256);
    const glowTex = new THREE.CanvasTexture(glowCvs);

    const glowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 9),
      new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false })
    );
    glowPlane.position.z = -0.8;
    scene.add(glowPlane);

    // ── Lighting ──────────────────────────────────────────────────
    scene.add(new THREE.AmbientLight(0x194E6B, 0.9));

    const goldLight = new THREE.PointLight(0xC9922A, 4.5, 14);
    goldLight.position.set(2, 2, 3);
    scene.add(goldLight);

    const blueLight = new THREE.PointLight(0x9CCBE6, 2.2, 10);
    blueLight.position.set(-3, -1, 4);
    scene.add(blueLight);

    const frontLight = new THREE.DirectionalLight(0xFFFFFF, 0.9);
    frontLight.position.set(0, 2, 5);
    scene.add(frontLight);

    // ── Mouse Parallax ─────────────────────────────────────────────
    let mx = 0, my = 0;
    const onMouseMove = (e: MouseEvent) => {
      mx = (e.clientX / window.innerWidth  - 0.5) * 2;
      my = -(e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', onMouseMove);

    // ── Resize ────────────────────────────────────────────────────
    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent?.offsetWidth  || window.innerWidth;
      const h = parent?.offsetHeight || window.innerHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement ?? document.body);
    requestAnimationFrame(resize);

    // ── Animate ───────────────────────────────────────────────────
    const clock = new THREE.Clock();
    let animId: number;

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      // Wheel: slow nautical rotation
      wheel.rotation.z = t * 0.20;

      // Particles: gentle counter-drift
      particles.rotation.z = -t * 0.025;
      particles.rotation.y =  t * 0.012;

      // Breathing opacity
      pMat.opacity = 0.70 + Math.sin(t * 0.45) * 0.10;

      // Gold light orbits like a lighthouse
      goldLight.position.x = Math.sin(t * 0.22) * 3.5;
      goldLight.position.z = 3.0 + Math.cos(t * 0.22) * 1.8;

      // Subtle glow pulse
      glowPlane.scale.x = 1.0 + Math.sin(t * 0.35) * 0.06;
      glowPlane.scale.y = 1.0 + Math.sin(t * 0.35) * 0.06;

      // Camera parallax
      camera.position.x += (mx * 0.25 - camera.position.x) * 0.025;
      camera.position.y += (my * 0.25 - camera.position.y) * 0.025;
      camera.lookAt(scene.position);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('mousemove', onMouseMove);
      ro.disconnect();
      renderer.dispose();
      pGeo.dispose(); pMat.dispose(); particleTex.dispose();
      brassMat.dispose(); goldMat.dispose(); rimMat.dispose();
      glowTex.dispose();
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
