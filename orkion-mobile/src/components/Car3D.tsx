/**
 * The car in three dimensions, with every part you can tap.
 *
 * This is the real thing the spec asks for: a WebGL scene, the owner's car in
 * the owner's paint, turned with one finger and zoomed with two. The twelve
 * parts the server tracks are spheres placed on the panel each one lives
 * behind, coloured by its real condition, and a tap raycasts to the nearest
 * one and reports it.
 *
 * The body is built from geometry rather than a downloaded model: a .glb per
 * body type would be several megabytes over a phone connection, and the demo
 * must open instantly on a cold install. Every proportion below is in metres,
 * so the car reads at the right size next to its own wheels.
 *
 * If the device gives us no GL context — an old phone, a driver that refuses
 * WebGL — this renders nothing and the caller falls back to the 2D diagram,
 * which stays the accessible path for anyone who cannot drag a model around.
 */
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  View,
} from "react-native";
import { GLView, ExpoWebGLRenderingContext } from "expo-gl";
import * as THREE from "three";
import { statusColor } from "@/theme";

export interface Car3DPart {
  key: string;
  label: string;
  status: string;
}

interface Props {
  parts: Car3DPart[];
  /** The car's own paint, where the server knows it. */
  paint?: string | null;
  selected?: string | null;
  onSelect?: (key: string | null) => void;
  /** Called once if the device cannot give us a WebGL context. */
  onUnsupported?: () => void;
}

/** The car's paint, as a colour the renderer can light. */
function bodyColour(paint?: string | null): number {
  const name = (paint || "").toLowerCase();
  const table: Array<[string, number]> = [
    ["white", 0xe9edf4],
    ["silver", 0xc9d0da],
    ["grey", 0x97a0ae],
    ["gray", 0x97a0ae],
    ["black", 0x2b303a],
    ["red", 0xcf3b33],
    ["blue", 0x2f6bf0],
    ["green", 0x1f9d6b],
    ["orange", 0xef7c26],
    ["brown", 0x7d6048],
  ];
  for (const [needle, hex] of table) if (name.includes(needle)) return hex;
  return 0x2f6bf0;
}

/**
 * Where each part sits on the car, in metres, with the nose at +X.
 *
 * The server's own x and y describe the car from above and cannot place a
 * part in depth, so each one is put on the panel it actually lives behind:
 * the engine bay items under the bonnet, the wipers at the base of the
 * screen, the brakes inside the wheel they stop, the suspension over the rear
 * axle. A part the server adds later that is not named here is laid out along
 * the centre line so it is still reachable.
 */
const SPOT: Record<string, [number, number, number]> = {
  // engine bay, sitting just proud of the bonnet deck
  coolant: [1.62, 1.09, -0.3],
  battery: [1.48, 1.09, 0.4],
  air_filter: [1.14, 1.09, 0.02],
  engine_oil: [1.8, 1.09, 0.18],
  brake_fluid: [1.0, 1.09, -0.46],

  wipers: [0.84, 1.17, 0.0],
  cabin_filter: [0.45, 1.32, 0.84],
  clutch: [0.3, 0.52, 0.93],
  suspension: [-1.34, 1.0, 0.58],

  // at the wheel each one belongs to: the pad inside the arch, the tyre low
  // on the wall, so the two never sit on the same point
  brake_pads: [1.34, 0.78, 0.99],
  tyre_front: [1.34, 0.18, 1.04],
  tyre_rear: [-1.34, 0.18, 1.04],
};

const MARKER_R = 0.155;

