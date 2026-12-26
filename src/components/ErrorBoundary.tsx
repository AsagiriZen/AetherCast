import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { isChunkLoadError, triggerOneShotReload } from '../utils/lazyRetry';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('AetherCast ErrorBoundary caught:', error, info);
    if (isChunkLoadError(error)) {
      triggerOneShotReload();
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-6 bg-[var(--bg,#111113)] text-[var(--text,#f4f4f5)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border,rgba(255,255,255,0.1))] bg-[var(--surface,#17171a)] p-6 space-y-4 text-center shadow-2xl">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold">
              {isChunkLoadError(this.state.message) ? 'Update Available' : 'Something went wrong'}
            </h1>
            <p className="text-xs text-[var(--text-muted,#a1a1aa)] leading-relaxed break-words">
              {isChunkLoadError(this.state.message)
                ? 'A newer version of AetherCast was deployed. Reload once to load the latest files.'
                : this.state.message}
            </p>
            <p className="text-[11px] text-[var(--text-dim,#71717a)]">
              Your books, casts, and cached audio remain safely stored in your browser.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-3.5 py-2 rounded-xl border border-[var(--border,rgba(255,255,255,0.1))] bg-[var(--surface-2,#202024)] text-xs font-medium hover:opacity-90"
            >
              Try Again
            </button>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-[var(--accent,#e4e4e7)] text-[var(--accent-ink,#111113)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reload App
            </button>
          </div>
        </div>
      </div>
    );
  }
}
