// Estimate voiced pitch from one 50 ms PCM frame, with no change to the exported audio.
export function pitchHz(wav: Buffer, start: number, step: number, frame: number, rate: number) {
  if (rate < 4000 || rate > 192000 || frame > 16) return 0;
  const stride = Math.max(1, Math.floor(rate / 4000));
  const x = new Float64Array(Math.floor(step / frame / stride));
  let mean = 0;
  for (let i = 0; i < x.length; i++) {
    let value = 0;
    for (let j = 0; j < stride; j++) value += wav.readInt16LE(start + (i * stride + j) * frame);
    x[i] = value / stride;
    mean += x[i]!;
  }
  mean /= x.length;
  for (let i = 0; i < x.length; i++) x[i] = x[i]! - mean;
  const hz = rate / stride;
  let best = 0.62,
    pitch = 0;
  for (let lag = Math.ceil(hz / 360); lag <= Math.floor(hz / 70); lag++) {
    let left = 0,
      right = 0,
      cross = 0;
    for (let i = lag; i < x.length; i++) {
      const a = x[i]!,
        b = x[i - lag]!;
      left += a * a;
      right += b * b;
      cross += a * b;
    }
    // Prefer the first strong peak over octave errors at multiples of the period.
    const score = cross / Math.sqrt(left * right) - (lag / hz) * 6;
    if (score > best) {
      best = score;
      pitch = hz / lag;
    }
  }
  return pitch;
}
