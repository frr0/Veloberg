import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { RoadQuality, RoadTheme, RoadWorld } from './roadScene/types';
import { THEME_PALETTES } from './roadScene/palettes';
import { buildRoadAndTerrain, createLoopCurve } from './roadScene/terrain';
import { worldShape } from '../services/fit/worldShapes';
import { createBuildingTextures, createRoadTexture } from './roadScene/textures';
import { seededRandom, slopeLift } from '../utils/roadSceneMath';
import { createAlpsRace } from './alpsRace';
import { addEiffelTower } from './roadScene/landmarks';
import { createCyclistRig, type CyclistRig, updateArticulatedLeg } from './roadScene/cyclist';

export type { RoadQuality, RoadTheme, RoadWorld };

interface RoadScene3DProps {
  /** Current speed in km/h (strictly drives forward movement; 0 = completely stopped) */
  speedKmh: number;
  /** Visual lighting/atmosphere theme */
  theme: RoadTheme;
  /** Eco caps DPR=1, disables AA, targets ~30fps; Normal uses up to 1.5 DPR & 60fps */
  quality: RoadQuality;
  /** Scenic world/city */
  world: RoadWorld;
  /**
   * Where the rider is on the loop, 0-1, from the distance ridden. The scene
   * follows it so the climb on screen is the one the trainer feels.
   */
  routeProgress?: number;
}

