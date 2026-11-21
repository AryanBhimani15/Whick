// Turns the bass level of what the PC is playing into a beat the visuals can
// move to. `value` jumps toward 1 on each kick and falls away quickly;
// `swell` follows how full the low end is, slowly.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

const JUMP = 1.4; // a kick is bass this many times louder than the last moment's average
const MIN_GAP_MS = 140; // two kicks can't be closer than this
const SILENCE = 0.003;

export class Pulse {
  constructor() {
    this.value = 0;
    this.eased = 0;
    this.swell = 0;
    this.average = 0;
    this.loudest = 0;
    this.level = 0;
    this.fedAt = 0;
    this.kickAt = 0;
  }

  /** @param {number} bass loudness of the low end, 0..1, as reported by the app */
  feed(bass) {
    const now = performance.now();
    const dt = this.fedAt ? Math.min(0.2, (now - this.fedAt) / 1000) : 0.025;
    this.fedAt = now;
    // The loudest recent bass sets the scale, so quiet and loud songs both move.
    this.loudest = Math.max(bass, this.loudest * Math.exp(-dt / 6));
    if (this.loudest < SILENCE) {
      this.average = bass;
      this.level = 0;
      return;
    }
    const jump = bass / (this.average + 1e-5);
    if (jump > JUMP && bass > this.loudest * 0.3 && now - this.kickAt > MIN_GAP_MS) {
      this.value = Math.max(this.value, 0.4 + 0.6 * clamp01((jump - JUMP) / 1.2));
      this.kickAt = now;
    }
    this.average += (bass - this.average) * (1 - Math.exp(-dt / 0.35));
    this.level = bass / this.loudest;
  }

  /** Call once per frame. @param {number} dt seconds since the last frame */
  tick(dt) {
    // Windows sends nothing while nothing plays, so silence is "no news".
    if (performance.now() - this.fedAt > 300) this.level = 0;
    this.value *= Math.exp(-dt * 5);
    // The visuals get a rounded-off version, so a kick reads as a push, not a jolt.
    this.eased += (this.value - this.eased) * (1 - Math.exp(-dt / 0.06));
    this.swell += (this.level - this.swell) * (1 - Math.exp(-dt / 0.25));
    return this.eased;
  }
}
