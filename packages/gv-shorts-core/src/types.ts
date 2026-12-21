export interface TtsProvider {
  readonly name: string;
  synthesize(input: {
    text: string;
    voice?: string;
    lang?: string;
    instructions?: string;
  }): Promise<TtsResult>;
}
export interface TtsResult {
  wavPath: string;
  durationMs: number;
  provider: string;
  voice: string;
}
