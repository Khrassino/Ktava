import React from 'react';
import { AlertTriangle, Check, Copy, Home, RotateCcw } from 'lucide-react';
import {
  formatDiagnosticReport,
  recordDiagnostic,
} from '../core/diagnostics';
import type { WorkspaceSessionState } from '../types/ktava';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  session?: WorkspaceSessionState | null;
  onRecoverSession?: () => void;
  onBackToLibrary?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      copied: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado durante a renderização.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    recordDiagnostic(
      'react-error-boundary',
      error?.message || 'Erro capturado pelo ErrorBoundary',
      {
        stack: [error?.stack, info?.componentStack].filter(Boolean).join('\n'),
        context: {
          scope: this.props.scope ?? 'app',
        },
      },
    );
  }

  private handleCopyReport = async () => {
    const report = formatDiagnosticReport({
      session: this.props.session,
      extraNote: `Erro capturado em ${this.props.scope ?? 'app'}: ${this.state.errorMessage}`,
    });
    try {
      await navigator.clipboard.writeText(report);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Fallback silencioso
    }
  };

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onRecoverSession?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="flex min-h-screen items-center justify-center p-6"
        style={{
          backgroundColor: 'var(--kt-bg, #18181b)',
          color: 'var(--kt-text, #f4f4f5)',
        }}
        role="alert"
      >
        <div
          className="w-full max-w-lg rounded-xl border p-6 shadow-xl"
          style={{
            backgroundColor: 'var(--kt-surface, #27272a)',
            borderColor: 'var(--kt-border, #3f3f46)',
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border"
              style={{
                borderColor: 'var(--kt-border, #3f3f46)',
                backgroundColor: 'var(--kt-surface-elevated, #18181b)',
                color: '#f59e0b',
              }}
            >
              <AlertTriangle size={20} strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-base font-semibold">
                Ocorreu um erro inesperado no leitor
              </h2>
              <p
                className="mt-1 text-xs leading-relaxed"
                style={{ color: 'var(--kt-text-muted, #a1a1aa)' }}
              >
                Seus livros, anotações e posição da sessão estão preservados localmente. Você pode tentar recuperar a sessão imediatamente sem apagar nada.
              </p>
              {this.state.errorMessage && (
                <div
                  className="mt-3 rounded-lg border px-3 py-2 font-mono text-[11px] break-words"
                  style={{
                    borderColor: 'var(--kt-border, #3f3f46)',
                    backgroundColor: 'var(--kt-bg, #18181b)',
                    color: 'var(--kt-text-muted, #d4d4d8)',
                  }}
                >
                  {this.state.errorMessage}
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRecover}
              className="flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium kt-transition"
              style={{
                backgroundColor: 'var(--kt-accent, #c59b5f)',
                color: 'var(--kt-accent-contrast, #18181b)',
              }}
            >
              <RotateCcw size={14} strokeWidth={1.75} />
              <span>Recuperar sessão</span>
            </button>

            <button
              type="button"
              onClick={() => void this.handleCopyReport()}
              className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium kt-transition hover:opacity-85"
              style={{
                borderColor: 'var(--kt-border, #3f3f46)',
                backgroundColor: 'var(--kt-surface-elevated, #18181b)',
                color: 'var(--kt-text, #f4f4f5)',
              }}
            >
              {this.state.copied ? (
                <>
                  <Check size={14} strokeWidth={2} />
                  <span>Relatório copiado</span>
                </>
              ) : (
                <>
                  <Copy size={14} strokeWidth={1.75} />
                  <span>Copiar relatório</span>
                </>
              )}
            </button>

            {this.props.onBackToLibrary && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: '' });
                  this.props.onBackToLibrary?.();
                }}
                className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium kt-transition hover:opacity-85"
                style={{
                  borderColor: 'var(--kt-border, #3f3f46)',
                  backgroundColor: 'transparent',
                  color: 'var(--kt-text-muted, #a1a1aa)',
                }}
              >
                <Home size={14} strokeWidth={1.75} />
                <span>Voltar à biblioteca</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
