import { AlertCircle } from 'lucide-react';

/** Shown in place of a section whose read failed; the rest of the page keeps working. */
export const SectionError = () => (
  <p
    role="alert"
    className="flex items-center justify-center gap-2 py-8 text-sm text-fire"
  >
    <AlertCircle size={16} /> No se pudo cargar esta sección.
  </p>
);
