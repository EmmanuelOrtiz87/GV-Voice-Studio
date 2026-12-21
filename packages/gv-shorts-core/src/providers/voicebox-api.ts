/** Voicebox HTTP compatibility: older OpenAI bridges and native v0.6 REST API. */
export async function requestVoiceboxSpeech(opts: {
  baseUrl: string;
  voice: string;
  presetOnly?: boolean;
  text: string;
  engine?: string | undefined;
  lang?: string | undefined;
  instructions?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  modelSize?: '0.6B' | '1.7B' | undefined;
}): Promise<Uint8Array> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const request = (route: string, body?: unknown): Promise<Response> =>
    fetchImpl(`${opts.baseUrl}${route}`, {
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(180_000),
    });
  const checked = async (response: Response): Promise<Response> => {
    if (!response.ok)
      throw new Error(`voicebox HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
    return response;
  };
  // A preset ID can also be a custom profile name. Resolve the native catalog first.
  // The compatibility endpoint chooses the default variant for an engine name.
  // Only the native request carries the model_size selected in Voice Studio.
  let response =
    opts.presetOnly || opts.modelSize
      ? undefined
      : await request('/v1/audio/speech', {
          input: opts.text,
          voice: opts.voice,
          response_format: 'wav',
          ...(opts.engine ? { model: opts.engine } : {}),
          ...(opts.instructions ? { instructions: opts.instructions } : {}),
        });
  // Only a missing route enables native discovery; never duplicate failed inference.
  const errorBody =
    response?.status === 404
      ? ((await response
          .clone()
          .json()
          .catch(() => null)) as { detail?: string } | null)
      : null;
  const missingRoute = errorBody?.detail === 'Not Found';
  if (!response || missingRoute) {
    const profiles = (await (await checked(await request('/profiles'))).json()) as Array<{
      id: string;
      name: string;
      language?: string;
      preset_engine?: string;
      preset_voice_id?: string;
    }>;
    let profile = opts.presetOnly
      ? undefined
      : profiles.find((p) => p.id === opts.voice || p.name === opts.voice);
    if (!profile && opts.engine) {
      const presets = (await (
        await checked(await request(`/profiles/presets/${encodeURIComponent(opts.engine)}`))
      ).json()) as {
        voices?: Array<{ voice_id: string; language: string }>;
      };
      const preset = presets.voices?.find((v) => v.voice_id === opts.voice);
      if (preset) {
        profile = profiles.find(
          (p) => p.preset_engine === opts.engine && p.preset_voice_id === opts.voice,
        );
        if (!profile)
          profile = (await (
            await checked(
              await request('/profiles', {
                name: `GV preset ${opts.engine} ${opts.voice}`,
                voice_type: 'preset',
                preset_engine: opts.engine,
                preset_voice_id: opts.voice,
                language: preset.language,
              }),
            )
          ).json()) as typeof profile;
      }
    }
    if (!profile) throw new Error(`voicebox: voice profile or preset not found: ${opts.voice}`);
    response = await request('/generate/stream', {
      profile_id: profile.id,
      text: opts.text,
      language: opts.lang ?? profile.language ?? 'en',
      ...(opts.engine ? { engine: opts.engine } : {}),
      ...(opts.instructions ? { instruct: opts.instructions } : {}),
      ...(opts.modelSize ? { model_size: opts.modelSize } : {}),
    });
  }
  await checked(response);
  return new Uint8Array(await response.arrayBuffer());
}
