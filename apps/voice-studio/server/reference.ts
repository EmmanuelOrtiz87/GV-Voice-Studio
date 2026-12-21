/** Voicebox accepts at most 30 seconds. Use the same PCM frames for ASR and synthesis. */
export function voiceReference(
  input: Uint8Array,
  natural = false,
): { bytes: Uint8Array; shortened: boolean } {
  const wav = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const original = { bytes: input, shortened: false };
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE')
    return original;
  let rate = 0;
  let frame = 0;
  let pcm16 = false;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const tag = wav.toString('ascii', pos, pos + 4);
    const size = wav.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > wav.length) return original;
    if (tag === 'fmt ' && size >= 16) {
      rate = wav.readUInt32LE(start + 4);
      frame = wav.readUInt16LE(start + 12);
      pcm16 = wav.readUInt16LE(start) === 1 && wav.readUInt16LE(start + 14) === 16;
    }
    if (tag === 'data' && frame && rate && size > 30 * rate * frame) {
      if (!pcm16 || frame % 2) throw Error('Para referencias largas usá WAV PCM de 16 bits.');
      if (natural) {
        // Compare contiguous speech only. Never splice syllables or time-stretch the speaker.
        const step = Math.max(1, Math.round(rate / 20)) * frame;
        const power: number[] = [],
          clipped: number[] = [];
        for (let p = start; p + step <= start + size; p += step) {
          let sum = 0,
            clips = 0;
          for (let j = p; j < p + step; j += 2) {
            const amplitude = wav.readInt16LE(j);
            sum += amplitude ** 2;
            if (Math.abs(amplitude) > 32500) clips++;
          }
          power.push(Math.sqrt(sum / (step / 2)));
          clipped.push(clips > 0 ? 1 : 0);
        }
        const sorted = power.filter((_, i) => !clipped[i]).sort((a, b) => a - b);
        const loud = sorted[Math.floor(sorted.length * 0.9)]!;
        if (!loud || loud < 64)
          throw Error('La toma tiene muy poca señal. Grabá más cerca del micrófono.');
        const floor = Math.max(32, loud * 0.08);
        let best = -Infinity,
          first = 0,
          last = 0;
        for (let a = 0; a + 240 <= power.length; a++) {
          if (a && power[a]! > floor) continue;
          let speech = 0,
            pause = 0,
            distortion = 0,
            gap = 0;
          for (let b = a; b < Math.min(a + 400, power.length); b++) {
            if (power[b]! > floor) {
              speech++;
              pause = 0;
            } else gap = Math.max(gap, ++pause);
            distortion += clipped[b]!;
            const n = b - a + 1;
            if (n < 240) continue;
            const score =
              -Math.abs(speech / n - 0.78) -
              distortion * 0.2 -
              Math.max(0, gap - 12) / 20 -
              (power[a]! + power[b]!) / loud -
              Math.abs(n - 320) / 1600;
            if (score > best && speech >= 160) {
              best = score;
              first = a;
              last = b + 1;
            }
          }
        }
        if (!last) throw Error('Falta habla continua para preparar la referencia.');
        const bytes = Buffer.concat([
          wav.subarray(0, start),
          wav.subarray(start + first * step, start + last * step),
        ]);
        bytes.writeUInt32LE(bytes.length - 8, 4);
        bytes.writeUInt32LE(bytes.length - start, pos + 4);
        return { bytes, shortened: true };
      }
      // End at the quietest 80 ms window between seconds 12 and 20.
      const step = Math.max(1, Math.round(rate * 0.08)) * frame;
      let best = Infinity;
      let length = 0;
      for (let end = 12 * rate * frame; end <= 20 * rate * frame; end += step) {
        let energy = 0;
        for (let i = start + end - step; i < start + end; i += 2) energy += wav.readInt16LE(i) ** 2;
        if (energy <= best) {
          best = energy;
          length = end;
        }
      }
      const bytes = Buffer.from(wav.subarray(0, start + length));
      bytes.writeUInt32LE(bytes.length - 8, 4);
      bytes.writeUInt32LE(length, pos + 4);
      return { bytes, shortened: true };
    }
    pos = start + size + (size % 2);
  }
  return original;
}
