import * as THREE from 'three';
import type { RoadWorld } from './types';
import { worldShape } from '../../services/fit/worldShapes';
import { SLOPE_RISE } from '../../utils/roadSceneMath';

/**
 * The road of the world as a smooth closed curve, from the shape that also
 * gives the grade sent to the trainer (worldShapes.ts).
 */
export function createLoopCurve(world: RoadWorld): THREE.CatmullRomCurve3 {
  const { points } = worldShape(world);
  const step = 6;
  const controlPoints: THREE.Vector3[] = [];
  for (let i = 0; i < points.length; i += step) {
    controlPoints.push(new THREE.Vector3(points[i].x, points[i].y, points[i].z));
  }
  const curve = new THREE.CatmullRomCurve3(controlPoints, true, 'centripetal');
  curve.arcLengthDivisions = controlPoints.length * 8;
  return curve;
}

/**
 * Builds road ribbon + flanking ground/sidewalk terrain in 2 BufferGeometries.
 */
export function buildRoadAndTerrain(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  roadHalfWidth: number,
  terrainHalfWidth: number,
  world: RoadWorld
): { roadGeo: THREE.BufferGeometry; terrainGeo: THREE.BufferGeometry } {
  const roadPositions: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  const terrainPositions: number[] = [];
  const terrainColors: number[] = [];
  const terrainIndices: number[] = [];

  const up = new THREE.Vector3(0, 1, 0);
  const totalLen = curve.getLength();

  const crossOffsets = [
    -terrainHalfWidth,
    -42,
    -18,
    // Tucked just under the road edge, so no gap shows between road and ground.
    -roadHalfWidth + 0.1,
    roadHalfWidth - 0.1,
    18,
    42,
    terrainHalfWidth,
  ];
  const cols = crossOffsets.length;

  const tmpPos = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = (i % segments) / segments;
    curve.getPointAt(t, tmpPos);
    curve.getTangentAt(t, tmpTan).normalize();
    tmpRight.crossVectors(tmpTan, up).normalize();

    const vCoord = (i / segments) * (totalLen / 16);

    const lx = tmpPos.x - tmpRight.x * roadHalfWidth;
    const ly = tmpPos.y + 0.08;
    const lz = tmpPos.z - tmpRight.z * roadHalfWidth;

    const rx = tmpPos.x + tmpRight.x * roadHalfWidth;
    const ry = tmpPos.y + 0.08;
    const rz = tmpPos.z + tmpRight.z * roadHalfWidth;

    roadPositions.push(lx, ly, lz, rx, ry, rz);
    roadUvs.push(0, vCoord, 1, vCoord);

    if (i < segments) {
      const base = i * 2;
      roadIndices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }

    const angle = t * Math.PI * 2;
    for (let c = 0; c < cols; c++) {
      const offset = crossOffsets[c];
      const absOff = Math.abs(offset);
      let heightDelta = -0.05;

      if ((world === 'valley' || world === 'alps') && absOff > roadHalfWidth + 2) {
        const hillFactor = (absOff - roadHalfWidth) / terrainHalfWidth;
        const undulation =
          Math.sin(angle * 7 + c * 1.3) * 4.5 +
          Math.cos(angle * 11 - c * 0.9) * 2.5;
        heightDelta = hillFactor * hillFactor * SLOPE_RISE[world] + undulation * hillFactor - 0.3;
      } else if (world === 'cross' && absOff > 18) {
        // Flat where the fans stand; gentle snowy fields beyond.
        const hillFactor = (absOff - 18) / (terrainHalfWidth - 18);
        heightDelta = hillFactor * hillFactor * SLOPE_RISE[world] + Math.sin(angle * 9 + c) * 1.2 * hillFactor - 0.05;
      } else if (world === 'coast' && absOff > 18) {
        // The ground slopes down to the beach and into the sea.
        heightDelta = -((absOff - 18) / (terrainHalfWidth - 18)) * 3.2;
      } else if (world === 'city' || world === 'paris') {
        heightDelta = absOff <= 18 ? 0.12 : 0.0;
      }

      terrainPositions.push(
        tmpPos.x + tmpRight.x * offset,
        tmpPos.y + heightDelta,
        tmpPos.z + tmpRight.z * offset
      );

      const shade = 0.88 + 0.12 * Math.sin(angle * 11 + c * 1.7);
      if (world === 'alps') {
        // Alpine grass by the road, scree and rock up the slopes, snow on top.
        const [r, g, b] =
          heightDelta > 48 ? [0.93, 0.95, 0.98] : heightDelta > 16 ? [0.52, 0.5, 0.47] : [0.4, 0.52, 0.3];
        terrainColors.push(r * shade, g * shade, b * shade);
      } else if (world === 'cross') {
        // Mud trodden in by the road, snow beyond, with a few grass patches.
        const [r, g, b] =
          absOff < roadHalfWidth + 1
            ? [0.55, 0.47, 0.4]
            : Math.sin(angle * 23 + c * 2.1) > 0.75
            ? [0.62, 0.7, 0.55]
            : [0.94, 0.96, 0.99];
        terrainColors.push(r * shade, g * shade, b * shade);
      } else {
        terrainColors.push(shade, shade, shade);
      }
    }

    if (i < segments) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let c = 0; c < cols - 1; c++) {
        if (c === 3) continue;
        const a = rowA + c;
        const b = rowA + c + 1;
        const d = rowB + c;
        const e = rowB + c + 1;
        terrainIndices.push(a, b, d, b, e, d);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(terrainPositions, 3));
  terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(terrainColors, 3));
  terrainGeo.setIndex(terrainIndices);
  terrainGeo.computeVertexNormals();

  return { roadGeo, terrainGeo };
}
