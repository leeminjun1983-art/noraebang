/** M12 error codes (work order §21: every module has its own). */
export const DANCE_ERRORS = {
  /** The choreography document is not valid; details list every problem. */
  DANCE_INVALID_CHOREOGRAPHY: 'DANCE_INVALID_CHOREOGRAPHY',
  /** The operator did not confirm the right to use the choreography. */
  DANCE_RIGHTS_REQUIRED: 'DANCE_RIGHTS_REQUIRED',
  /** One of the videos already has other choreography. */
  DANCE_VIDEO_TAKEN: 'DANCE_VIDEO_TAKEN',
  DANCE_NOT_FOUND: 'DANCE_NOT_FOUND',
  /** No choreography and no practice moves for this song. */
  DANCE_UNSUPPORTED: 'DANCE_UNSUPPORTED',
  /** The browser has no camera, or no way to ask for one. */
  DANCE_CAMERA_UNAVAILABLE: 'DANCE_CAMERA_UNAVAILABLE',
  /** The dancer (or the browser) said no to the camera. */
  DANCE_CAMERA_DENIED: 'DANCE_CAMERA_DENIED',
  /** The on-device pose estimator could not be loaded. */
  DANCE_ANALYSIS_UNAVAILABLE: 'DANCE_ANALYSIS_UNAVAILABLE',
} as const;

export type DanceErrorCode = (typeof DANCE_ERRORS)[keyof typeof DANCE_ERRORS];
