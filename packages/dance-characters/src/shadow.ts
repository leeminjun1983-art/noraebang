import type { RigState } from '@gk/dance-coach';

/** The shadow lies between the feet and is wide enough for both, also in a wide stance (D-161). */
export function shadowUnder(rig: RigState): { x: number; z: number; radius: number } {
  const { ankleL, ankleR, pelvis } = rig.joints;
  const apart = Math.hypot(ankleL[0] - ankleR[0], ankleL[2] - ankleR[2]);
  // The higher the body is above the floor, the smaller the shadow.
  const lift = Math.max(0, Math.min(ankleL[1], ankleR[1]) - 0.04);
  return {
    x: (ankleL[0] + ankleR[0] + pelvis[0]) / 3,
    z: (ankleL[2] + ankleR[2] + pelvis[2]) / 3,
    radius: Math.max(0.12, Math.min(0.42, 0.13 + apart / 2) - lift * 0.4),
  };
}