export const RoadScene3D: React.FC<RoadScene3DProps> = React.memo(({
  speedKmh,
  theme,
  quality,
  world,
  routeProgress,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  // The ride's position arrives once a second; remember when, so the scene can
  // tell where the rider is now and not pull back to where they were.
  const routeProgressRef = useRef({ value: routeProgress, at: 0 });
  if (routeProgressRef.current.value !== routeProgress) {
    routeProgressRef.current = { value: routeProgress, at: performance.now() };
  }

  const speedKmhRef = useRef(speedKmh);
  const qualityRef = useRef<RoadQuality>(quality);
  speedKmhRef.current = speedKmh;
  qualityRef.current = quality;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const palette = THEME_PALETTES[theme];
    const isEco = qualityRef.current === 'eco';
    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // 1. Renderer
    const renderer = new THREE.WebGLRenderer({
      antialias: !isEco,
      powerPreference: isEco ? 'low-power' : 'default',
      stencil: false,
      depth: true,
    });
    renderer.setPixelRatio(isEco ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(container.clientWidth || 640, container.clientHeight || 360);
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // 2. Scene & Fog
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);
    scene.background = new THREE.Color(palette.fogColor);

    // 3. Camera
    const camera = new THREE.PerspectiveCamera(
      62,
      (container.clientWidth || 640) / Math.max(1, container.clientHeight || 360),
      0.5,
      1400
    );

    // 4. Sky Dome
    const skyGeo = track(new THREE.SphereGeometry(540, 12, 8));
    const skyMat = track(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTopColor: { value: new THREE.Color(palette.skyTop) },
          uHorizonColor: { value: new THREE.Color(palette.skyHorizon) },
        },
        vertexShader: `
          varying vec3 vLocalPos;
          void main() {
            vLocalPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uTopColor;
          uniform vec3 uHorizonColor;
          varying vec3 vLocalPos;
          void main() {
            float h = clamp(normalize(vLocalPos).y, 0.0, 1.0);
            vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.55));
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.renderOrder = -1; // always behind the ground, however far it reaches
    scene.add(skyDome);

    const sunDisc = new THREE.Mesh(
      track(new THREE.CircleGeometry(18, 12)),
      track(
        new THREE.MeshBasicMaterial({
          color: palette.sunDiscColor,
          fog: false,
          depthWrite: false,
        })
      )
    );
    sunDisc.position.set(...palette.sunPos);
    skyDome.add(sunDisc);

    // 5. Lights
    scene.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity));
    const sunLight = new THREE.DirectionalLight(palette.sunColor, palette.sunIntensity);
    sunLight.position.set(...palette.sunPos);
    scene.add(sunLight);

    const headlight = palette.isNight ? new THREE.PointLight(0xfff4d6, 2.6, 52, 1.4) : null;
    if (headlight) scene.add(headlight);

    // 6. Road & Ground
    const curve = createLoopCurve(world);
    const totalLoopLength = curve.getLength();
    const { maxRadius } = worldShape(world);
    const roadHalfWidth =
      world === 'city'
        ? 7
        : world === 'paris'
        ? 6
        : world === 'coast'
        ? 4.2
        : world === 'alps'
        ? 3.2
        : world === 'cross'
        ? 2.6
        : 3.4;
    // About one road section every 8 m (4 m at normal quality): smooth curves, few triangles.
    const roadSegments = Math.ceil(totalLoopLength / (isEco ? 8 : 4));
    const { roadGeo, terrainGeo } = buildRoadAndTerrain(curve, roadSegments, roadHalfWidth, 92, world);
    track(roadGeo);
    track(terrainGeo);

    const roadTex = track(createRoadTexture(world, renderer.capabilities.getMaxAnisotropy()));
    const roadMat = track(new THREE.MeshLambertMaterial({ map: roadTex }));
    scene.add(new THREE.Mesh(roadGeo, roadMat));

    const groundColor =
      world === 'city' || world === 'paris'
        ? palette.isNight
          ? 0x24262e
          : 0x949088
        : world === 'coast'
        ? palette.isNight
          ? 0x3a3a2e
          : 0xd8c79a
        : palette.isNight
        ? 0x1a3326
        : theme === 'golden'
        ? 0x7c8c2e
        : theme === 'mist'
        ? 0x4b7748
        : 0x5c9e31;

    const terrainMat = track(
      new THREE.MeshLambertMaterial({
        color:
          world === 'alps' || world === 'cross'
            ? palette.isNight
              ? 0x4a5568
              : theme === 'golden'
              ? 0xffe0b0
              : 0xffffff
            : groundColor,
        vertexColors: true,
        flatShading: true,
      })
    );
    scene.add(new THREE.Mesh(terrainGeo, terrainMat));

    // Coast: the sea all round, just below the beach.
    if (world === 'coast') {
      const sea = new THREE.Mesh(
        track(new THREE.CircleGeometry(maxRadius + 900, 48)),
        track(
          new THREE.MeshLambertMaterial({
            color: palette.isNight ? 0x0b2236 : theme === 'golden' ? 0x2f6f8f : 0x2b86b5,
          })
        )
      );
      sea.rotation.x = -Math.PI / 2;
      sea.position.y = -2.4;
      scene.add(sea);
    }

    // Helper objects for instanced placement
    const rand = seededRandom(
      world === 'city' ? 303 : world === 'paris' ? 909 : world === 'alps' ? 77 : world === 'coast' ? 55 : world === 'cross' ? 31 : 42
    );
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const pPos = new THREE.Vector3();
    const pTan = new THREE.Vector3();
    const pRight = new THREE.Vector3();

    // Moves the cars of the city every frame (null elsewhere).
    let updateTraffic: ((dtSec: number) => void) | null = null;

    // Race day: on the Alpine pass (fans, barriers, signs, the TV motorbike) and
    // on the cyclocross course (fans behind the tape, snow falling).
    const alpsRace =
      world === 'alps' || world === 'cross'
        ? createAlpsRace({
            variant: world,
            scene,
            curve,
            loopLength: totalLoopLength,
            roadHalfWidth,
            isNight: palette.isNight,
            isEco,
            track,
          })
        : null;

    // 7. World-Specific Props
    if (world === 'valley' || world === 'alps' || world === 'coast' || world === 'cross') {
      const treeCount = world === 'coast' ? 70 : world === 'alps' ? 170 : 140;
      const conifers = world === 'alps' || world === 'cross';
      const trunkGeo = track(new THREE.BoxGeometry(0.65, 3.2, 0.65));
      const trunkMat = track(
        new THREE.MeshLambertMaterial({
          color: palette.isNight ? 0x261a12 : 0x6b4423,
          flatShading: true,
        })
      );
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);

      const leafCountA = Math.floor(treeCount / 2);
      const leafCountB = treeCount - leafCountA;
      // Alps: conifers only. Valley and coast: a mix of round and pointed crowns.
      const leafGeoA = track(
        conifers ? new THREE.ConeGeometry(2.0, 6.2, 5) : new THREE.BoxGeometry(3.2, 3.4, 3.2)
      );
      const leafGeoB = track(new THREE.ConeGeometry(2.3, 5.4, 5));
      const leafMatA = track(
        new THREE.MeshLambertMaterial({
          color: palette.isNight ? 0x132e22 : 0x2d6a30,
          flatShading: true,
        })
      );
      const leafMatB = track(
        new THREE.MeshLambertMaterial({
          // Cyclocross: half the pines are white with snow.
          color: world === 'cross' ? (palette.isNight ? 0x8a9bb0 : 0xe6edf4) : palette.isNight ? 0x1b3d2e : 0x3f8f3a,
          flatShading: true,
        })
      );
      const leavesA = new THREE.InstancedMesh(leafGeoA, leafMatA, leafCountA);
      const leavesB = new THREE.InstancedMesh(leafGeoB, leafMatB, leafCountB);

      let idxA = 0;
      let idxB = 0;
      for (let i = 0; i < treeCount; i++) {
        const t = (i / treeCount + (rand() - 0.5) * 0.005 + 1) % 1;
        curve.getPointAt(t, pPos);
        curve.getTangentAt(t, pTan).normalize();
        pRight.crossVectors(pTan, up).normalize();

        const side = rand() > 0.5 ? 1 : -1;
        // Cyclocross: trees stand behind the crowd and the tents.
        const dist = roadHalfWidth + (world === 'cross' ? 12 : 4.5) + rand() * 34;
        const scale = 0.75 + rand() * 0.85;
        const yLift = slopeLift(world, dist, roadHalfWidth);

        const x = pPos.x + pRight.x * side * dist;
        const y = pPos.y + yLift;
        const z = pPos.z + pRight.z * side * dist;

        dummy.position.set(x, y + 1.5 * scale, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        if (i % 2 === 0 && idxA < leafCountA) {
          dummy.position.set(x, y + 4.0 * scale, z);
          dummy.updateMatrix();
          leavesA.setMatrixAt(idxA++, dummy.matrix);
        } else if (idxB < leafCountB) {
          dummy.position.set(x, y + 4.8 * scale, z);
          dummy.updateMatrix();
          leavesB.setMatrixAt(idxB++, dummy.matrix);
        }
      }
      trunks.instanceMatrix.needsUpdate = true;
      leavesA.instanceMatrix.needsUpdate = true;
      leavesB.instanceMatrix.needsUpdate = true;
      scene.add(trunks, leavesA, leavesB);

      // Roadside posts in the valley and by the sea; a metal guard rail on the pass.
      if (world === 'alps') {
        const railStep = isEco ? 8 : 4;
        const railCount = Math.floor(totalLoopLength / railStep);
        const railMat = track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x64748b : 0xcbd5e1 }));
        const rails = new THREE.InstancedMesh(track(new THREE.BoxGeometry(0.06, 0.32, 1)), railMat, railCount * 2);
        const railPosts = new THREE.InstancedMesh(
          track(new THREE.BoxGeometry(0.12, 0.75, 0.12)),
          railMat,
          railCount * 2
        );
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        let n = 0;
        for (let i = 0; i < railCount; i++) {
          // Crowd barriers take the place of the rail near the top.
          if (alpsRace?.isFenced(i * railStep)) continue;
          for (const side of [1, -1]) {
            const ua = (i * railStep) / totalLoopLength;
            const ub = Math.min(1, ((i + 1) * railStep) / totalLoopLength);
            curve.getPointAt(ua, pPos);
            curve.getTangentAt(ua, pTan).normalize();
            pRight.crossVectors(pTan, up).normalize();
            a.set(pPos.x + pRight.x * side * (roadHalfWidth + 0.6), pPos.y, pPos.z + pRight.z * side * (roadHalfWidth + 0.6));
            curve.getPointAt(ub % 1, pPos);
            curve.getTangentAt(ub % 1, pTan).normalize();
            pRight.crossVectors(pTan, up).normalize();
            b.set(pPos.x + pRight.x * side * (roadHalfWidth + 0.6), pPos.y, pPos.z + pRight.z * side * (roadHalfWidth + 0.6));

            dummy.position.set(a.x, a.y + 0.38, a.z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            railPosts.setMatrixAt(n, dummy.matrix);

            dummy.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.62, (a.z + b.z) / 2);
            dummy.lookAt(b.x, b.y + 0.62, b.z);
            dummy.scale.set(1, 1, a.distanceTo(b));
            dummy.updateMatrix();
            rails.setMatrixAt(n, dummy.matrix);
            n++;
          }
        }
        rails.count = n;
        railPosts.count = n;
        rails.instanceMatrix.needsUpdate = true;
        railPosts.instanceMatrix.needsUpdate = true;
        scene.add(rails, railPosts);
      }

      // Valley: farmhouses with red roofs and wooden fences along the fields.
      if (world === 'valley') {
        const houseCount = 22;
        const houses = new THREE.InstancedMesh(
          track(new THREE.BoxGeometry(1, 1, 1)),
          track(
            new THREE.MeshLambertMaterial({
              color: palette.isNight ? 0x6b6457 : 0xf1e7d0,
              emissive: palette.isNight ? new THREE.Color(0x3a2a10) : new THREE.Color(0x000000),
              flatShading: true,
            })
          ),
          houseCount
        );
        const roofs = new THREE.InstancedMesh(
          track(new THREE.ConeGeometry(0.78, 0.5, 4)),
          track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x4a1d16 : 0xb4442f, flatShading: true })),
          houseCount
        );
        for (let i = 0; i < houseCount; i++) {
          const u = (i + 0.5 + (rand() - 0.5) * 0.6) / houseCount;
          curve.getPointAt(u, pPos);
          curve.getTangentAt(u, pTan).normalize();
          pRight.crossVectors(pTan, up).normalize();
          const side = rand() > 0.5 ? 1 : -1;
          const dist = roadHalfWidth + 16 + rand() * 30;
          const w = 7 + rand() * 4;
          const d = 9 + rand() * 5;
          const h = 4.5 + rand() * 2;
          const y = pPos.y + slopeLift(world, dist, roadHalfWidth);
          const yaw = Math.atan2(pTan.x, pTan.z) + (rand() - 0.5) * 0.4;
          const x = pPos.x + pRight.x * side * dist;
          const z = pPos.z + pRight.z * side * dist;
          dummy.position.set(x, y + h / 2 - 0.6, z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(w, h, d);
          dummy.updateMatrix();
          houses.setMatrixAt(i, dummy.matrix);
          dummy.position.set(x, y + h - 0.6 + (h * 0.55) / 2, z);
          dummy.rotation.set(0, yaw + Math.PI / 4, 0);
          dummy.scale.set(w * 1.05, h * 0.55, d * 1.05);
          dummy.updateMatrix();
          roofs.setMatrixAt(i, dummy.matrix);
        }
        houses.instanceMatrix.needsUpdate = true;
        roofs.instanceMatrix.needsUpdate = true;
        scene.add(houses, roofs);

        // Fences on stretches of both sides, one rail every 3 m.
        const fenceStep = 3;
        const fenceSlots = Math.floor(totalLoopLength / fenceStep);
        const fenceMat = track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x3b2a1c : 0x8a6a46 }));
        const fencePosts = new THREE.InstancedMesh(track(new THREE.BoxGeometry(0.12, 1.1, 0.12)), fenceMat, fenceSlots * 2);
        const fenceRails = new THREE.InstancedMesh(track(new THREE.BoxGeometry(0.06, 0.1, fenceStep)), fenceMat, fenceSlots * 2);
        let f = 0;
        for (let i = 0; i < fenceSlots; i++) {
          const u = (i * fenceStep) / totalLoopLength;
          // Fenced fields come and go along the road.
          if (Math.sin(u * Math.PI * 2 * 9) < -0.2) continue;
          curve.getPointAt(u, pPos);
          curve.getTangentAt(u, pTan).normalize();
          pRight.crossVectors(pTan, up).normalize();
          const yaw = Math.atan2(pTan.x, pTan.z);
          for (const side of [1, -1]) {
            const off = roadHalfWidth + 2.2;
            const x = pPos.x + pRight.x * side * off;
            const z = pPos.z + pRight.z * side * off;
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.position.set(x, pPos.y + 0.5, z);
            dummy.updateMatrix();
            fencePosts.setMatrixAt(f, dummy.matrix);
            dummy.position.set(x + pTan.x * fenceStep * 0.5, pPos.y + 0.85, z + pTan.z * fenceStep * 0.5);
            dummy.updateMatrix();
            fenceRails.setMatrixAt(f, dummy.matrix);
            f++;
          }
        }
        fencePosts.count = f;
        fenceRails.count = f;
        fencePosts.instanceMatrix.needsUpdate = true;
        fenceRails.instanceMatrix.needsUpdate = true;
        scene.add(fencePosts, fenceRails);
      }

      const postCount = world === 'alps' || world === 'cross' ? 0 : 96;
      const posts = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(0.18, 0.9, 0.18)),
        track(new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })),
        postCount
      );
      for (let i = 0; i < postCount; i++) {
        const t = i / postCount;
        curve.getPointAt(t, pPos);
        curve.getTangentAt(t, pTan).normalize();
        pRight.crossVectors(pTan, up).normalize();
        const side = i % 2 === 0 ? 1 : -1;
        dummy.position.set(
          pPos.x + pRight.x * side * (roadHalfWidth + 0.8),
          pPos.y + 0.45,
          pPos.z + pRight.z * side * (roadHalfWidth + 0.8)
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);
      }
      posts.instanceMatrix.needsUpdate = true;
      scene.add(posts);

      // Mountains beyond the loop: high and snow-capped in the Alps. The sea has
      // rounded islands instead.
      const mtnCount = world === 'coast' ? 0 : 26;
      const mtnHeight = world === 'alps' ? 2.3 : world === 'cross' ? 0.55 : 1;
      if (world === 'coast') {
        const islandCount = 9;
        const islands = new THREE.InstancedMesh(
          track(new THREE.IcosahedronGeometry(1, 1)),
          track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x1c2b22 : 0x5f8f4e, flatShading: true })),
          islandCount
        );
        for (let i = 0; i < islandCount; i++) {
          const a = (i / islandCount) * Math.PI * 2 + rand() * 0.4;
          const dist = maxRadius + 320 + rand() * 380;
          const r = 50 + rand() * 90;
          dummy.position.set(Math.cos(a) * dist, -4, Math.sin(a) * dist);
          dummy.rotation.set(0, rand() * Math.PI, 0);
          dummy.scale.set(r, 14 + rand() * 26, r * (0.6 + rand() * 0.5));
          dummy.updateMatrix();
          islands.setMatrixAt(i, dummy.matrix);
        }
        islands.instanceMatrix.needsUpdate = true;
        scene.add(islands);
      }
      const mountains = new THREE.InstancedMesh(
        track(new THREE.ConeGeometry(70, 95, 5)),
        track(
          new THREE.MeshLambertMaterial({
            color: palette.isNight ? 0x1e293b : 0x64748b,
            flatShading: true,
          })
        ),
        mtnCount
      );
      const snowCaps =
        world === 'alps' || world === 'cross'
          ? new THREE.InstancedMesh(
              track(new THREE.ConeGeometry(70 * 0.38, 95 * 0.36, 5)),
              track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x94a3b8 : 0xf8fafc, flatShading: true })),
              mtnCount
            )
          : null;
      const baseY = world === 'coast' ? -6 : -12;
      for (let i = 0; i < mtnCount; i++) {
        const a = (i / mtnCount) * Math.PI * 2;
        const dist = maxRadius + 260 + rand() * 140;
        const sx = (0.8 + rand() * 1.1) * (world === 'alps' ? 1.4 : 1);
        const sy = (0.7 + rand() * 1.1) * mtnHeight;
        const yaw = rand() * Math.PI;
        dummy.position.set(Math.cos(a) * dist, 47.5 * sy + baseY, Math.sin(a) * dist);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(sx, sy, sx);
        dummy.updateMatrix();
        mountains.setMatrixAt(i, dummy.matrix);
        if (snowCaps) {
          // Same cone, top 36%: sits exactly on the peak.
          dummy.position.set(Math.cos(a) * dist, 95 * sy * (1 - 0.18) + baseY, Math.sin(a) * dist);
          dummy.updateMatrix();
          snowCaps.setMatrixAt(i, dummy.matrix);
        }
      }
      mountains.instanceMatrix.needsUpdate = true;
      scene.add(mountains);
      if (snowCaps) {
        snowCaps.instanceMatrix.needsUpdate = true;
        scene.add(snowCaps);
      }
    } else if (world === 'city' || world === 'paris') {
      // New York: a canyon of towers right at the sidewalk, taller ones behind.
      // Paris: unbroken rows of stone buildings with slate roofs, plane trees,
      // the Eiffel tower over the roofs. Both have lamps and traffic.
      const paris = world === 'paris';
      const nyTex = createBuildingTextures(paris ? 'blocks' : 'towers', palette.isNight);
      track(nyTex.map);
      nyTex.map.repeat.set(2, paris ? 1.5 : 6);
      if (nyTex.emissiveMap) {
        track(nyTex.emissiveMap);
        nyTex.emissiveMap.repeat.set(2, paris ? 1.5 : 6);
      }
      const towerMat = track(
        new THREE.MeshLambertMaterial({
          map: nyTex.map,
          emissive: palette.isNight ? new THREE.Color(0xffe49e) : new THREE.Color(0x000000),
          emissiveMap: nyTex.emissiveMap,
          emissiveIntensity: palette.isNight ? 1.25 : 0,
          flatShading: true,
        })
      );
      // Facades in glass blue, steel grey, brownstone and limestone.
      const facadeTints = paris
        ? palette.isNight
          ? [0x9c968a, 0x948e84, 0xa39b8c]
          : [0xffffff, 0xf3ead8, 0xe9dcc6, 0xf7f0e2]
        : palette.isNight
        ? [0x8090a8, 0x7a8494, 0x8a7a70, 0x9a948a]
        : [0xc7d6ea, 0xd9dde3, 0xc9a58f, 0xeee6d6];
      const sidewalk = paris ? 7 : 6;
      const frontSlots: { u: number; len: number }[] = [];
      for (let along = 0; along < totalLoopLength - 12; ) {
        const len = 14 + rand() * 16;
        frontSlots.push({ u: (along + len / 2) / totalLoopLength, len });
        along += len + (paris ? 0.3 : 1.5 + rand() * 3);
      }
      const backCount = Math.floor(frontSlots.length * 0.6);
      const towers = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1, 1, 1)),
        towerMat,
        frontSlots.length * 2 + backCount * 2
      );
      // Paris: a slate mansard roof on each building.
      const roofs = paris
        ? new THREE.InstancedMesh(
            track(new THREE.BoxGeometry(1, 1, 1)),
            track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x1e293b : 0x5b6675, flatShading: true })),
            frontSlots.length * 2 + backCount * 2
          )
        : null;
      const tint = new THREE.Color();
      let n = 0;
      const placeTower = (at: number, side: number, dist: number, across: number, len: number, h: number) => {
        const u = ((at % 1) + 1) % 1; // getPointAt only takes 0-1
        curve.getPointAt(u, pPos);
        curve.getTangentAt(u, pTan).normalize();
        pRight.crossVectors(pTan, up).normalize();
        dummy.position.set(pPos.x + pRight.x * side * dist, pPos.y + h / 2 - 1, pPos.z + pRight.z * side * dist);
        dummy.rotation.set(0, Math.atan2(pTan.x, pTan.z), 0);
        dummy.scale.set(across, h, len);
        dummy.updateMatrix();
        towers.setMatrixAt(n, dummy.matrix);
        towers.setColorAt(n, tint.setHex(facadeTints[Math.floor(rand() * facadeTints.length)]));
        if (roofs) {
          dummy.position.y = pPos.y + h - 1 + 2.2;
          dummy.scale.set(across * 0.94, 4.4, len * 0.97);
          dummy.updateMatrix();
          roofs.setMatrixAt(n, dummy.matrix);
        }
        n++;
      };
      for (const slot of frontSlots) {
        for (const side of [1, -1]) {
          const across = 16 + rand() * 10;
          const h = paris ? 17 + rand() * 5 : 30 + Math.pow(rand(), 1.6) * 140;
          placeTower(slot.u, side, roadHalfWidth + sidewalk + across / 2, across, slot.len, h);
        }
      }
      for (let i = 0; i < backCount; i++) {
        const u = (i + rand() * 0.5) / backCount;
        for (const side of [1, -1]) {
          const across = 22 + rand() * 14;
          const h = paris ? 19 + rand() * 6 : 90 + Math.pow(rand(), 1.3) * 190;
          placeTower(u, side, roadHalfWidth + sidewalk + 34 + across / 2 + rand() * 20, across, 18 + rand() * 14, h);
        }
      }
      towers.count = n;
      towers.instanceMatrix.needsUpdate = true;
      if (towers.instanceColor) towers.instanceColor.needsUpdate = true;
      scene.add(towers);
      if (roofs) {
        roofs.count = n;
        roofs.instanceMatrix.needsUpdate = true;
        scene.add(roofs);
      }

      // Ground under the whole city, so no gap between buildings shows the sky.
      const cityGround = new THREE.Mesh(
        track(new THREE.CircleGeometry(maxRadius + 300, 40)),
        track(new THREE.MeshLambertMaterial({ color: groundColor }))
      );
      cityGround.rotation.x = -Math.PI / 2;
      cityGround.position.y = -0.4;
      scene.add(cityGround);

      if (paris) {
        // Plane trees along both sidewalks.
        const treeStep = 11;
        const treeSlots = Math.floor(totalLoopLength / treeStep);
        const trunks = new THREE.InstancedMesh(
          track(new THREE.CylinderGeometry(0.22, 0.3, 3.8, 5)),
          track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x292019 : 0x6b5a46 })),
          treeSlots * 2
        );
        const crowns = new THREE.InstancedMesh(
          track(new THREE.DodecahedronGeometry(2.6, 0)),
          track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x163827 : 0x4a8a45, flatShading: true })),
          treeSlots * 2
        );
        for (let i = 0; i < treeSlots; i++) {
          const u = i / treeSlots;
          curve.getPointAt(u, pPos);
          curve.getTangentAt(u, pTan).normalize();
          pRight.crossVectors(pTan, up).normalize();
          [1, -1].forEach((side, k) => {
            const x = pPos.x + pRight.x * side * (roadHalfWidth + 3.4);
            const z = pPos.z + pRight.z * side * (roadHalfWidth + 3.4);
            dummy.rotation.set(0, rand() * Math.PI, 0);
            dummy.scale.set(1, 1, 1);
            dummy.position.set(x, pPos.y + 1.9, z);
            dummy.updateMatrix();
            trunks.setMatrixAt(i * 2 + k, dummy.matrix);
            const s = 0.85 + rand() * 0.35;
            dummy.scale.set(s, s * 0.9, s);
            dummy.position.set(x, pPos.y + 5.4, z);
            dummy.updateMatrix();
            crowns.setMatrixAt(i * 2 + k, dummy.matrix);
          });
        }
        trunks.instanceMatrix.needsUpdate = true;
        crowns.instanceMatrix.needsUpdate = true;
        scene.add(trunks, crowns);

        // At the end of the first straight: seen down the street from the start.
        curve.getPointAt(0, pPos);
        curve.getTangentAt(0, pTan).normalize();
        addEiffelTower(scene, pPos.x + pTan.x * 480, pPos.y - 2, pPos.z + pTan.z * 480, palette.isNight, track);
      }

      // Street lamps along both curbs.
      const lampCount = Math.floor(totalLoopLength / 30);
      const lampPoles = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(0.2, 6.5, 0.2)),
        track(new THREE.MeshLambertMaterial({ color: 0x1f2937 })),
        lampCount * 2
      );
      const lampHeads = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1.4, 0.2, 0.5)),
        track(new THREE.MeshBasicMaterial({ color: palette.isNight ? 0xfef3c7 : 0xcbd5e1 })),
        lampCount * 2
      );
      for (let i = 0; i < lampCount; i++) {
        const u = i / lampCount;
        curve.getPointAt(u, pPos);
        curve.getTangentAt(u, pTan).normalize();
        pRight.crossVectors(pTan, up).normalize();
        const yaw = Math.atan2(pTan.x, pTan.z);
        [1, -1].forEach((side, k) => {
          const off = roadHalfWidth + 0.9;
          const x = pPos.x + pRight.x * side * off;
          const z = pPos.z + pRight.z * side * off;
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.position.set(x, pPos.y + 3.25, z);
          dummy.updateMatrix();
          lampPoles.setMatrixAt(i * 2 + k, dummy.matrix);
          dummy.position.set(x - pRight.x * side * 0.6, pPos.y + 6.5, z - pRight.z * side * 0.6);
          dummy.updateMatrix();
          lampHeads.setMatrixAt(i * 2 + k, dummy.matrix);
        });
      }
      lampPoles.instanceMatrix.needsUpdate = true;
      lampHeads.instanceMatrix.needsUpdate = true;
      scene.add(lampPoles, lampHeads);

      // Cars: parked along the right curb, traffic coming the other way.
      // Bodies, cabins and lights are one draw call each.
      const parked: number[] = [];
      for (let along = 8; along < totalLoopLength - 8; ) {
        if (rand() > 0.25) parked.push(along);
        along += 6.5 + rand() * 3;
      }
      const movingCount = isEco ? 18 : 30;
      const carTotal = parked.length + movingCount;
      const bodies = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1.85, 0.8, 4.5)),
        track(new THREE.MeshLambertMaterial({ flatShading: true })),
        carTotal
      );
      const cabins = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1.6, 0.6, 2.3)),
        track(new THREE.MeshLambertMaterial({ color: palette.isNight ? 0x0f172a : 0x334155, flatShading: true })),
        carTotal
      );
      const fronts = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1.6, 0.16, 0.06)),
        track(new THREE.MeshBasicMaterial({ color: palette.isNight ? 0xfffbeb : 0xe2e8f0 })),
        carTotal
      );
      const rears = new THREE.InstancedMesh(
        track(new THREE.BoxGeometry(1.6, 0.14, 0.06)),
        track(new THREE.MeshBasicMaterial({ color: 0xdc2626 })),
        carTotal
      );
      const wheels = new THREE.InstancedMesh(
        track(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10)),
        track(new THREE.MeshLambertMaterial({ color: 0x111111 })),
        carTotal * 4
      );
      // Yellow cabs are about a quarter of the cars.
      const carColors = paris
        ? [0xf8fafc, 0x1e293b, 0x64748b, 0x94a3b8, 0x991b1b, 0x1d4ed8, 0x0f172a, 0x7c2d12]
        : [0xfacc15, 0xfacc15, 0xf8fafc, 0x1e293b, 0x64748b, 0x991b1b, 0x1d4ed8, 0x0f172a];
      for (let i = 0; i < carTotal; i++) {
        bodies.setColorAt(i, tint.setHex(carColors[Math.floor(rand() * carColors.length)]));
      }
      if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;

      const carPos = new THREE.Vector3();
      const carTan = new THREE.Vector3();
      const carRight = new THREE.Vector3();
      const placeCar = (i: number, distance: number, lane: number, reverse: boolean) => {
        const u = (((distance % totalLoopLength) + totalLoopLength) % totalLoopLength) / totalLoopLength;
        curve.getPointAt(u, carPos);
        curve.getTangentAt(u, carTan).normalize();
        carRight.crossVectors(carTan, up).normalize();
        const x = carPos.x + carRight.x * lane * roadHalfWidth;
        const z = carPos.z + carRight.z * lane * roadHalfWidth;
        const dir = reverse ? -1 : 1;
        dummy.rotation.set(0, Math.atan2(carTan.x, carTan.z), 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(x, carPos.y + 0.62, z);
        dummy.updateMatrix();
        bodies.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x - carTan.x * 0.3 * dir, carPos.y + 1.3, z - carTan.z * 0.3 * dir);
        dummy.updateMatrix();
        cabins.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x + carTan.x * 2.26 * dir, carPos.y + 0.75, z + carTan.z * 2.26 * dir);
        dummy.updateMatrix();
        fronts.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x - carTan.x * 2.26 * dir, carPos.y + 0.75, z - carTan.z * 2.26 * dir);
        dummy.updateMatrix();
        rears.setMatrixAt(i, dummy.matrix);
        // Wheels: axle across the car, 1.45 m from its middle.
        dummy.rotation.set(0, Math.atan2(carTan.x, carTan.z), Math.PI / 2);
        for (let w = 0; w < 4; w++) {
          const along = w < 2 ? 1.45 : -1.45;
          const across = w % 2 === 0 ? 0.86 : -0.86;
          dummy.position.set(
            x + carTan.x * along + carRight.x * across,
            carPos.y + 0.34,
            z + carTan.z * along + carRight.z * across
          );
          dummy.updateMatrix();
          wheels.setMatrixAt(i * 4 + w, dummy.matrix);
        }
      };
      parked.forEach((along, i) => placeCar(i, along, 0.86, false));

      const moving = Array.from({ length: movingCount }, (_, k) => ({
        distance: (k / movingCount) * totalLoopLength + rand() * 20,
        speedMps: (28 + rand() * 22) / 3.6,
        lane: k % 2 === 0 ? -0.3 : -0.74,
      }));
      updateTraffic = (dtSec: number) => {
        for (let k = 0; k < moving.length; k++) {
          const car = moving[k];
          car.distance -= car.speedMps * dtSec;
          placeCar(parked.length + k, car.distance, car.lane, true);
        }
        bodies.instanceMatrix.needsUpdate = true;
        cabins.instanceMatrix.needsUpdate = true;
        fronts.instanceMatrix.needsUpdate = true;
        rears.instanceMatrix.needsUpdate = true;
        wheels.instanceMatrix.needsUpdate = true;
      };
      updateTraffic(0);
      scene.add(bodies, cabins, fronts, rears, wheels);
    }

    // 8. Blocky Clouds
    const cloudCount = 18;
    const clouds = new THREE.InstancedMesh(
      track(new THREE.BoxGeometry(28, 5.5, 14)),
      track(
        new THREE.MeshBasicMaterial({
          color: palette.cloudColor,
          transparent: true,
          opacity: 0.82,
          fog: false,
        })
      ),
      cloudCount
    );
    for (let i = 0; i < cloudCount; i++) {
      const a = (i / cloudCount) * Math.PI * 2 + rand() * 0.2;
      const dist = 170 + rand() * 230;
      dummy.position.set(Math.cos(a) * dist, 85 + rand() * 40, Math.sin(a) * dist);
      dummy.rotation.set(0, rand() * Math.PI, 0);
      const s = 0.7 + rand() * 1.1;
      dummy.scale.set(s, 0.8 + rand() * 0.4, s);
      dummy.updateMatrix();
      clouds.setMatrixAt(i, dummy.matrix);
    }
    clouds.instanceMatrix.needsUpdate = true;
    skyDome.add(clouds);

    // 9. Realistic Road Cyclist Avatar + NPC Riders (overtaking & being overtaken!)
    const sharedRider = {
      tireGeo: track(new THREE.TorusGeometry(0.34, 0.022, 8, 20)),
      rimGeo: track(new THREE.TorusGeometry(0.305, 0.022, 6, 20)),
      hubGeo: track(new THREE.CylinderGeometry(0.025, 0.025, 0.11, 8)),
      spokeGeo: track(new THREE.BoxGeometry(0.008, 0.58, 0.012)),
      unitCylGeo: track(new THREE.CylinderGeometry(1, 1, 1, 8)),
      saddleGeo: track(new THREE.BoxGeometry(0.13, 0.04, 0.27)),
      torsoGeo: track(new THREE.CylinderGeometry(0.17, 0.13, 0.54, 10)),
      shoulderGeo: track(new THREE.SphereGeometry(0.075, 8, 8)),
      pelvisGeo: track(new THREE.SphereGeometry(0.13, 8, 8)),
      headGeo: track(new THREE.SphereGeometry(0.105, 10, 8)),
      helmetGeo: track(new THREE.SphereGeometry(0.115, 10, 8)),
      glassesGeo: track(new THREE.BoxGeometry(0.18, 0.045, 0.05)),
      shoeGeo: track(new THREE.BoxGeometry(0.09, 0.065, 0.24)),
      tireMat: track(new THREE.MeshLambertMaterial({ color: 0x18181b })),
      rimMat: track(new THREE.MeshLambertMaterial({ color: 0x27272a })),
      metalMat: track(new THREE.MeshLambertMaterial({ color: 0x94a3b8 })),
      shortsMat: track(new THREE.MeshLambertMaterial({ color: 0x111827 })),
      skinMat: track(new THREE.MeshLambertMaterial({ color: 0xebb994 })),
      sockMat: track(new THREE.MeshLambertMaterial({ color: 0xf8fafc })),
      glassesMat: track(new THREE.MeshBasicMaterial({ color: 0x0f172a })),
      tailLightGeo: track(new THREE.BoxGeometry(0.055, 0.065, 0.04)),
      tailLightMat: track(new THREE.MeshBasicMaterial({ color: 0xef4444 })),
      stripeMat: track(new THREE.MeshBasicMaterial({ color: 0xffffff })),
    };

    const playerRig = createCyclistRig(0x00e5a3, 0xf8fafc, 0x0ea5e9, sharedRider, track);
    scene.add(playerRig.group);

    // 6 NPC cyclists around the loop with varied speeds (slower & faster than typical rider)
    const npcConfigs = [
      { distOffset: 38, speedKmh: 22, jersey: 0xef4444, helmet: 0xfef08a, frame: 0x94a3b8, baseLane: 0.35 },
      { distOffset: 115, speedKmh: 27, jersey: 0x3b82f6, helmet: 0xffffff, frame: 0xf97316, baseLane: 0.35 },
      { distOffset: -45, speedKmh: 38, jersey: 0xf59e0b, helmet: 0x0f172a, frame: 0xe2e8f0, baseLane: -0.25 },
      { distOffset: 240, speedKmh: 19, jersey: 0xa855f7, helmet: 0xf8fafc, frame: 0x38bdf8, baseLane: 0.38 },
      { distOffset: -130, speedKmh: 42, jersey: 0xec4899, helmet: 0xffffff, frame: 0xfacc15, baseLane: -0.28 },
      { distOffset: 420, speedKmh: 31, jersey: 0x22c55e, helmet: 0x1e293b, frame: 0xf8fafc, baseLane: 0.32 },
    ];

    // Alps: the rider is in a breakaway. The group rides with them, a few
    // meters ahead and beside, swapping places a little.
    const fugaConfigs = [
      { offset: 2.3, lane: -0.36, jersey: 0xdc2626, helmet: 0xf8fafc, frame: 0x111827 },
      { offset: 4.4, lane: 0.32, jersey: 0x1e3a8a, helmet: 0xfacc15, frame: 0xf8fafc },
      { offset: 4.9, lane: -0.4, jersey: 0x16a34a, helmet: 0xf8fafc, frame: 0x94a3b8 },
      { offset: 6.9, lane: -0.02, jersey: 0xf8fafc, helmet: 0xdc2626, frame: 0xdc2626 },
      { offset: 9.0, lane: 0.34, jersey: 0xf97316, helmet: 0x111827, frame: 0xf8fafc },
      { offset: 0.6, lane: -0.44, jersey: 0x0ea5e9, helmet: 0xf8fafc, frame: 0xfacc15 },
    ];

    const npcs =
      world === 'alps' || world === 'cross'
        ? (world === 'cross' ? fugaConfigs.slice(0, 4) : fugaConfigs).map((cfg, i) => {
            const rig = createCyclistRig(cfg.jersey, cfg.helmet, cfg.frame, sharedRider, track);
            rig.phase = i * 1.3; // not all pedaling in step
            scene.add(rig.group);
            return {
              rig,
              distance: 0,
              speedMps: 0,
              baseLane: cfg.lane,
              currentLane: cfg.lane,
              fuga: { offset: cfg.offset, seed: i * 1.7 },
            };
          })
        : npcConfigs.map((cfg) => {
            const rig = createCyclistRig(cfg.jersey, cfg.helmet, cfg.frame, sharedRider, track);
            scene.add(rig.group);
            return {
              rig,
              distance: (cfg.distOffset + totalLoopLength) % totalLoopLength,
              speedMps: cfg.speedKmh / 3.6,
              baseLane: cfg.baseLane,
              currentLane: cfg.baseLane,
              fuga: null as { offset: number; seed: number } | null,
            };
          });

    // ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, Math.floor(entry.contentRect.width));
      const h = Math.max(1, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    // Animation Loop (steady chase camera, strict speed sync, animated cyclists)
    let rafId = 0;
    // In the city the left lanes carry oncoming cars: riders pass inside their own lane.
    const overtakeLane = world === 'city' || world === 'paris' ? 0.04 : -0.26;
    let distanceTraveled = 0;
    let smoothSpeedMps = 0;
    let lastFrameTime = performance.now();
    let lastRenderTime = 0;

    const riderPos = new THREE.Vector3();
    const riderTan = new THREE.Vector3();
    const riderRight = new THREE.Vector3();
    const camPos = new THREE.Vector3();
    const camTan = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const lookTarget = new THREE.Vector3();
    const npcPos = new THREE.Vector3();
    const npcTan = new THREE.Vector3();
    const npcRight = new THREE.Vector3();

    const placeRigOnRoad = (
      rig: CyclistRig,
      dist: number,
      laneFraction: number,
      speedMps: number,
      dt: number,
      outPos: THREE.Vector3,
      outTan: THREE.Vector3,
      outRight: THREE.Vector3
    ) => {
      const u = ((dist % totalLoopLength) + totalLoopLength) % totalLoopLength / totalLoopLength;
      curve.getPointAt(u, outPos);
      curve.getTangentAt(u, outTan).normalize();
      outRight.crossVectors(outTan, up).normalize();

      const lateral = roadHalfWidth * laneFraction;
      rig.group.position.set(
        outPos.x + outRight.x * lateral,
        outPos.y + 0.08,
        outPos.z + outRight.z * lateral
      );
      rig.group.lookAt(
        rig.group.position.x + outTan.x * 5,
        rig.group.position.y + outTan.y * 5,
        rig.group.position.z + outTan.z * 5
      );

      // Animate articulated 2-segment IK legs & spoked wheels proportional to speed
      if (speedMps > 0.05) {
        rig.phase += dt * (4.2 + speedMps * 0.72);
        const wheelSpin = (speedMps * dt) / 0.34;
        rig.rearWheel.rotation.x += wheelSpin;
        rig.frontWheel.rotation.x += wheelSpin;
      }

      updateArticulatedLeg(rig.leftLeg, rig.phase);
      updateArticulatedLeg(rig.rightLeg, rig.phase + Math.PI);

      // Re-apply anatomical radii after orientSegmentBetween updates length
      rig.leftLeg.thigh.scale.x = rig.leftLeg.thigh.scale.z = 0.068;
      rig.rightLeg.thigh.scale.x = rig.rightLeg.thigh.scale.z = 0.068;
      rig.leftLeg.shin.scale.x = rig.leftLeg.shin.scale.z = 0.048;
      rig.rightLeg.shin.scale.x = rig.rightLeg.shin.scale.z = 0.048;
      rig.leftLeg.sock.scale.x = rig.leftLeg.sock.scale.z = 0.052;
      rig.rightLeg.sock.scale.x = rig.rightLeg.sock.scale.z = 0.052;
      rig.leftLeg.crank.scale.x = rig.leftLeg.crank.scale.z = 0.014;
      rig.rightLeg.crank.scale.x = rig.rightLeg.crank.scale.z = 0.014;
    };

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (document.hidden) {
        lastFrameTime = now;
        return;
      }

      // Eco: about 30 fps, every other frame of a 60 Hz screen. The margin keeps
      // small timing jitter from skipping a frame too many.
      const minInterval = qualityRef.current === 'eco' ? 1000 / 30 - 6 : 0;
      if (minInterval > 0 && now - lastRenderTime < minInterval) {
        return;
      }
      lastRenderTime = now;

      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;

      // Exact speed sync: 0 km/h => completely stopped
      const liveSpeedKmh = Math.max(0, speedKmhRef.current || 0);
      const targetSpeedMps = liveSpeedKmh / 3.6;

      if (targetSpeedMps === 0 && smoothSpeedMps < 0.05) {
        smoothSpeedMps = 0;
      } else {
        smoothSpeedMps += (targetSpeedMps - smoothSpeedMps) * Math.min(1, dt * 4.5);
      }

      distanceTraveled = (distanceTraveled + smoothSpeedMps * dt) % totalLoopLength;

      // Stay where the ride is, so the slope on screen is the one on the
      // trainer. The last known position is moved on by the time since it
      // arrived; what is left over closes slowly, below what the eye notices.
      // A big gap (new ride) closes at once.
      const { value: progress, at: progressAt } = routeProgressRef.current;
      if (progress !== undefined) {
        const sinceUpdate = Math.min(1.5, Math.max(0, (now - progressAt) / 1000));
        let gap = progress * totalLoopLength + smoothSpeedMps * sinceUpdate - distanceTraveled;
        gap = ((gap % totalLoopLength) + totalLoopLength * 1.5) % totalLoopLength - totalLoopLength / 2;
        if (Math.abs(gap) > 60) distanceTraveled += gap;
        else if (Math.abs(gap) > 0.5) distanceTraveled += gap * Math.min(1, dt * 0.25);
        distanceTraveled = ((distanceTraveled % totalLoopLength) + totalLoopLength) % totalLoopLength;
      }

      // 1. Place player avatar on right lane
      const playerLane = 0.34;
      placeRigOnRoad(
        playerRig,
        distanceTraveled,
        playerLane,
        smoothSpeedMps,
        dt,
        riderPos,
        riderTan,
        riderRight
      );

      // 2. Update NPC cyclists (cull distant ones so they cost zero draw calls or IK math)
      for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        if (npc.fuga) {
          const s = now / 1000;
          npc.distance = distanceTraveled + npc.fuga.offset + Math.sin(s * 0.23 + npc.fuga.seed) * 0.9;
          placeRigOnRoad(
            npc.rig,
            npc.distance,
            npc.baseLane + Math.sin(s * 0.31 + npc.fuga.seed * 2) * 0.05,
            smoothSpeedMps,
            dt,
            npcPos,
            npcTan,
            npcRight
          );
          continue;
        }
        npc.distance = (npc.distance + npc.speedMps * dt) % totalLoopLength;

        let delta = npc.distance - distanceTraveled;
        if (delta > totalLoopLength * 0.5) delta -= totalLoopLength;
        if (delta < -totalLoopLength * 0.5) delta += totalLoopLength;

        const isVisible = delta > -18 && delta < 190;
        npc.rig.group.visible = isVisible;
        if (!isVisible) continue;

        const targetLane = Math.abs(delta) < 24 ? overtakeLane : npc.baseLane;
        npc.currentLane += (targetLane - npc.currentLane) * Math.min(1, dt * 3.0);

        placeRigOnRoad(
          npc.rig,
          npc.distance,
          npc.currentLane,
          npc.speedMps,
          dt,
          npcPos,
          npcTan,
          npcRight
        );
      }

      updateTraffic?.(dt);
      alpsRace?.update(now / 1000, dt, distanceTraveled, smoothSpeedMps);

      // 3. Steady 3rd-person chase camera behind player avatar (NO pedaling bob/sway)
      const camDist = (distanceTraveled - 3.6 + totalLoopLength) % totalLoopLength;
      const camU = camDist / totalLoopLength;
      const lookU = ((distanceTraveled + 18) % totalLoopLength) / totalLoopLength;

      curve.getPointAt(camU, camPos);
      curve.getTangentAt(camU, camTan).normalize();
      camRight.crossVectors(camTan, up).normalize();
      curve.getPointAt(lookU, lookTarget);

      const camLateral = roadHalfWidth * playerLane;
      camera.position.set(
        camPos.x + camRight.x * camLateral,
        camPos.y + 2.05,
        camPos.z + camRight.z * camLateral
      );

      camera.lookAt(
        lookTarget.x + riderRight.x * camLateral,
        lookTarget.y + 1.45,
        lookTarget.z + riderRight.z * camLateral
      );

      skyDome.position.copy(camera.position);
      sunDisc.lookAt(camera.position);
      clouds.rotation.y += dt * 0.0025;

      if (headlight) {
        headlight.position.set(
          playerRig.group.position.x + riderTan.x * 6,
          playerRig.group.position.y + 1.2,
          playerRig.group.position.z + riderTan.z * 6
        );
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [world, theme, quality]);

  return <div ref={containerRef} className="w-full h-full overflow-hidden" />;
});
