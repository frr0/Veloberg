import * as THREE from 'three';

/**
 * Helper: positions & orients a unit-Y cylinder (height 1) between two 3D points.
 */
export function orientSegmentBetween(
  mesh: THREE.Object3D,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radiusScale = 1
) {
  const dir = _segDir.subVectors(p2, p1);
  const len = dir.length();
  if (len < 0.0001) return;
  mesh.position.copy(p1).addScaledVector(dir, 0.5);
  mesh.scale.set(radiusScale, len, radiusScale);
  mesh.quaternion.setFromUnitVectors(_upVec, dir.divideScalar(len));
}

const _segDir = new THREE.Vector3();

const _upVec = new THREE.Vector3(0, 1, 0);
