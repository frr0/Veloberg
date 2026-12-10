import * as THREE from 'three';
import { orientSegmentBetween } from './geometry';

/**
 * A simple Eiffel tower, 330 m tall, standing at (x, y, z). It is drawn without
 * fog so it shows down the street from far away.
 */
export function addEiffelTower(
  scene: THREE.Scene,
  x: number,
  y: number,
  z: number,
  isNight: boolean,
  track: <T extends { dispose: () => void }>(item: T) => T
) {
  const ironMat = track(
    new THREE.MeshLambertMaterial({
      color: isNight ? 0x9a7b4f : 0x8a7b6d,
      emissive: isNight ? new THREE.Color(0xd99b26) : new THREE.Color(0x000000),
      emissiveIntensity: isNight ? 0.55 : 0,
      flatShading: true,
      fog: false,
    })
  );
  const unitCyl = track(new THREE.CylinderGeometry(1, 1, 1, 6));
  const tower = new THREE.Group();
  tower.position.set(x, y, z);
  tower.scale.setScalar(330 / 126); // the model is 126 m tall
  const addBeam = (p1: [number, number, number], p2: [number, number, number], r: number) => {
    const m = new THREE.Mesh(unitCyl, ironMat);
    orientSegmentBetween(m, new THREE.Vector3(...p1), new THREE.Vector3(...p2), r);
    tower.add(m);
  };
  for (const [cx, cz] of [[-16, -16], [16, -16], [16, 16], [-16, 16]] as [number, number][]) {
    addBeam([cx, 0, cz], [cx * 0.56, 24, cz * 0.56], 2.2);
    addBeam([cx * 0.56, 24, cz * 0.56], [cx * 0.3, 50, cz * 0.3], 1.6);
  }
  const deck1 = new THREE.Mesh(track(new THREE.BoxGeometry(20, 3.2, 20)), ironMat);
  deck1.position.y = 24;
  const deck2 = new THREE.Mesh(track(new THREE.BoxGeometry(11.5, 2.8, 11.5)), ironMat);
  deck2.position.y = 50;
  const upper = new THREE.Mesh(track(new THREE.CylinderGeometry(1.4, 4.6, 56, 4)), ironMat);
  upper.position.y = 78;
  upper.rotation.y = Math.PI / 4;
  const antenna = new THREE.Mesh(track(new THREE.CylinderGeometry(0.25, 0.8, 18, 6)), ironMat);
  antenna.position.y = 115;
  const beacon = new THREE.Mesh(
    track(new THREE.SphereGeometry(1.6, 6, 6)),
    track(new THREE.MeshBasicMaterial({ color: 0xfef08a, fog: false }))
  );
  beacon.position.y = 124;
  tower.add(deck1, deck2, upper, antenna, beacon);
  scene.add(tower);
}