export default function Car3D({
  parts,
  paint,
  selected,
  onSelect,
  onUnsupported,
}: Props) {
  const [size, setSize] = useState({ w: 0, h: 0 });

  /* The scene lives outside React: the render loop mutates it sixty times a
     second, and routing that through state would re-render the tree just as
     often. Refs keep it to one draw call per frame. */
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const carRef = useRef<THREE.Group | null>(null);
  const markersRef = useRef<THREE.Mesh[]>([]);
  const sizeRef = useRef({ w: 0, h: 0 });

  /* The camera orbits the car: an angle around it, an angle above it, and a
     distance. A pan changes the angles, a pinch changes the distance. */
  const yaw = useRef(0.72);
  const pitch = useRef(0.34);
  const dist = useRef(9.4);
  const selectedRef = useRef<string | null>(selected ?? null);
  selectedRef.current = selected ?? null;

  const partsKey = parts.map((p) => `${p.key}:${p.status}`).join("|");

  /* Marker colours follow the part's real condition, so the model carries the
     same reading the health report does. */
  const colours = useMemo(() => {
    const out: Record<string, number> = {};
    for (const part of parts) {
      const tone = statusColor[part.status] ?? statusColor.good;
      out[part.key] = new THREE.Color(tone.fg).getHex();
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partsKey]);

  const placeCamera = useCallback(() => {
    const camera = cameraRef.current;
    if (!camera) return;
    const p = Math.max(-0.1, Math.min(1.05, pitch.current));
    const d = Math.max(6.5, Math.min(18, dist.current));
    camera.position.set(
      Math.cos(yaw.current) * Math.cos(p) * d,
      Math.sin(p) * d + 0.7,
      Math.sin(yaw.current) * Math.cos(p) * d
    );
    camera.lookAt(0, 0.78, 0);
  }, []);

  const onContextCreate = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;

      /* three wants a canvas it can measure and attach listeners to. On a
         phone there is none, so it gets an object that answers those few
         questions and ignores the rest. */
      const canvas = {
        width: w,
        height: h,
        style: {},
        clientWidth: w,
        clientHeight: h,
        addEventListener: () => {},
        removeEventListener: () => {},
        getContext: () => gl,
      } as unknown as HTMLCanvasElement;

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas,
          context: gl as unknown as WebGLRenderingContext,
          antialias: true,
          alpha: true,
        });
      } catch {
        onUnsupported?.();
        return;
      }
      renderer.setSize(w, h, false);
      renderer.setClearColor(0x000000, 0);

      const scene = new THREE.Scene();
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(32, w / h, 0.1, 100);
      cameraRef.current = camera;
      placeCamera();

      /* Light it like a showroom: a soft fill so no panel goes black, one key
         light that gives the body a highlight, and a low back light so the
         far side of the car does not disappear against the page. */
      scene.add(new THREE.HemisphereLight(0xffffff, 0xb6c0d2, 1.5));
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(4, 7, 5);
      scene.add(key);
      const back = new THREE.DirectionalLight(0xdfe6f2, 0.55);
      back.position.set(-5, 3, -4);
      scene.add(back);

      const car = new THREE.Group();
      carRef.current = car;
      scene.add(car);

      const paintMat = new THREE.MeshStandardMaterial({
        color: bodyColour(paint),
        metalness: 0.45,
        roughness: 0.38,
      });
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x2b3a52,
        metalness: 0.2,
        roughness: 0.1,
        transparent: true,
        opacity: 0.86,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: 0x242a33,
        roughness: 0.8,
      });
      const rubber = new THREE.MeshStandardMaterial({
        color: 0x14181f,
        roughness: 0.95,
      });
      const rim = new THREE.MeshStandardMaterial({
        color: 0xc8d0dc,
        metalness: 0.85,
        roughness: 0.3,
      });

      /** A rounded box, so the car has no razor edges. */
      const slab = (
        sx: number,
        sy: number,
        sz: number,
        pos: [number, number, number],
        mat: THREE.Material
      ) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
        mesh.position.set(...pos);
        car.add(mesh);
        return mesh;
      };

      // lower body, from bumper to bumper
      slab(4.3, 0.62, 1.78, [0, 0.62, 0], paintMat);
      // the sill line, a touch narrower so the body reads as two surfaces
      slab(4.1, 0.3, 1.84, [0, 0.46, 0], paintMat);
      // bonnet and boot decks
      slab(1.5, 0.22, 1.72, [1.3, 0.94, 0], paintMat);
      slab(1.0, 0.26, 1.72, [-1.6, 0.96, 0], paintMat);
      // the cabin, set in from the body sides
      slab(2.1, 0.58, 1.6, [-0.1, 1.2, 0], paintMat);
      // glasshouse
      slab(1.98, 0.42, 1.64, [-0.1, 1.3, 0], glassMat);
      // roof
      slab(1.9, 0.12, 1.6, [-0.15, 1.56, 0], paintMat);
      // windscreen, raked forward off the cabin
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 1.56), glassMat);
      screen.position.set(0.93, 1.26, 0);
      screen.rotation.z = -0.52;
      car.add(screen);
      // grille and bumpers
      slab(0.14, 0.26, 1.5, [2.14, 0.6, 0], trimMat);
      slab(0.2, 0.34, 1.78, [2.08, 0.38, 0], trimMat);
      slab(0.2, 0.34, 1.78, [-2.08, 0.42, 0], trimMat);
      // lamps
      const lampMat = new THREE.MeshStandardMaterial({
        color: 0xf2f6ff,
        emissive: 0x8899bb,
        emissiveIntensity: 0.5,
        roughness: 0.2,
      });
      const tailMat = new THREE.MeshStandardMaterial({
        color: 0xd8463c,
        emissive: 0x7a1a14,
        emissiveIntensity: 0.6,
        roughness: 0.3,
      });
      for (const z of [0.62, -0.62]) {
        slab(0.12, 0.2, 0.46, [2.12, 0.82, z], lampMat);
        slab(0.12, 0.2, 0.42, [-2.1, 0.86, z], tailMat);
      }
      // mirrors
      for (const z of [0.92, -0.92]) slab(0.22, 0.14, 0.14, [0.78, 1.2, z], trimMat);

      // wheels, one cylinder each with a rim face
      const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.26, 28);
      const rimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.28, 24);
      for (const x of [1.34, -1.34]) {
        for (const z of [0.9, -0.9]) {
          const tyre = new THREE.Mesh(wheelGeo, rubber);
          tyre.position.set(x, 0.46, z);
          tyre.rotation.x = Math.PI / 2;
          car.add(tyre);
          const face = new THREE.Mesh(rimGeo, rim);
          face.position.set(x, 0.46, z);
          face.rotation.x = Math.PI / 2;
          car.add(face);
        }
      }

      // the ground shadow, so the car sits on something
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(2.6, 40),
        new THREE.MeshBasicMaterial({
          color: 0x0f1b33,
          transparent: true,
          opacity: 0.1,
        })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.002;
      car.add(shadow);

      /* The parts. Each marker carries its key, so a raycast hit tells us
         which part was tapped without searching for it. */
      const markerGeo = new THREE.SphereGeometry(MARKER_R, 18, 14);
      const markers: THREE.Mesh[] = [];
      let spare = 0;
      for (const part of parts) {
        const at = SPOT[part.key];
        const pos: [number, number, number] = at ?? [
          1.6 - spare++ * 0.42,
          1.02,
          0,
        ];
        const mesh = new THREE.Mesh(
          markerGeo,
          new THREE.MeshStandardMaterial({
            color: colours[part.key] ?? 0x17a34a,
            emissive: colours[part.key] ?? 0x17a34a,
            emissiveIntensity: 0.45,
            roughness: 0.35,
          })
        );
        mesh.position.set(...pos);
        mesh.userData.partKey = part.key;
        car.add(mesh);
        markers.push(mesh);
      }
      markersRef.current = markers;

      const clock = new THREE.Clock();
      const draw = () => {
        requestAnimationFrame(draw);
        const t = clock.getElapsedTime();
        /* The chosen part pulses, so it is findable after the model has been
           turned away from where it was tapped. */
        for (const mesh of markers) {
          const on = mesh.userData.partKey === selectedRef.current;
          const s = on ? 1.35 + Math.sin(t * 4) * 0.18 : 1;
          mesh.scale.setScalar(s);
          (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = on
            ? 1
            : 0.45;
        }
        renderer.render(scene, camera);
        gl.endFrameEXP();
      };
      draw();
    },
    [colours, onUnsupported, paint, partsKey, placeCamera]
  );

  /** Turn a touch into a part, by firing a ray through the scene. */
  const pick = useCallback(
    (x: number, y: number) => {
      const camera = cameraRef.current;
      const { w, h } = sizeRef.current;
      if (!camera || !w || !h) return;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1),
        camera
      );
      const hit = ray.intersectObjects(markersRef.current, false)[0];
      const key = (hit?.object.userData.partKey as string) ?? null;
      /* A tap on the body, not on a part, clears the selection — the same
         gesture that closes the card on the 2D diagram. */
      onSelect?.(key && key === selectedRef.current ? null : key);
    },
    [onSelect]
  );

  const gesture = useMemo(() => {
    let lastX = 0;
    let lastY = 0;
    let startX = 0;
    let startY = 0;
    let pinch = 0;
    let moved = 0;

    const spread = (e: GestureResponderEvent) => {
      const t = e.nativeEvent.touches;
      if (t.length < 2) return 0;
      return Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        lastX = startX = e.nativeEvent.locationX;
        lastY = startY = e.nativeEvent.locationY;
        pinch = 0;
        moved = 0;
      },
      onPanResponderMove: (e) => {
        const touches = e.nativeEvent.touches;
        if (touches.length >= 2) {
          const now = spread(e);
          if (pinch) {
            // Spreading the fingers brings the car closer.
            dist.current = Math.max(6.5, Math.min(18, dist.current * (pinch / now)));
            placeCamera();
          }
          pinch = now;
          moved = 999;
          return;
        }
        pinch = 0;
        const x = e.nativeEvent.locationX;
        const y = e.nativeEvent.locationY;
        const dx = x - lastX;
        const dy = y - lastY;
        lastX = x;
        lastY = y;
        moved += Math.abs(dx) + Math.abs(dy);
        yaw.current -= dx * 0.01;
        pitch.current = Math.max(-0.1, Math.min(1.05, pitch.current + dy * 0.006));
        placeCamera();
      },
      onPanResponderRelease: (e) => {
        /* A drag turns the car; only a press that stayed put is a tap, or
           every attempt to rotate would also select a part. */
        if (moved < 12) pick(startX, startY);
      },
    });
  }, [pick, placeCamera]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    sizeRef.current = { w: width, h: height };
    setSize({ w: width, h: height });
    const camera = cameraRef.current;
    if (camera && width && height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  };

  return (
    <View style={styles.fill} onLayout={onLayout} {...gesture.panHandlers}>
      {size.w > 0 ? (
        <GLView style={styles.fill} onContextCreate={onContextCreate} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
