import { Link } from 'react-router-dom';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

/** An unknown path inside the protected layout (#865): the sidebar stays. */
export const NotFoundPage = () => (
  <div className="mx-auto flex max-w-md flex-col items-center py-24 text-center">
    <h1 className="text-2xl font-bold tracking-tight text-platinum sm:text-3xl">
      No encontramos esta página
    </h1>
    <p className="mt-2 text-sm text-blue-light">
      La dirección no existe o cambió. Vuelve al inicio para seguir trabajando.
    </p>
    <Link
      to="/"
      className={`mt-6 inline-flex min-h-11 items-center rounded-xl bg-lion px-4 text-sm font-bold text-night ${workbenchFocus}`}
    >
      Volver al inicio
    </Link>
  </div>
);
