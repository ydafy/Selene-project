import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toast } from 'sonner';
import { ContactLine } from './contact-line';

type Element = React.ReactElement<Record<string, unknown>>;
const nodes = (value: React.ReactNode): Element[] => {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!React.isValidElement<Record<string, unknown>>(value)) return [];
  return [value, ...nodes(value.props.children as React.ReactNode)];
};

const ready = {
  status: 'ready' as const,
  contact: { id: 'user-1', name: 'ana_gamer', email: 'ana@mail.mx' },
};

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
afterEach(() => {
  mock.restore();
  if (realNavigator)
    Object.defineProperty(globalThis, 'navigator', realNavigator);
});

it('shows the role, name, email and a link to the user detail', () => {
  const html = renderToStaticMarkup(<ContactLine role="buyer" state={ready} />);
  expect(html).toContain('Comprador');
  expect(html).toContain('ana_gamer');
  expect(html).toContain('ana@mail.mx');
  expect(html).toContain('href="/users/user-1"');
  expect(html).toContain('aria-label="Copiar correo de ana_gamer"');
});

it('labels the seller role', () => {
  expect(
    renderToStaticMarkup(<ContactLine role="seller" state={ready} />),
  ).toContain('Vendedor');
});

it('copies the email to the clipboard and confirms with a toast', async () => {
  const writes: string[] = [];
  const clipboard = {
    writeText: async (text: string) => void writes.push(text),
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard },
    configurable: true,
  });
  const success = spyOn(toast, 'success').mockImplementation(() => 1);
  const button = nodes(ContactLine({ role: 'buyer', state: ready })).find(
    (n) => n.props['aria-label'] === 'Copiar correo de ana_gamer',
  );
  expect(button).toBeDefined();
  await (button!.props.onClick as () => Promise<void>)();
  expect(writes).toEqual(['ana@mail.mx']);
  expect(success).toHaveBeenCalledWith('Correo copiado');
});

it('tells the admin to copy by hand when the clipboard fails', async () => {
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    },
    configurable: true,
  });
  const error = spyOn(toast, 'error').mockImplementation(() => 1);
  const button = nodes(ContactLine({ role: 'buyer', state: ready })).find(
    (n) => n.props['aria-label'] === 'Copiar correo de ana_gamer',
  );
  await (button!.props.onClick as () => Promise<void>)();
  expect(error).toHaveBeenCalledWith(
    'No se pudo copiar el correo. Selecciónalo y cópialo a mano.',
  );
});

it('shows a contact without email and offers no copy button', () => {
  const html = renderToStaticMarkup(
    <ContactLine
      role="seller"
      state={{
        status: 'ready',
        contact: { id: 'user-1', name: 'ana_gamer', email: null },
      }}
    />,
  );
  expect(html).toContain('Sin correo');
  expect(html).not.toContain('Copiar correo');
  expect(html).toContain('href="/users/user-1"');
});

it('says when there is no contact data, without a link or a copy button', () => {
  const html = renderToStaticMarkup(
    <ContactLine role="buyer" state={{ status: 'missing' }} />,
  );
  expect(html).toContain('Comprador');
  expect(html).toContain('Sin datos de contacto');
  expect(html).not.toContain('href=');
  expect(html).not.toContain('Copiar correo');
});

it('says when the contact could not load', () => {
  expect(
    renderToStaticMarkup(
      <ContactLine role="seller" state={{ status: 'error' }} />,
    ),
  ).toContain('No se pudo cargar el contacto');
});

it('says when the contact is still loading', () => {
  expect(
    renderToStaticMarkup(
      <ContactLine role="seller" state={{ status: 'loading' }} />,
    ),
  ).toContain('Cargando contacto...');
});
