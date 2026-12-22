type Note = [frequency: number, startsAt: number, length: number];

const SOUNDS = {
  arrive: [[660, 0, 0.09], [880, 0.09, 0.14]],
  collect: [[784, 0, 0.08], [988, 0.07, 0.08], [1319, 0.14, 0.22]],
  skip: [[330, 0, 0.1], [262, 0.09, 0.16]],
  finish: [[523, 0, 0.12], [659, 0.12, 0.12], [784, 0.24, 0.12], [1047, 0.36, 0.4]],
} satisfies Record<string, Note[]>;

export type SoundName = keyof typeof SOUNDS;

let context: AudioContext | undefined;

/** Plays a short synthesised cue and, where supported, a matching vibration. Never throws. */
export function playSound(name: SoundName): void {
  try {
    navigator.vibrate?.(name === 'collect' || name === 'finish' ? [30, 40, 60] : 20);
    context ??= new AudioContext();
    void context.resume();
    const now = context.currentTime;
    for (const [frequency, startsAt, length] of SOUNDS[name]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.18, now + startsAt);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startsAt + length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(now + startsAt);
      oscillator.stop(now + startsAt + length);
    }
  } catch {
    // Sound is a bonus; the quest carries on without it.
  }
}
