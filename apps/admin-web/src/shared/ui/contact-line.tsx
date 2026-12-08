import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import type { ContactState, UserContact } from '@/shared/lib/user-contacts';
import { workbenchFocus } from './workbench-focus';

const ROLE_LABELS = { buyer: 'Comprador', seller: 'Vendedor' } as const;

const STATUS_TEXT = {
  loading: 'Cargando contacto...',
  error: 'No se pudo cargar el contacto',
  missing: 'Sin datos de contacto',
} as const;

interface ContactLineProps {
  role: keyof typeof ROLE_LABELS;
  state: ContactState;
}

async function copyEmail(email: string) {
  try {
    await navigator.clipboard.writeText(email);
    toast.success('Correo copiado');
  } catch {
    toast.error('No se pudo copiar el correo. Selecciónalo y cópialo a mano.');
  }
}

/** Plain render helper (no hooks), so card tests can reach the copy button. */
function contactDetails(contact: UserContact) {
  const name = contact.name ?? 'Sin nombre';
  const email = contact.email;
  return (
    <>
      <span className="font-semibold text-platinum">{name}</span>
      {email ? (
        <>
          <span className="break-all">{email}</span>
          <button
            type="button"
            aria-label={`Copiar correo de ${name}`}
            title="Copiar correo"
            onClick={() => copyEmail(email)}
            className={`rounded-md p-1 text-blue-light hover:text-platinum ${workbenchFocus}`}
          >
            <Copy size={12} />
          </button>
        </>
      ) : (
        <span>Sin correo</span>
      )}
      <a
        href={`/users/${contact.id}`}
        target="_blank"
        rel="noreferrer"
        className={`rounded-md underline hover:text-platinum ${workbenchFocus}`}
      >
        Ver usuario
      </a>
    </>
  );
}

/** The buyer or seller to contact from a queue card: name, email, copy and a link to the user. */
export const ContactLine = ({ role, state }: ContactLineProps) => (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-blue-light">
    <span>{ROLE_LABELS[role]}:</span>
    {state.status === 'ready' ? (
      contactDetails(state.contact)
    ) : (
      <span>{STATUS_TEXT[state.status]}</span>
    )}
  </div>
);
