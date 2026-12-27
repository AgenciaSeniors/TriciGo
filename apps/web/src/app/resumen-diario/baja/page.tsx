'use client';

// Page behind "Dejar de recibir este resumen" in the team daily digest (00656). How the link of the
// e-mail travels, and why only the buttons change anything: lib/signedEmailLink.ts. The buttons call
// the team-digest-unsubscribe Edge Function, which checks the token and records the choice.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Badge, CheckIcon, EmailLinkCard, Heading, MailIcon, PrimaryButton, SecondaryButton, Text, linkStyle,
} from '@/components/EmailLinkCard';
import { callWithEmailLink, takeSignedEmailLink, type EmailLinkErrorReason, type SignedEmailLink } from '@/lib/signedEmailLink';

type Action = 'out' | 'in';
type View =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: Action }
  | { kind: 'error'; reason: EmailLinkErrorReason; retry: Action | null; retryAfterMin: number | null };

const DIGEST_SCHEDULE =
  'El envío del resumen del día anterior está previsto para las 7:05 de la mañana, hora de Cuba. Puede llegarte más tarde.';
const SUPPORT_EMAIL = 'soporte@tricigo.com';
const SAVING = 'Guardando…';

export default function TeamDigestUnsubscribePage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState<Action | null>(null);
  const linkRef = useRef<SignedEmailLink | null>(null);
  const readRef = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice in development: read the link once.
    if (readRef.current) return;
    readRef.current = true;
    linkRef.current = takeSignedEmailLink();
    setView(linkRef.current ? { kind: 'ready' } : { kind: 'error', reason: 'bad_link', retry: null, retryAfterMin: null });
  }, []);

  async function submit(action: Action) {
    const link = linkRef.current;
    if (!link || busy) return;
    setBusy(action);
    const answer = await callWithEmailLink('team-digest-unsubscribe', link, { action });
    setBusy(null);
    if (answer.ok) {
      setView({ kind: action });
      return;
    }
    const { reason, retryAfterMin } = answer;
    // A link that is wrong, or of an account that is gone, does not get better by trying again.
    const retry = reason === 'bad_link' || reason === 'not_found' ? null : action;
    setView({ kind: 'error', reason, retry, retryAfterMin });
  }

  return (
    <EmailLinkCard eyebrow="Resumen diario del equipo">
      {view.kind === 'loading' && <Heading>Un momento…</Heading>}

      {view.kind === 'ready' && (
        <>
          <Badge tone="brand">
            <MailIcon />
          </Badge>
          <Heading>¿Quieres dejar de recibirlo?</Heading>
          <Text>
            {DIGEST_SCHEDULE} Si dejas de recibirlo, puedes volver a activarlo con el enlace de este mismo correo.
          </Text>
          <PrimaryButton busyLabel={SAVING} busy={busy === 'out'} disabled={busy !== null} onClick={() => submit('out')}>
            Dejar de recibir este resumen
          </PrimaryButton>
        </>
      )}

      {view.kind === 'out' && (
        <>
          <Badge tone="success">
            <CheckIcon />
          </Badge>
          <Heading>Listo, ya no lo vas a recibir</Heading>
          <Text>
            No te vamos a mandar más el resumen diario. Si cambias de idea, puedes volver a activarlo ahora
            o más tarde con el enlace del correo.
          </Text>
          <SecondaryButton busyLabel={SAVING} busy={busy === 'in'} disabled={busy !== null} onClick={() => submit('in')}>
            Volver a recibirlo
          </SecondaryButton>
        </>
      )}

      {view.kind === 'in' && (
        <>
          <Badge tone="success">
            <CheckIcon />
          </Badge>
          <Heading>Listo, lo vas a volver a recibir</Heading>
          <Text>{DIGEST_SCHEDULE}</Text>
          <button
            type="button"
            style={textButtonStyle}
            disabled={busy !== null}
            onClick={() => submit('out')}
          >
            {busy === 'out' ? SAVING : 'Dejar de recibirlo'}
          </button>
        </>
      )}

      {view.kind === 'error' && (
        <>
          <Badge tone="warning">
            <span aria-hidden="true" style={{ fontSize: '1.5rem', fontWeight: 800, lineHeight: 1 }}>
              !
            </span>
          </Badge>
          <ErrorCopy reason={view.reason} retryAfterMin={view.retryAfterMin} />
          {view.retry !== null && (
            <PrimaryButton
              busyLabel={SAVING}
              busy={busy !== null}
              disabled={busy !== null}
              onClick={() => {
                if (view.retry) void submit(view.retry);
              }}
            >
              Intentar de nuevo
            </PrimaryButton>
          )}
        </>
      )}
    </EmailLinkCard>
  );
}

function ErrorCopy({ reason, retryAfterMin }: { reason: EmailLinkErrorReason; retryAfterMin: number | null }) {
  const support = (
    <a href={`mailto:${SUPPORT_EMAIL}`} style={linkStyle}>
      {SUPPORT_EMAIL}
    </a>
  );
  switch (reason) {
    case 'bad_link':
      return (
        <>
          <Heading>Este enlace ya no funciona</Heading>
          <Text>
            Puede estar incompleto, mal copiado o ser de un correo viejo. Ábrelo de nuevo desde el botón
            «Dejar de recibir este resumen» del último resumen que te llegó. Si sigue sin funcionar, escríbenos
            a {support}.
          </Text>
        </>
      );
    case 'not_found':
      return (
        <>
          <Heading>No encontramos tu cuenta</Heading>
          <Text>
            La cuenta de este enlace ya no existe en TriciGo, así que no te va a llegar el resumen. Si crees que
            es un error, escríbenos a {support}.
          </Text>
        </>
      );
    case 'rate_limited':
      return (
        <>
          <Heading>Demasiados intentos</Heading>
          <Text>
            Por seguridad, esperamos un rato antes de aceptar más cambios desde esta conexión.{' '}
            {retryAfterMin === null
              ? 'Vuelve a intentarlo más tarde.'
              : retryAfterMin <= 1
                ? 'Vuelve a intentarlo en un minuto.'
                : `Vuelve a intentarlo en ${retryAfterMin} minutos.`}
          </Text>
        </>
      );
    case 'network':
      return (
        <>
          <Heading>No pudimos conectarnos</Heading>
          <Text>Revisa tu conexión a internet y vuelve a intentarlo.</Text>
        </>
      );
    case 'server':
      return (
        <>
          <Heading>No pudimos guardar tu elección</Heading>
          <Text>
            Tuvimos un problema de nuestro lado. Vuelve a intentarlo en unos minutos; si sigue pasando,
            escríbenos a {support}.
          </Text>
        </>
      );
  }
}

const textButtonStyle: CSSProperties = {
  marginTop: 'var(--space-lg)',
  padding: 'var(--space-sm)',
  background: 'none',
  border: 'none',
  fontFamily: 'inherit',
  fontSize: 'var(--text-sm)',
  color: 'var(--text-secondary)',
  textDecoration: 'underline',
  cursor: 'pointer',
};

