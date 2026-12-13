/** What a browser needs for the phone microphone. */
export interface MicEnvironment {
  /** `window.isSecureContext` — browsers give the microphone to HTTPS pages (and localhost) only. */
  secure: boolean;
  /** `navigator.mediaDevices.getUserMedia` exists. */
  getUserMedia: boolean;
  /** `RTCPeerConnection` exists. */
  peerConnection: boolean;
}

export type MicUnsupportedReason = 'insecure' | 'no-microphone-api' | 'no-webrtc';
export type MicSupport = { supported: true } | { supported: false; reason: MicUnsupportedReason };

/** Sending needs the microphone and WebRTC over a secure page. */
export function detectSenderSupport(environment: MicEnvironment): MicSupport {
  if (!environment.secure) return { supported: false, reason: 'insecure' };
  if (!environment.getUserMedia) return { supported: false, reason: 'no-microphone-api' };
  if (!environment.peerConnection) return { supported: false, reason: 'no-webrtc' };
  return { supported: true };
}

/** Receiving (the screen) needs WebRTC only. */
export function detectReceiverSupport(environment: Pick<MicEnvironment, 'peerConnection'>): MicSupport {
  return environment.peerConnection ? { supported: true } : { supported: false, reason: 'no-webrtc' };
}
