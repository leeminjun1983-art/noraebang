// Runs in the karaoke page inside the app, before the page's own code.
//
// The page thinks it opens the microphone and a connection of the browser. In truth the app opens the
// phone's microphone itself and sends it to the TV; only the set-up messages pass through here. So the
// web site needs no change for the app.
(() => {
  const native = window.NoraebangNative;
  // A screen (/tv) plays microphones and needs the browser's own connection.
  if (!native || window.top !== window || /\/tv\b/.test(location.pathname)) return;

  let next = 1;
  const waiting = new Map();
  const peers = new Map();
  const tell = (op, more) => native.postMessage(JSON.stringify({ op, ...more }));
  const ask = (op, more) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      tell(op, { id, ...more });
    });
  native.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.event === 'heard') {
      // For the operator's list, like the page's own measurement: names of the ways and milliseconds only.
      const estimate = document.querySelector('[data-testid="mic-latency"]')?.dataset.ms;
      const body = JSON.stringify({ level: 'warn', module: 'M09', code: 'MIC_DELAY', message: `${message.value}, page estimate ${estimate ?? '?'}`, context: { path: location.pathname } });
      void fetch('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => {});
      return;
    }
    if (message.event === 'bluetooth') {
      window.NoraebangBluetooth.onstop?.();
      return;
    }
    if (message.event) {
      peers.get(message.pc)?._event(message.event, message.value);
      return;
    }
    const asked = waiting.get(message.id);
    waiting.delete(message.id);
    if (!asked) return;
    if (message.error) asked.reject(new DOMException(message.error, message.error === 'denied' ? 'NotAllowedError' : 'OperationError'));
    else asked.resolve(message.value);
  };

  // Singing over Bluetooth in a room (D-262): the page plays the song, the app the voice.
  window.NoraebangBluetooth = { start: () => ask('bluetooth'), stop: () => tell('bluetooth-off'), onstop: null };

  // The page's own "measure" hears nothing, because it never gets the sound: the app measures instead.
  window.addEventListener(
    'click',
    (press) => {
      if (!press.target?.closest?.('[data-testid="mic-measure"]')) return;
      press.preventDefault();
      press.stopImmediatePropagation();
      tell('measure');
    },
    true,
  );

  // Echo and voice tone: chosen in the page, made by the app.
  const PREFS = 'gk.prefs.v1';
  const sound = () => {
    try {
      const { echo = 'off', tone = 'original' } = JSON.parse(localStorage.getItem(PREFS) ?? '{}').mic ?? {};
      tell('sound', { echo, tone });
    } catch {
      // No settings yet.
    }
  };
  const keep = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    keep.call(this, key, value);
    if (key === PREFS) sound();
  };
  sound();

  // What needs the microphone inside the page cannot work here, so it is not offered: the two ways of
  // holding the phone (the app has one microphone of its own), the recording test and the singing score.
  const hidden = new CSSStyleSheet();
  hidden.replaceSync('fieldset:has([data-testid="mic-hold"]), fieldset:has([data-testid="mic-sound-hold"]), [data-testid="mic-test"], [data-testid="mic-sound-live"], [data-testid="score-card"] { display: none !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, hidden];

  const media = navigator.mediaDevices;
  if (media) {
    const open = media.getUserMedia.bind(media);
    media.getUserMedia = async (wants) => {
      if (wants?.video || !wants?.audio) return open(wants); // the camera stays with the browser
      await ask('permission');
      // Stands for the microphone in the page; silent, because the page never gets the sound.
      const context = new AudioContext();
      const stream = context.createMediaStreamDestination().stream;
      const track = stream.getAudioTracks()[0];
      let enabled = true;
      tell('mute', { pc: 0, muted: false });
      Object.defineProperty(track, 'enabled', {
        get: () => enabled,
        set: (value) => {
          enabled = Boolean(value);
          tell('mute', { pc: 0, muted: !enabled });
        },
      });
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        void context.close().catch(() => {});
      };
      return stream;
    };
  }

  const senderOf = (track) => {
    const sender = { track: track ?? null, replaceTrack: async (other) => void (sender.track = other) };
    return sender;
  };

  window.RTCPeerConnection = class {
    constructor(configuration) {
      this._pc = next++;
      this.connectionState = 'new';
      this.onicecandidate = null;
      this.onconnectionstatechange = null;
      peers.set(this._pc, this);
      const iceServers = (configuration?.iceServers ?? []).map(({ urls }) => ({ urls: [].concat(urls) }));
      tell('create', { pc: this._pc, iceServers });
    }
    _event(kind, value) {
      if (kind === 'ice') this.onicecandidate?.({ candidate: { ...value, toJSON: () => value } });
      if (kind === 'state') {
        this.connectionState = value;
        this.onconnectionstatechange?.();
      }
    }
    addTrack(track) {
      return senderOf(track);
    }
    addTransceiver(track) {
      return { sender: senderOf(typeof track === 'string' ? null : track) };
    }
    async createOffer() {
      return { type: 'offer', sdp: await ask('offer', { pc: this._pc }) };
    }
    async setLocalDescription({ sdp }) {
      await ask('local', { pc: this._pc, sdp });
    }
    async setRemoteDescription({ sdp }) {
      await ask('remote', { pc: this._pc, sdp });
    }
    async addIceCandidate({ candidate, sdpMid, sdpMLineIndex }) {
      await ask('ice', { pc: this._pc, candidate, sdpMid: sdpMid ?? '0', sdpMLineIndex: sdpMLineIndex ?? 0 });
    }
    async getStats() {
      const roundTrip = await ask('stats', { pc: this._pc });
      return roundTrip === null ? [] : [{ type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: roundTrip }];
    }
    close() {
      if (!peers.delete(this._pc)) return;
      this.connectionState = 'closed';
      tell('close', { pc: this._pc });
    }
  };
})();
