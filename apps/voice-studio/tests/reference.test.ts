import { describe, expect, it } from 'vitest';
import { voiceReference } from '../server/reference.js';
import { bridgeSampleToVoicebox } from '../server/voicebox.js';

function recording(seconds: number) {
  const wav = Buffer.alloc(44 + seconds * 16000 * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  wav.fill(5, 44);
  if (seconds > 16) wav.fill(0, 44 + 32000 * 15, 44 + 32000 * 16);
  return wav;
}

describe('Voicebox reference length', () => {
  it('finds continuous speech beyond a clipped intro without editing the input', () => {
    const wav = recording(60);
    wav.fill(0xff, 44, 44 + 32000 * 22);
    for (let i = 44; i < 44 + 32000 * 18; i += 2) wav.writeInt16LE(32767, i);
    wav.fill(0, 44 + 32000 * 39);
    const before = Buffer.from(wav);
    const { bytes } = voiceReference(wav, true);
    expect(bytes.length).toBeGreaterThanOrEqual(44 + 12 * 32000);
    expect(bytes.length).toBeLessThanOrEqual(44 + 20 * 32000);
    expect(Buffer.from(bytes).readInt16LE(44 + 32000)).toBe(1285);
    expect(wav.equals(before)).toBe(true);
    wav.fill(0, 44);
    expect(() => voiceReference(wav, true)).toThrow(/señal/);
  });
  it('leaves a 30 second sample intact', () => {
    const wav = recording(30);
    expect(voiceReference(wav).bytes).toBe(wav);
  });
  it('chooses the quiet pause and rewrites only the in-memory clip header', () => {
    const wav = recording(85);
    const before = Buffer.from(wav);
    const clip = Buffer.from(voiceReference(wav).bytes);
    expect(clip.readUInt32LE(4)).toBe(clip.length - 8);
    expect(clip.readUInt32LE(40)).toBe(16 * 32000);
    expect(clip.length).toBe(44 + 16 * 32000);
    expect(wav.equals(before)).toBe(true);
  });
  it('does not pair a full transcript with shortened audio', async () => {
    await expect(
      bridgeSampleToVoicebox(
        {
          id: 'qa',
          ownerId: 'qa',
          createdAt: '',
          label: 'QA',
          refPath: 'qa.wav',
          lang: 'es',
          engine: 'coqui-xtts',
          refText: 'Full recording',
        },
        {
          readFile: async () => recording(85),
          fetchImpl: async () => {
            throw Error('unexpected upload');
          },
        },
      ),
    ).rejects.toThrow(/transcrip/);
  });
});
