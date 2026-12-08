import { expect, it, mock } from 'bun:test';

// Keep the auth store mock out of the shared Bun module cache.
if (process.env.ADMIN_LAYOUT_CHILD !== '1') {
  it('checks the admin shell in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, ADMIN_LAYOUT_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  mock.module('@/shared/store/use-auth-store', () => ({
    useAuthStore: () => ({
      signOut: () => undefined,
      profile: { username: 'dani_selene', role: 'admin' },
    }),
  }));
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MemoryRouter } = await import('react-router-dom');
  const { Layout } = await import('./layout');

  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/']}>
      <Layout />
    </MemoryRouter>,
  );
  const doc = markupOf(html);

  it('shows inactive nav labels in platinum with blue-light icons (S14)', () => {
    const item = doc.button('Verificación');
    expect(item).toContain('text-platinum');
    expect(item).not.toMatch(/<button[^>]*text-blue-light/);
    expect(item).toMatch(/<svg[^>]*text-blue-light/);
  });

  it('keeps the active item on the lion fill', () => {
    const item = doc.button('Inicio');
    expect(item).toMatch(/<button[^>]*bg-lion text-night/);
  });

  it('writes no caption under 11 px and no blue-light text on the sidebar', () => {
    expect(html).not.toContain('text-[10px]');
    expect(doc.paragraph('Panel de administración')).toContain('text-[11px]');
    expect(doc.paragraph('Panel de administración')).toContain('text-platinum');
    expect(doc.paragraph('admin')).toContain('text-[11px]');
    expect(doc.paragraph('admin')).toContain('text-platinum');
  });

  it('puts fire only on the sign-out icon, with platinum text', () => {
    const signOut = doc.button('Cerrar Sesión');
    expect(signOut).toMatch(/<button[^>]*text-platinum/);
    expect(signOut).not.toMatch(/<button[^>]*text-fire/);
    expect(signOut).toMatch(/<svg[^>]*text-fire/);
  });
}

/** Finds the markup of the element that ends with the given text. */
function markupOf(html: string) {
  const find = (tag: string, text: string) => {
    const pattern = new RegExp(
      `<${tag}\\b(?:(?!<${tag}\\b)[\\s\\S])*?${text}</`,
    );
    const match = html.match(pattern);
    if (!match) throw new Error(`No <${tag}> with "${text}"`);
    return match[0];
  };
  return {
    button: (text: string) => find('button', text),
    paragraph: (text: string) => find('p', text),
  };
}
