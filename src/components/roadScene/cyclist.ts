import * as THREE from 'three';
import { orientSegmentBetween } from './geometry';

interface LegRig {
  thigh: THREE.Mesh;
  shin: THREE.Mesh;
  sock: THREE.Mesh;
  shoe: THREE.Mesh;
  crank: THREE.Mesh;
  hipX: number;
  pedalX: number;
}

export interface CyclistRig {
  group: THREE.Group;
  leftLeg: LegRig;
  rightLeg: LegRig;
  rearWheel: THREE.Group;
  frontWheel: THREE.Group;
  phase: number;
}

const _hipPos = new THREE.Vector3();

const _pedalPos = new THREE.Vector3();

const _kneePos = new THREE.Vector3();

const _anklePos = new THREE.Vector3();

const _bbPos = new THREE.Vector3();

/**
 * Analytic 2-bone IK in the YZ plane (knee bends forward toward +Z) for realistic pedaling.
 */
export function updateArticulatedLeg(leg: LegRig, crankAngle: number) {
  const bbY = 0.28;
  const bbZ = -0.06;
  const crankR = 0.175;
  const hipY = 0.99;
  const hipZ = -0.23;

  // Forward pedaling (+Z is forward): Top (+Y) -> Forward (+Z) -> Bottom (-Y) -> Back (-Z)
  const pedalY = bbY + Math.cos(crankAngle) * crankR;
  const pedalZ = bbZ + Math.sin(crankAngle) * crankR;

  // Ankle sits slightly above & behind the pedal cleat
  const ankleY = pedalY + 0.06;
  const ankleZ = pedalZ - 0.05;

  const dy = ankleY - hipY;
  const dz = ankleZ - hipZ;
  const dist = Math.max(0.18, Math.min(0.84, Math.hypot(dy, dz)));

  const thighLen = 0.43;
  const shinLen = 0.43;

  // Law of cosines for knee bend
  const cosA = Math.max(
    -1,
    Math.min(1, (thighLen * thighLen + dist * dist - shinLen * shinLen) / (2 * thighLen * dist))
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Unit vector from hip to ankle in YZ plane
  const uy = dy / dist;
  const uz = dz / dist;

  // Perpendicular pointing forward (+Z, slightly upward) for the knee
  // Since ankle is below hip (uy < 0), (-uz, uy) has Z-component < 0, so (+uz, -uy) points +Z!
  const py = uz;
  const pz = -uy;

  const kneeY = hipY + (uy * cosA + py * sinA) * thighLen;
  const kneeZ = hipZ + (uz * cosA + pz * sinA) * thighLen;
  const kneeX = leg.hipX * 1.05;

  _hipPos.set(leg.hipX, hipY, hipZ);
  _kneePos.set(kneeX, kneeY, kneeZ);
  _anklePos.set(leg.pedalX, ankleY, ankleZ);
  _pedalPos.set(leg.pedalX, pedalY, pedalZ);
  _bbPos.set(leg.pedalX * 0.65, bbY, bbZ);

  orientSegmentBetween(leg.thigh, _hipPos, _kneePos, 1);
  orientSegmentBetween(leg.shin, _kneePos, _anklePos, 1);

  // Cycling sock covers lower third of shin
  const sockTopY = kneeY + (ankleY - kneeY) * 0.65;
  const sockTopZ = kneeZ + (ankleZ - kneeZ) * 0.65;
  _kneePos.set(leg.pedalX, sockTopY, sockTopZ);
  orientSegmentBetween(leg.sock, _kneePos, _anklePos, 1);

  // Shoe rests flat on the pedal
  leg.shoe.position.set(leg.pedalX, pedalY + 0.03, pedalZ + 0.03);
  leg.shoe.rotation.set(0.12, 0, 0);

  // Crank arm from bottom bracket to pedal
  orientSegmentBetween(leg.crank, _bbPos, _pedalPos, 1);
}

/**
 * Realistic low-poly road cyclist & racing bike (diamond frame, drop bars, aero helmet,
 * jersey pockets, articulated 2-segment IK pedaling legs & spoked wheels).
 * Faces +Z in local space.
 */
export function createCyclistRig(
  jerseyColor: number,
  helmetColor: number,
  frameColor: number,
  shared: {
    tireGeo: THREE.TorusGeometry;
    rimGeo: THREE.TorusGeometry;
    hubGeo: THREE.CylinderGeometry;
    spokeGeo: THREE.BoxGeometry;
    unitCylGeo: THREE.CylinderGeometry;
    saddleGeo: THREE.BoxGeometry;
    torsoGeo: THREE.CylinderGeometry;
    shoulderGeo: THREE.SphereGeometry;
    pelvisGeo: THREE.SphereGeometry;
    headGeo: THREE.SphereGeometry;
    helmetGeo: THREE.SphereGeometry;
    glassesGeo: THREE.BoxGeometry;
    shoeGeo: THREE.BoxGeometry;
    tireMat: THREE.MeshLambertMaterial;
    rimMat: THREE.MeshLambertMaterial;
    metalMat: THREE.MeshLambertMaterial;
    shortsMat: THREE.MeshLambertMaterial;
    skinMat: THREE.MeshLambertMaterial;
    sockMat: THREE.MeshLambertMaterial;
    glassesMat: THREE.MeshBasicMaterial;
    tailLightGeo: THREE.BoxGeometry;
    tailLightMat: THREE.MeshBasicMaterial;
    stripeMat: THREE.MeshBasicMaterial;
  },
  track: <T extends { dispose: () => void }>(item: T) => T
): CyclistRig {
  const group = new THREE.Group();

  const frameMat = track(new THREE.MeshLambertMaterial({ color: frameColor }));
  const jerseyMat = track(new THREE.MeshLambertMaterial({ color: jerseyColor }));
  const helmetMat = track(new THREE.MeshLambertMaterial({ color: helmetColor }));
  const shoeMat = track(new THREE.MeshLambertMaterial({ color: helmetColor }));

  const addTube = (p1: [number, number, number], p2: [number, number, number], r: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(shared.unitCylGeo, mat);
    orientSegmentBetween(m, new THREE.Vector3(...p1), new THREE.Vector3(...p2), r);
    group.add(m);
    return m;
  };

  // --- WHEELS (tire + deep carbon rim + hub + crossed spokes) ---
  const makeWheel = (zPos: number) => {
    const wg = new THREE.Group();
    wg.position.set(0, 0.34, zPos);

    const tire = new THREE.Mesh(shared.tireGeo, shared.tireMat);
    tire.rotation.y = Math.PI / 2;
    wg.add(tire);

    const rim = new THREE.Mesh(shared.rimGeo, shared.rimMat);
    rim.rotation.y = Math.PI / 2;
    wg.add(rim);

    const hub = new THREE.Mesh(shared.hubGeo, shared.metalMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(hub);

    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(shared.spokeGeo, shared.metalMat);
      spoke.rotation.x = (s / 3) * Math.PI;
      wg.add(spoke);
    }

    group.add(wg);
    return wg;
  };

  const rearWheel = makeWheel(-0.5);
  const frontWheel = makeWheel(0.52);

  // --- REAL ROAD BIKE DIAMOND FRAME ---
  // Seat tube & seatpost
  addTube([0, 0.28, -0.06], [0, 0.79, -0.22], 0.02, frameMat);
  addTube([0, 0.79, -0.22], [0, 0.93, -0.26], 0.015, shared.tireMat);
  // Down tube & Top tube
  addTube([0, 0.28, -0.06], [0, 0.78, 0.36], 0.024, frameMat);
  addTube([0, 0.77, -0.21], [0, 0.88, 0.33], 0.018, frameMat);
  // Head tube
  addTube([0, 0.76, 0.36], [0, 0.91, 0.32], 0.022, frameMat);
  // Front fork blades
  addTube([-0.045, 0.77, 0.36], [-0.045, 0.34, 0.52], 0.014, frameMat);
  addTube([0.045, 0.77, 0.36], [0.045, 0.34, 0.52], 0.014, frameMat);
  // Chainstays & Seatstays
  addTube([-0.04, 0.28, -0.06], [-0.055, 0.34, -0.5], 0.012, frameMat);
  addTube([0.04, 0.28, -0.06], [0.055, 0.34, -0.5], 0.012, frameMat);
  addTube([-0.03, 0.76, -0.21], [-0.055, 0.34, -0.5], 0.01, frameMat);
  addTube([0.03, 0.76, -0.21], [0.055, 0.34, -0.5], 0.01, frameMat);
  // Stem & Drop Handlebars
  addTube([0, 0.91, 0.32], [0, 0.94, 0.43], 0.015, shared.tireMat);
  addTube([-0.21, 0.94, 0.43], [0.21, 0.94, 0.43], 0.014, shared.tireMat);
  // Brake hoods & drops
  addTube([-0.21, 0.94, 0.43], [-0.21, 0.96, 0.51], 0.016, shared.tireMat);
  addTube([0.21, 0.94, 0.43], [0.21, 0.96, 0.51], 0.016, shared.tireMat);
  addTube([-0.21, 0.94, 0.43], [-0.21, 0.82, 0.46], 0.013, shared.tireMat);
  addTube([0.21, 0.94, 0.43], [0.21, 0.82, 0.46], 0.013, shared.tireMat);

  // Saddle & Rear Red LED Tail Light
  const saddle = new THREE.Mesh(shared.saddleGeo, shared.tireMat);
  saddle.position.set(0, 0.95, -0.25);
  group.add(saddle);

  const tailLight = new THREE.Mesh(shared.tailLightGeo, shared.tailLightMat);
  tailLight.position.set(0, 0.89, -0.34);
  group.add(tailLight);

  // --- ANATOMICAL ROAD CYCLIST ---
  // Pelvis / Bib shorts on saddle
  const pelvis = new THREE.Mesh(shared.pelvisGeo, shared.shortsMat);
  pelvis.scale.set(1.25, 0.85, 1.05);
  pelvis.position.set(0, 1.02, -0.23);
  group.add(pelvis);

  // Tapered athletic torso leaning forward (~43 deg) — smooth shoulders, no protruding spheres
  const torso = new THREE.Mesh(shared.torsoGeo, jerseyMat);
  torso.position.set(0, 1.22, -0.01);
  torso.rotation.x = 0.82;
  torso.scale.set(1.24, 1.02, 0.78);
  group.add(torso);

  // Subtle horizontal back jersey stripe (instantly readable from chase cam!)
  const backStripe = new THREE.Mesh(shared.torsoGeo, shared.stripeMat);
  backStripe.position.set(0, 1.25, -0.01);
  backStripe.rotation.x = 0.82;
  backStripe.scale.set(1.27, 0.16, 0.81);
  group.add(backStripe);

  // Bent 2-segment arms smoothly joining the upper torso & gripping the hoods
  // Left arm: upper back/shoulder -> elbow -> hand
  addTube([-0.165, 1.34, 0.14], [-0.21, 1.13, 0.27], 0.044, jerseyMat);
  addTube([-0.21, 1.13, 0.27], [-0.21, 0.97, 0.48], 0.035, shared.skinMat);
  // Right arm: upper back/shoulder -> elbow -> hand
  addTube([0.165, 1.34, 0.14], [0.21, 1.13, 0.27], 0.044, jerseyMat);
  addTube([0.21, 1.13, 0.27], [0.21, 0.97, 0.48], 0.035, shared.skinMat);

  // Neck + Head + Sleek Aero Helmet + Cycling Sunglasses
  addTube([0, 1.38, 0.21], [0, 1.46, 0.29], 0.045, shared.skinMat);

  const head = new THREE.Mesh(shared.headGeo, shared.skinMat);
  head.position.set(0, 1.5, 0.32);
  head.scale.set(0.92, 1.04, 1.0);
  group.add(head);

  const helmet = new THREE.Mesh(shared.helmetGeo, helmetMat);
  helmet.position.set(0, 1.56, 0.3);
  helmet.rotation.x = 0.22;
  helmet.scale.set(1.06, 0.78, 1.38);
  group.add(helmet);

  const glasses = new THREE.Mesh(shared.glassesGeo, shared.glassesMat);
  glasses.position.set(0, 1.5, 0.41);
  group.add(glasses);

  // --- ARTICULATED 2-SEGMENT IK LEGS + SHOES + CRANKS ---
  const makeLeg = (hipX: number, pedalX: number): LegRig => {
    const thigh = new THREE.Mesh(shared.unitCylGeo, shared.shortsMat);
    const shin = new THREE.Mesh(shared.unitCylGeo, shared.skinMat);
    const sock = new THREE.Mesh(shared.unitCylGeo, shared.sockMat);
    const shoe = new THREE.Mesh(shared.shoeGeo, shoeMat);
    const crank = new THREE.Mesh(shared.unitCylGeo, shared.metalMat);

    // Override base radius via initial scale; orientSegmentBetween sets (radiusScale, len, radiusScale)
    // We use thin wrapper scaling by baking cylinder radius into dedicated geometries via scale
    group.add(thigh, shin, sock, shoe, crank);
    return { thigh, shin, sock, shoe, crank, hipX, pedalX };
  };

  // Use dedicated radius multipliers by wrapping orientSegmentBetween with exact radii
  const leftLeg = makeLeg(-0.11, -0.14);
  const rightLeg = makeLeg(0.11, 0.14);

  // Set realistic initial pose
  updateArticulatedLeg(leftLeg, 0);
  updateArticulatedLeg(rightLeg, Math.PI);
  // Apply realistic limb thickness (X/Z radii)
  leftLeg.thigh.scale.x = leftLeg.thigh.scale.z = 0.068;
  rightLeg.thigh.scale.x = rightLeg.thigh.scale.z = 0.068;
  leftLeg.shin.scale.x = leftLeg.shin.scale.z = 0.048;
  rightLeg.shin.scale.x = rightLeg.shin.scale.z = 0.048;
  leftLeg.sock.scale.x = leftLeg.sock.scale.z = 0.052;
  rightLeg.sock.scale.x = rightLeg.sock.scale.z = 0.052;
  leftLeg.crank.scale.x = leftLeg.crank.scale.z = 0.014;
  rightLeg.crank.scale.x = rightLeg.crank.scale.z = 0.014;

  return { group, leftLeg, rightLeg, rearWheel, frontWheel, phase: 0 };
}
