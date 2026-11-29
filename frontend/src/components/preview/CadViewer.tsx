import DxfParser from "dxf-parser";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

interface CadViewerProps {
  url: string;
  extension: string;
}

export function CadViewer({ url, extension }: CadViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#111720");

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 480;

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 10000);
    camera.position.set(120, 90, 140);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight.position.set(1, 2, 1.5);
    scene.add(dirLight);
    scene.add(new THREE.GridHelper(200, 20, 0x005a7e, 0x263240));

    const ext = extension.toLowerCase();
    const fitCameraToObject = (obj: THREE.Object3D) => {
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      obj.position.sub(center);
      const maxDim = Math.max(size.x, size.y, size.z, 1);
      camera.position.set(maxDim * 1.4, maxDim * 1.1, maxDim * 1.4);
      controls.target.set(0, 0, 0);
      controls.update();
    };

    let cancelled = false;
    (async () => {
      try {
        const material = new THREE.MeshStandardMaterial({
          color: 0x4db4d8,
          metalness: 0.25,
          roughness: 0.45,
        });

        const fetchChecked = async (label: string): Promise<Response> => {
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`Failed to load ${label} model (${res.status})`);
          }
          return res;
        };

        if (ext === "stl") {
          const buf = await (await fetchChecked("STL")).arrayBuffer();
          if (cancelled) return;
          const geometry = new STLLoader().parse(buf);
          const mesh = new THREE.Mesh(geometry, material);
          scene.add(mesh);
          fitCameraToObject(mesh);
        } else if (ext === "obj") {
          const text = await (await fetchChecked("OBJ")).text();
          if (cancelled) return;
          const obj = new OBJLoader().parse(text);
          obj.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              (child as THREE.Mesh).material = material;
            }
          });
          scene.add(obj);
          fitCameraToObject(obj);
        } else if (ext === "gltf" || ext === "glb") {
          const buf = await (await fetchChecked("GLTF/GLB")).arrayBuffer();
          if (cancelled) return;
          new GLTFLoader().parse(buf, "", (gltf) => {
            scene.add(gltf.scene);
            fitCameraToObject(gltf.scene);
          });
        } else if (ext === "dxf") {
          const text = await (await fetchChecked("DXF")).text();
          if (cancelled) return;
          const parsed = new DxfParser().parseSync(text);
          const group = new THREE.Group();
          const lineMat = new THREE.LineBasicMaterial({ color: 0x4db4d8 });
          for (const ent of parsed?.entities || []) {
            const verts = (ent as { vertices?: Array<{ x: number; y: number; z?: number }> }).vertices;
            if ((ent.type === "LINE" || ent.type === "LWPOLYLINE") && verts && verts.length >= 2) {
              const pts = verts.map((v) => new THREE.Vector3(v.x, v.y, v.z || 0));
              group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
            }
          }
          scene.add(group);
          fitCameraToObject(group);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to parse CAD file");
        }
      }
    })();

    let animId = 0;
    const renderLoop = () => {
      animId = requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      cancelled = true;
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
    };
  }, [extension, url]);

  if (error) {
    return (
      <div
        role="alert"
        style={{ padding: 32, textAlign: "center", color: "var(--as-danger)" }}
      >
        {error}
      </div>
    );
  }

  return <div ref={containerRef} style={{ width: "100%", height: "100%" }} />;
}
