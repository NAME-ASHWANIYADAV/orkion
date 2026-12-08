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
  // engine bay, sitting just proud of the bonnet
  coolant: [1.55, 1.0, -0.32],
  battery: [1.38, 1.0, 0.36],
  air_filter: [1.14, 1.0, 0.0],
  engine_oil: [1.66, 1.0, 0.16],
  brake_fluid: [1.0, 1.02, -0.44],

  wipers: [0.98, 1.07, 0.3],
  cabin_filter: [0.54, 1.3, 0.82],
  clutch: [0.35, 0.5, 0.95],
  suspension: [-1.34, 1.06, 0.48],

  // at the wheel each one belongs to: the pad up inside the arch, the tyre
  // low on the wall, so the two never sit on the same point
  brake_pads: [1.34, 0.84, 0.9],
  tyre_front: [1.34, 0.2, 1.0],
  tyre_rear: [-1.34, 0.2, 1.0],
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

      /* ── materials ──────────────────────────────────────────────────── */
      const paintMat = new THREE.MeshStandardMaterial({
        color: bodyColour(paint),
        metalness: 0.6,
        roughness: 0.28,
      });
      // Plain transparency, not transmission. A material with transmission
      // sends three.js down its transmission pass, which asks the GL context
      // for a multisampled render target — and expo-gl answers
      // "renderbufferStorageMultisample() isn't implemented yet", which kills
      // the app the moment Home draws the car. Opacity looks near enough on a
      // dark glasshouse and costs a pass rather than the whole app.
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x18212f,
        metalness: 0.1,
        roughness: 0.06,
        transparent: true,
        opacity: 0.68,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: 0x1d222b,
        roughness: 0.75,
        metalness: 0.2,
      });
      const chrome = new THREE.MeshStandardMaterial({
        color: 0x9aa5b6,
        metalness: 0.9,
        roughness: 0.34,
      });
      const plateMat = new THREE.MeshStandardMaterial({
        color: 0xf2f4f8,
        roughness: 0.6,
      });
      const rubber = new THREE.MeshStandardMaterial({
        color: 0x14181f,
        roughness: 0.95,
      });
      const lampMat = new THREE.MeshStandardMaterial({
        color: 0xdfe8f6,
        emissive: 0x7f93b4,
        emissiveIntensity: 0.3,
        roughness: 0.16,
        metalness: 0.1,
      });
      const tailMat = new THREE.MeshStandardMaterial({
        color: 0xd8463c,
        emissive: 0x8e1e16,
        emissiveIntensity: 0.8,
        roughness: 0.2,
      });

      /* ── the body ───────────────────────────────────────────────────────
         The car is one extruded silhouette rather than a pile of boxes: the
         side profile is drawn once with curves — bonnet, screen rake, roof,
         boot — and pushed through the car's width with a bevel, so every edge
         is rounded the way a pressed panel is. The wheel arches are part of
         that outline, arcs cut into the underside, which is why the wheels sit
         inside the body instead of beside it. */
      const HALF_W = 0.86;

      const profile = new THREE.Shape();
      profile.moveTo(2.12, 0.3);
      // underside, front to rear, arching over each wheel
      profile.lineTo(1.9, 0.3);
      profile.absarc(1.34, 0.3, 0.56, 0, Math.PI, false);
      profile.lineTo(-0.78, 0.3);
      profile.absarc(-1.34, 0.3, 0.56, 0, Math.PI, false);
      profile.lineTo(-2.12, 0.3);
      // rear end, boot, back screen
      profile.quadraticCurveTo(-2.3, 0.34, -2.28, 0.66);
      profile.lineTo(-2.24, 0.96);
      profile.quadraticCurveTo(-2.18, 1.06, -1.98, 1.07);
      profile.lineTo(-1.46, 1.08);
      // roof line
      profile.quadraticCurveTo(-1.02, 1.12, -0.82, 1.5);
      profile.lineTo(0.2, 1.56);
      // windscreen rake down onto the bonnet
      profile.quadraticCurveTo(0.62, 1.55, 0.96, 1.0);
      profile.lineTo(1.72, 0.94);
      // nose and front bumper
      profile.quadraticCurveTo(2.14, 0.92, 2.22, 0.68);
      profile.quadraticCurveTo(2.28, 0.4, 2.12, 0.3);

      const bodyGeo = new THREE.ExtrudeGeometry(profile, {
        depth: HALF_W * 2 - 0.16,
        bevelEnabled: true,
        bevelSize: 0.08,
        bevelThickness: 0.08,
        bevelSegments: 4,
        curveSegments: 18,
      });
      /* The extrusion grows along +Z from the plane it was drawn on, so it is
         pushed back by half its own width to sit on the car's centre line. */
      bodyGeo.translate(0, 0, -(HALF_W - 0.08));
      const bodyMesh = new THREE.Mesh(bodyGeo, paintMat);
      car.add(bodyMesh);

      /* The glasshouse is a second, narrower silhouette: windscreen, side
         windows and rear screen in one piece, set inside the roof so the
         pillars read as body colour on either side of it. */
      const glass = new THREE.Shape();
      glass.moveTo(0.92, 1.02);
      glass.quadraticCurveTo(0.6, 1.5, 0.22, 1.52);
      glass.lineTo(-0.8, 1.46);
      glass.quadraticCurveTo(-1.0, 1.1, -1.4, 1.04);
      glass.lineTo(0.92, 1.02);
      /* The body is solid, so glass drawn inside it would never be seen. It is
         extruded a shade wider than the car and stands just proud of each
         flank, which is also how a real window sits in its rubber. */
      const glassGeo = new THREE.ExtrudeGeometry(glass, {
        depth: 1.78,
        bevelEnabled: false,
        curveSegments: 16,
      });
      glassGeo.translate(0, 0, -0.89);
      car.add(new THREE.Mesh(glassGeo, glassMat));

      /** A thin slab, for the details that are genuinely flat. */
      const slab = (
        sx: number,
        sy: number,
        sz: number,
        pos: [number, number, number],
        mat: THREE.Material,
        rotZ = 0
      ) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
        mesh.position.set(...pos);
        mesh.rotation.z = rotZ;
        car.add(mesh);
        return mesh;
      };

      // the pillar between the front and rear side windows
      for (const z of [0.79, -0.79]) slab(0.07, 0.46, 0.06, [-0.32, 1.26, z], paintMat);

      /* ── the face ─────────────────────────────────────────────────────── */
      // grille, with a chrome bar across it
      slab(0.1, 0.26, 1.34, [2.22, 0.66, 0], trimMat);
      slab(0.06, 0.07, 1.3, [2.26, 0.72, 0], chrome);
      // lower air intake
      slab(0.12, 0.17, 1.1, [2.18, 0.42, 0], trimMat);
      // bumpers
      slab(0.16, 0.2, 1.68, [2.14, 0.38, 0], trimMat);
      slab(0.16, 0.2, 1.68, [-2.2, 0.4, 0], trimMat);
      // number plates
      slab(0.04, 0.13, 0.5, [2.24, 0.44, 0], plateMat);
      slab(0.04, 0.13, 0.5, [-2.3, 0.62, 0], plateMat);

      // head and tail lamps, wrapped round each corner
      for (const z of [0.56, -0.56]) {
        const head = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.13, 0.34),
          lampMat
        );
        head.position.set(2.1, 0.84, z);
        head.rotation.y = z > 0 ? -0.22 : 0.22;
        car.add(head);

        const tail = new THREE.Mesh(
          new THREE.BoxGeometry(0.09, 0.16, 0.32),
          tailMat
        );
        tail.position.set(-2.19, 0.88, z);
        tail.rotation.y = z > 0 ? 0.2 : -0.2;
        car.add(tail);
      }
      // fog lamps
      for (const z of [0.62, -0.62]) slab(0.05, 0.07, 0.12, [2.14, 0.38, z], lampMat);

      /* ── the sides ────────────────────────────────────────────────────── */
      for (const z of [HALF_W + 0.02, -(HALF_W + 0.02)]) {
        // door shut lines
        slab(0.025, 0.5, 0.03, [0.34, 0.86, z], trimMat);
        slab(0.025, 0.5, 0.03, [-0.9, 0.86, z], trimMat);
        // handles
        slab(0.2, 0.06, 0.05, [-0.05, 1.0, z], chrome);
        slab(0.2, 0.06, 0.05, [-1.25, 1.0, z], chrome);
        // the crease along the doors
        slab(2.2, 0.022, 0.02, [-0.4, 0.74, z], trimMat);
        // sill
        slab(2.5, 0.1, 0.06, [-0.3, 0.36, z], trimMat);
      }
      // mirrors, on a stalk
      for (const z of [0.9, -0.9]) {
        slab(0.1, 0.05, 0.14, [0.72, 1.12, z], trimMat);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.1), paintMat);
        cap.position.set(0.68, 1.14, z > 0 ? z + 0.12 : z - 0.12);
        car.add(cap);
      }

      /* ── roof and tail ────────────────────────────────────────────────── */
      // wipers, parked at the base of the screen
      for (const z of [0.3, -0.26]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.03), trimMat);
        arm.position.set(1.0, 1.0, z);
        arm.rotation.z = 0.12;
        car.add(arm);
      }
      // a shark-fin aerial
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 4), trimMat);
      fin.position.set(-0.95, 1.56, 0);
      fin.rotation.y = Math.PI / 4;
      car.add(fin);
      // boot lip and exhaust
      slab(0.12, 0.05, 1.3, [-2.16, 1.1, 0], paintMat);
      const pipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.18, 14),
        chrome
      );
      pipe.position.set(-2.26, 0.3, 0.52);
      pipe.rotation.z = Math.PI / 2;
      car.add(pipe);

      /* ── wheels ───────────────────────────────────────────────────────── */
      const tyreGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.3, 32);
      const hubGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.32, 24);
      const capGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.34, 16);
      const spokeGeo = new THREE.BoxGeometry(0.42, 0.07, 0.06);
      for (const x of [1.34, -1.34]) {
        for (const z of [HALF_W, -HALF_W]) {
          const wheel = new THREE.Group();
          wheel.position.set(x, 0.5, z);
          wheel.rotation.x = Math.PI / 2;

          wheel.add(new THREE.Mesh(tyreGeo, rubber));
          wheel.add(new THREE.Mesh(hubGeo, chrome));
          wheel.add(new THREE.Mesh(capGeo, trimMat));
          // five spokes, so the wheel turns into something when you zoom in
          for (let i = 0; i < 5; i += 1) {
            const spoke = new THREE.Mesh(spokeGeo, chrome);
            spoke.rotation.y = (i * Math.PI * 2) / 5;
            spoke.position.y = z > 0 ? 0.03 : -0.03;
            wheel.add(spoke);
          }
          car.add(wheel);
        }
      }

      // the ground shadow, so the car sits on something
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(2.7, 48),
        new THREE.MeshBasicMaterial({
          color: 0x0f1b33,
          transparent: true,
          opacity: 0.11,
        })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.004;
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
