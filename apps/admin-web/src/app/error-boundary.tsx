import { Component, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { captureError } from '@/shared/lib/sentry';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  /** Sentry event id of the reported error; null when reporting is off. */
  eventId: string | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, eventId: null };
  }

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  // The message can carry row values (a Postgres detail, an email), so the
  // operator sees only the report id and Sentry gets the error.
  componentDidCatch(error: Error) {
    this.setState({ eventId: captureError(error) });
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex items-center justify-center h-full min-h-100 p-8">
          <div className="text-center space-y-4 max-w-md">
            <div className="p-4 bg-fire/10 rounded-full inline-flex mx-auto">
              <AlertCircle className="text-fire" size={36} />
            </div>
            <p className="text-fire font-bold text-lg">Algo salió mal</p>
            <p className="text-blue-light text-sm leading-relaxed">
              Error inesperado en la pantalla. Reintentá; si vuelve a pasar,
              avisá al equipo.
            </p>
            {this.state.eventId && (
              <p className="text-blue-light text-xs">
                ID de reporte:{' '}
                <span className="font-mono select-all">
                  {this.state.eventId}
                </span>
              </p>
            )}
            <button
              onClick={() => this.setState({ hasError: false, eventId: null })}
              className="px-6 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-platinum font-semibold text-sm transition-all active:scale-95"
            >
              Reintentar
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
