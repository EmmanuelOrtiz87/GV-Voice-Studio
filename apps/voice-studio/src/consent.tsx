import { useEffect, useState } from 'react';
import type { Consent } from '../server/consent';
import { API } from './api-base';
import { useT } from './i18n';

export type SampleConsent = { consent?: Consent };
const messages = {
  es: {
    missing: 'Sin constancia',
    invalid: 'Registro ilegible',
    active: 'Autorizada hasta',
    expired: 'Autorización vencida',
    revoked: 'Autorización revocada',
    review: 'Revisá la autorización en Muestras antes de usar esta voz.',
    manage: 'Registrar autorización',
    revoke: 'Revocar autorización',
    cancel: 'Cancelar',
    reference: 'Código de la constancia',
    date: 'Vencimiento local',
    attest:
      'Confirmo que el titular autorizó la clonación, la transcripción y el envío a los motores configurados.',
    hint: 'Usá un código de 3 a 96 caracteres, sin espacios ni datos personales.',
    fail: 'No se pudo guardar. Revisá el código y la fecha, y actualizá la lista.',
    stop: 'Detiene usos futuros. Los envíos anteriores se conservan.',
  },
  en: {
    missing: 'No record',
    invalid: 'Unreadable record',
    active: 'Authorized until',
    expired: 'Authorization expired',
    revoked: 'Authorization revoked',
    review: 'Review consent in Samples before using this voice.',
    manage: 'Record consent',
    revoke: 'Revoke consent',
    cancel: 'Cancel',
    reference: 'Evidence ID',
    date: 'Local expiration time',
    attest:
      'I confirm the speaker authorized cloning, transcription and transfer to the configured engines.',
    hint: 'Enter a 3–96 character ID without spaces or personal data.',
    fail: 'Could not save. Check the ID and date, then refresh the list.',
    stop: 'Stops future use. Previous transfers are retained.',
  },
  pt: {
    missing: 'Sem registro',
    invalid: 'Registro ilegível',
    active: 'Autorizada até',
    expired: 'Autorização vencida',
    revoked: 'Autorização revogada',
    review: 'Confira a autorização em Amostras antes de usar esta voz.',
    manage: 'Registrar autorização',
    revoke: 'Revogar autorização',
    cancel: 'Cancelar',
    reference: 'Código do comprovante',
    date: 'Validade local',
    attest:
      'Confirmo que o titular autorizou a clonagem, a transcrição e o envio aos mecanismos configurados.',
    hint: 'Use um código de 3 a 96 caracteres, sem espaços nem dados pessoais.',
    fail: 'Não foi possível salvar. Confira o código e a data e atualize a lista.',
    stop: 'Impede usos futuros. Os envios anteriores são mantidos.',
  },
};
function status(item?: SampleConsent) {
  const c = item?.consent;
  if (!c) return 'missing';
  if (c.status !== 'active') return c.status;
  return Date.parse(c.expiresAt ?? '') > Date.now() ? 'active' : 'expired';
}
export function allowed(item?: SampleConsent) {
  return status(item) === 'active';
}

// One timer per panel, including authorizations beyond the browser timeout limit.
export function useExpiry(samples: SampleConsent[]) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const end = samples.reduce((next, s) => {
      const ms = Date.parse(s.consent?.expiresAt ?? '');
      return ms > now ? Math.min(ms, next) : next;
    }, Infinity);
    if (!Number.isFinite(end)) return;
    const timer = window.setTimeout(
      () => setTick((t) => t + 1),
      Math.min(end - now + 1, 2147483647),
    );
    return () => window.clearTimeout(timer);
  }, [samples, tick]);
}

export function ConsentNotice() {
  const { locale } = useT();
  return <p role="status">{messages[locale].review}</p>;
}
export function Evidence({
  sample,
  changed,
}: {
  sample: SampleConsent & { id: string };
  changed: (consent: Consent) => void;
}) {
  const { locale } = useT();
  const t = messages[locale];
  const state = status(sample);
  const active = state === 'active';
  const [editing, setEditing] = useState<'grant' | 'revoke' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = active ? 'revoke' : 'grant';
  const label = active ? t.revoke : t.manage;
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing !== action || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const data = new FormData(event.currentTarget);
      const body = {
        action,
        revision: sample.consent?.revision ?? 0,
        ...(active
          ? {}
          : {
              evidence: String(data.get('reference')).trim(),
              attested: data.has('attested'),
              expiresAt: new Date(String(data.get('expiry'))).toISOString(),
            }),
      };
      const response = await fetch(API + '/api/voice-studio/samples/' + sample.id + '/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw Error('consent');
      const result = (await response.json()) as { consent: Consent };
      setEditing(null);
      changed(result.consent);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="vs-field">
      <strong role="status">
        {t[state]} {active && new Date(sample.consent!.expiresAt!).toLocaleString(locale)}
      </strong>
      {state !== 'invalid' &&
        (editing !== action ? (
          <button
            type="button"
            className="vs-btn"
            onClick={() => {
              setEditing(action);
              setFailed(false);
            }}
          >
            {label}
          </button>
        ) : (
          <form className="vs-field" onSubmit={save}>
            {active ? (
              <small>{t.stop}</small>
            ) : (
              <>
                <label htmlFor={'ref-' + sample.id}>{t.reference}</label>
                <input
                  id={'ref-' + sample.id}
                  name="reference"
                  required
                  autoComplete="off"
                  minLength={3}
                  maxLength={96}
                  placeholder="DOC-2026-001"
                />
                <small>{t.hint}</small>
                <label htmlFor={'expiry-' + sample.id}>{t.date}</label>
                <input
                  id={'expiry-' + sample.id}
                  style={{ minWidth: 0 }}
                  type="datetime-local"
                  required
                  name="expiry"
                />
                <label>
                  <input name="attested" type="checkbox" required /> {t.attest}
                </label>
              </>
            )}
            {failed && <small role="alert">{t.fail}</small>}
            <div className="vs-card-actions" style={{ flexWrap: 'wrap' }}>
              <button
                type="submit"
                disabled={busy}
                className={'vs-btn ' + (active ? 'vs-btn-danger' : 'vs-btn-primary')}
              >
                {label}
              </button>
              <button
                type="button"
                disabled={busy}
                className="vs-btn"
                onClick={() => setEditing(null)}
              >
                {t.cancel}
              </button>
            </div>
          </form>
        ))}
    </section>
  );
}
