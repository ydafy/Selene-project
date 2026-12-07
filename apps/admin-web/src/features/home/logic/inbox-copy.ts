// Every string of the "Necesita atención" home (#867). admin-web has no i18n
// library; the copy lives here, in plain Spanish for the partners (S11), and
// follows design/admin-home-inbox/01-lista-priorizada.html.

export const QUEUE_KEYS = [
  'refunds',
  'failed',
  'overdue',
  'disputes',
  'cancel',
  'labels',
  'late',
  'verify',
  'ready',
] as const;

export type QueueKey = (typeof QUEUE_KEYS)[number];

export type QueueDefinition = {
  key: QueueKey;
  label: string;
  hint: string;
  /** Where the row leads, as the admin reads it. */
  destination: string;
  href: string;
  unit: readonly [singular: string, plural: string];
  /** Only the stuck-money queues can be "Urgente" (S12). */
  urgent: boolean;
};

/** The fixed severity order of S12: stuck money, then disputes and shipments, then routine. */
export const QUEUES: readonly QueueDefinition[] = [
  {
    key: 'refunds',
    label: 'Reembolsos con problema',
    hint: 'El reembolso a un comprador no se completó. Ábrelo para que el comprador reciba su dinero.',
    destination: 'Pagos › Necesita atención › Reembolsos',
    href: '/payments?tab=action-required&view=refunds',
    unit: ['reembolso', 'reembolsos'],
    urgent: true,
  },
  {
    key: 'failed',
    label: 'Pagos con error o detenidos',
    hint: 'El dinero de un vendedor no se pudo enviar o quedó en pausa. Revisa el motivo y vuelve a intentarlo.',
    destination: 'Pagos › Necesita atención',
    href: '/payments?tab=action-required&view=payouts',
    unit: ['pago', 'pagos'],
    urgent: true,
  },
  {
    key: 'overdue',
    label: 'Pagos vencidos',
    hint: 'Pagos a vendedores que ya pasaron su fecha límite. Revísalos hoy para decidir qué hacer.',
    destination: 'Pagos › Pagos vencidos',
    href: '/payments?tab=overdue',
    unit: ['pago', 'pagos'],
    urgent: true,
  },
  {
    key: 'disputes',
    label: 'Disputas abiertas',
    hint: 'Un comprador reportó un problema con su pedido. Revisa el caso y decide cómo resolverlo.',
    destination: 'Disputas',
    href: '/disputes',
    unit: ['disputa', 'disputas'],
    urgent: false,
  },
  {
    key: 'cancel',
    label: 'Cancelaciones por revisar',
    hint: 'Intentamos cancelar la guía, pero la paquetería no lo confirmó. Revisa el caso y decide.',
    destination: 'Envíos',
    href: '/shipments',
    unit: ['envío', 'envíos'],
    urgent: false,
  },
  {
    key: 'labels',
    label: 'Guías sin confirmar',
    hint: 'No sabemos si la guía de estos envíos se creó. Revisa con la paquetería y marca si existe o no.',
    destination: 'Envíos',
    href: '/shipments',
    unit: ['guía', 'guías'],
    urgent: false,
  },
  {
    key: 'late',
    label: 'Paquetes que se movieron después de cancelar',
    hint: 'Un paquete se movió después de cancelar el envío. Revisa que no vaya en camino.',
    destination: 'Envíos',
    href: '/shipments',
    unit: ['envío', 'envíos'],
    urgent: false,
  },
  {
    key: 'verify',
    label: 'Productos en revisión',
    hint: 'Revisa las fotos y los datos, y aprueba o rechaza la publicación.',
    destination: 'Verificación',
    href: '/verify',
    unit: ['producto', 'productos'],
    urgent: false,
  },
  {
    key: 'ready',
    label: 'Pagos listos para liberar',
    hint: 'Solo aparecen los que ya se pueden liberar. Libera el dinero al vendedor.',
    destination: 'Pagos › Por liberar',
    href: '/payments?tab=ready',
    unit: ['pago', 'pagos'],
    urgent: false,
  },
];

export const COPY = {
  title: 'Necesita atención',
  refresh: 'Actualizar',
  listsHeading: 'Listas de pendientes',
  loading: 'Buscando pendientes…',
  loadingSpoken: 'cargando',
  urgent: 'Urgente',
  urgentSpoken: 'urgente',
  noData: 'Sin dato',
  noDataSpoken: 'no se pudo cargar',
  noPending: 'Sin pendientes',
  noPendingSpoken: 'sin pendientes',
  oldest: 'El más antiguo:',
  stale: 'lleva más de 2 días esperando',
  openIn: 'Abrir en',
  show: 'Mostrar',
  hide: 'Ocultar',
  errorTitle: 'No pudimos cargar los pendientes.',
  errorBody:
    'Esto no quiere decir que no haya nada que hacer. Intenta de nuevo, o abre cada lista desde aquí abajo.',
  retry: 'Intentar de nuevo',
  clearTitle: 'Todo al día.',
  clearBody: 'No hay nada pendiente.',
  sourceFailed: 'No pudimos leer esta lista. Ábrela para revisarla.',
  sourceTimeout:
    'Esta lista tardó demasiado en responder. Ábrela para revisarla.',
  unknownOnly:
    'No encontramos pendientes en las listas que pudimos leer. Revisa las que dicen «Sin dato».',
  feedTitle: 'Actividad reciente',
  feedSubtitle: 'Lo último que hizo cada administrador.',
  feedError: 'No pudimos cargar la actividad.',
  feedRetry: 'Intentar de nuevo',
  feedEmpty: 'Todavía no hay actividad registrada.',
  feedFallbackAdmin: 'Sistema',
  today: 'Hoy',
  yesterday: 'Ayer',
} as const;
