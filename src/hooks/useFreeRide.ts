import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { FreeRideMode } from '../components/FreeRideControl';
import type { RoadWorld } from '../components/RoadScene3D';
import { buildWorldTerrain } from '../services/fit/virtualRoutes';
import type { WorkoutEngine } from '../services/workout/workoutEngine';
import type { CyclingPhysicsEngine } from '../services/physics/speedCalculator';

/**
 * Wind resistance coefficient sent to the trainer in simulation mode (kg/m), the
 * usual value of a rider on the hoods.
 */
export const SIM_WIND_COEFFICIENT = 0.51;

/** The trainer controls the free ride needs. */
export interface FreeRideTrainer {
  setTargetPower(watts: number): Promise<boolean>;
  setSimulationGrade(gradePercent: number, crr: number, cw: number): Promise<boolean>;
}

interface FreeRideOptions {
  /** Ref to the loaded workout; free ride is when there is none. */
  currentWorkoutRef: MutableRefObject<unknown>;
  workoutEngineRef: MutableRefObject<WorkoutEngine>;
  isFreeRide: boolean;
  roadWorld: RoadWorld;
  trainer: FreeRideTrainer;
  trainerConnected: boolean;
}

/**
 * Free ride: the trainer follows the grade of the world's road ('sim'), or
 * holds the watts the rider sets ('erg').
 */
export function useFreeRide({
  currentWorkoutRef,
  workoutEngineRef,
  isFreeRide,
  roadWorld,
  trainer,
  trainerConnected,
}: FreeRideOptions) {
  const [freeRideMode, setFreeRideMode] = useState<FreeRideMode>(() =>
    localStorage.getItem('velopulse_free_ride_mode') === 'erg' ? 'erg' : 'sim'
  );
  const roadSimActive = isFreeRide && freeRideMode === 'sim';
  const roadSimActiveRef = useRef(roadSimActive);
  roadSimActiveRef.current = roadSimActive;
  const terrain = useMemo(() => buildWorldTerrain(roadWorld), [roadWorld]);
  const terrainRef = useRef(terrain);
  terrainRef.current = terrain;
  const [roadGrade, setRoadGrade] = useState(() => terrain.gradeAt(0));
  // Grade the trainer last accepted; null sends it again on the next second.
  const lastSentGradeRef = useRef<number | null>(null);
  // Watts the rider set in free ride ERG; null until the first change.
  const manualTargetRef = useRef<number | null>(null);

  // Target of the second: the workout's, or in free ride the rider's watts.
  const freeRideTarget = useCallback((): number => {
    if (!currentWorkoutRef.current && manualTargetRef.current !== null) return manualTargetRef.current;
    return workoutEngineRef.current.calculateInstantaneousTargetWatts();
  }, [currentWorkoutRef, workoutEngineRef]);

  useEffect(() => {
    try {
      localStorage.setItem('velopulse_free_ride_mode', freeRideMode);
    } catch {
      // ignore storage errors
    }
  }, [freeRideMode]);

  // Grade of the road under the wheel, once a second: in free ride it sets the
  // trainer's resistance and the virtual speed.
  const tickRoadGrade = useCallback(
    (physicsEngine: CyclingPhysicsEngine, crr: number) => {
      if (roadSimActiveRef.current) {
        const grade = terrainRef.current.gradeAt(physicsEngine.getDistanceMeters());
        physicsEngine.setRoadGrade(grade);
        setRoadGrade(grade);
        const lastSent = lastSentGradeRef.current;
        if (lastSent === null || Math.abs(grade - lastSent) >= 0.1) {
          lastSentGradeRef.current = grade;
          void trainer.setSimulationGrade(grade, crr, SIM_WIND_COEFFICIENT).then((ok) => {
            if (!ok && lastSentGradeRef.current === grade) lastSentGradeRef.current = null;
          });
        }
      } else {
        physicsEngine.setRoadGrade(null);
      }
    },
    [trainer]
  );

  // When the free ride mode, the world or the trainer changes, the trainer gets
  // its instruction again: the grade on the next second, or the ERG watts now.
  useEffect(() => {
    lastSentGradeRef.current = null;
    if (isFreeRide && freeRideMode === 'erg') {
      void trainer.setTargetPower(freeRideTarget());
    }
  }, [isFreeRide, freeRideMode, roadWorld, trainerConnected, trainer, freeRideTarget]);

  /** The rider's +/- in free ride ERG: returns the new target, within 50-800 W. */
  const adjustManualWatts = useCallback(
    (delta: number): number => {
      const newTarget = Math.max(50, Math.min(800, freeRideTarget() + delta));
      manualTargetRef.current = newTarget;
      void trainer.setTargetPower(newTarget);
      return newTarget;
    },
    [freeRideTarget, trainer]
  );

  return {
    freeRideMode,
    setFreeRideMode,
    roadSimActive,
    terrain,
    roadGrade,
    freeRideTarget,
    tickRoadGrade,
    adjustManualWatts,
  };
}
