"use client";

import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Group } from "three";
import type { AgenteOficina } from "@/lib/oficina/datos";
import { AREAS_OFICINA, centroZona, COLOR_ESTADO, distancia, ETIQUETA_ZONA, posicionesObjetivo, TAMANO_ZONA, type AreaOficina, type EstadoVisible, type Punto } from "@/lib/oficina/escena";

// Oficina Zilonix en 3D (isométrica, low-poly, colores claros). Todo son
// formas básicas (cajas, cilindros, esferas): ningún modelo pesado. Solo se
// carga en /superadmin/oficina (import dinámico, sin servidor). La posición y
// el estado de cada agente los decide lib/oficina/escena.ts; acá solo se dibuja.
const COLOR_ZONA: Record<AreaOficina, string> = {
  consejo: "#dbe7ff",
  comunidad: "#ffe3ec",
  bodega: "#fff1d6",
  finanzas: "#dff5e3",
  plataforma: "#e6e1ff",
  operacion: "#d9f1f7",
  calidad: "#f4e8d9",
  seguridad: "#ffdede",
  alianzas: "#e9f0d4",
};
const COLOR_CUERPO: Record<string, string> = { anthropic: "#d97757", xai: "#4b5563", openai: "#10a37f" };
const VELOCIDAD = 2.2; // unidades por segundo

function Zona({ area }: { area: AreaOficina }) {
  const c = centroZona(area);
  const { ancho, fondo } = TAMANO_ZONA;
  return (
    <group position={[c.x, 0, c.z]}>
      <mesh position={[0, 0.05, 0]}>
        <boxGeometry args={[ancho - 0.2, 0.1, fondo - 0.2]} />
        <meshStandardMaterial color={COLOR_ZONA[area]} />
      </mesh>
      {area === "consejo" && (
        <mesh position={[0, 0.35, 0]}>
          <cylinderGeometry args={[1.2, 1.2, 0.12, 24]} />
          <meshStandardMaterial color="#8aa4d6" />
        </mesh>
      )}
      <Html position={[-ancho / 2 + 0.5, 0.15, -fondo / 2 + 0.35]} style={{ pointerEvents: "none" }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: "#334155", background: "rgba(255,255,255,0.85)", padding: "1px 6px", borderRadius: 4, whiteSpace: "nowrap" }}>{ETIQUETA_ZONA[area]}</div>
      </Html>
    </group>
  );
}

function Muneco({ agente, objetivo, seleccionado, alClick }: { agente: AgenteOficina; objetivo: Punto; seleccionado: boolean; alClick: () => void }) {
  const grupo = useRef<Group>(null);
  const posicion = useRef<Punto>(objetivo);
  const [caminando, setCaminando] = useState(false);
  const caminandoRef = useRef(false);

  useFrame((_, delta) => {
    if (!grupo.current) return;
    const falta = distancia(posicion.current, objetivo);
    if (falta > 0.04) {
      const paso = Math.min(falta, VELOCIDAD * delta);
      posicion.current = { x: posicion.current.x + ((objetivo.x - posicion.current.x) / falta) * paso, z: posicion.current.z + ((objetivo.z - posicion.current.z) / falta) * paso };
      // Un pequeño balanceo mientras camina.
      grupo.current.position.y = Math.abs(Math.sin(performance.now() / 120)) * 0.08;
    } else {
      posicion.current = objetivo;
      grupo.current.position.y = 0;
    }
    grupo.current.position.x = posicion.current.x;
    grupo.current.position.z = posicion.current.z;
    const enMovimiento = distancia(posicion.current, objetivo) > 0.04;
    if (enMovimiento !== caminandoRef.current) {
      caminandoRef.current = enMovimiento;
      setCaminando(enMovimiento);
    }
  });

  const estadoMostrado: EstadoVisible = caminando && agente.estado !== "error" && agente.estado !== "apagado" ? "caminando" : agente.estado;
  const color = COLOR_ESTADO[estadoMostrado];
  return (
    <group
      ref={grupo}
      position={[objetivo.x, 0, objetivo.z]}
      onClick={(e) => {
        e.stopPropagation();
        alClick();
      }}
    >
      <mesh position={[0, 0.55, 0]}>
        <cylinderGeometry args={[0.22, 0.28, 0.8, 8]} />
        <meshStandardMaterial color={agente.activo ? (COLOR_CUERPO[agente.proveedor] ?? "#64748b") : "#cbd5e1"} />
      </mesh>
      <mesh position={[0, 1.15, 0]}>
        <sphereGeometry args={[0.21, 12, 12]} />
        <meshStandardMaterial color="#f5d6b8" />
      </mesh>
      {seleccionado && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.45, 0.55, 24]} />
          <meshBasicMaterial color="#2563eb" />
        </mesh>
      )}
      <Html position={[0, 1.75, 0]} center style={{ pointerEvents: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4, background: "rgba(255,255,255,0.92)", padding: "1px 6px", borderRadius: 10, fontSize: 11, fontWeight: 600, color: "#0f172a", whiteSpace: "nowrap", boxShadow: "0 1px 3px rgba(0,0,0,.2)" }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: color, display: "inline-block" }} />
          {agente.nombre}
        </div>
      </Html>
    </group>
  );
}

// Cuando cambia el área en foco, la cámara se centra en ella (y acerca).
function Controles({ foco }: { foco: AreaOficina | null }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    const c = controls as unknown as { target: { set: (x: number, y: number, z: number) => void }; update: () => void } | null;
    if (!c) return;
    const centro = foco ? centroZona(foco) : { x: 0, z: 0 };
    c.target.set(centro.x, 0, centro.z);
    camera.zoom = foco ? 78 : 38;
    camera.updateProjectionMatrix();
    c.update();
  }, [foco, camera, controls]);
  return <OrbitControls makeDefault enableRotate enableZoom enablePan maxPolarAngle={Math.PI / 2.15} minZoom={18} maxZoom={140} />;
}

export default function EscenaOficina({ agentes, seleccionadoId, foco, alSeleccionar }: { agentes: AgenteOficina[]; seleccionadoId: string | null; foco: AreaOficina | null; alSeleccionar: (id: string | null) => void }) {
  const objetivos = useMemo(() => posicionesObjetivo(agentes.map((a) => ({ id: a.id, area: a.area, estado: a.estado }))), [agentes]);
  return (
    <Canvas orthographic camera={{ position: [16, 16, 16], zoom: 38, near: -100, far: 200 }} dpr={[1, 2]} style={{ background: "linear-gradient(#f8fafc, #e8eef7)" }} onPointerMissed={() => alSeleccionar(null)}>
      <ambientLight intensity={1.05} />
      <directionalLight position={[8, 14, 6]} intensity={0.9} />
      <mesh position={[0, -0.02, 0]}>
        <boxGeometry args={[21.5, 0.04, 17.4]} />
        <meshStandardMaterial color="#f1f5f9" />
      </mesh>
      {AREAS_OFICINA.map((area) => (
        <Zona key={area} area={area} />
      ))}
      {agentes.map((a) => (
        <Muneco key={a.id} agente={a} objetivo={objetivos.get(a.id) ?? { x: 0, z: 0 }} seleccionado={a.id === seleccionadoId} alClick={() => alSeleccionar(a.id)} />
      ))}
      <Controles foco={foco} />
    </Canvas>
  );
}
