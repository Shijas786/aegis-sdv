const tones = {
  click: [830],
  start: [330, 494, 659],
  fault: [246, 123, 82],
  recover: [494, 740, 988],
  alert: [932, 932, 932],
  reset: [659, 494, 330],
};
let context: AudioContext | undefined;

export function sound(cue: keyof typeof tones) {
  if (!context || context.state === "closed") return;
  const ctx = context;
  tones[cue].forEach((hz, i) => {
    const t = ctx.currentTime + i * (cue === "alert" ? 0.15 : 0.069);
    const tail = cue === "click" ? 0.055 : cue === "alert" ? 0.12 : 0.36;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(cue === "click" ? 0.045 : 0.093, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + tail);
    const osc = ctx.createOscillator();
    osc.type = cue === "alert" || cue === "fault" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(hz, t);
    if (cue === "fault") osc.frequency.exponentialRampToValueAtTime(hz * 0.5, t + tail);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + tail);
  });
}

export function toggleAudio() {
  if (context) {
    void context.close();
    context = undefined;
    return false;
  }
  if (!window.AudioContext) return false;
  context = new AudioContext();
  void context.resume();
  sound("start");
  return true;
}
