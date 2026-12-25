import { Check } from 'lucide-react';
import { APP_THEMES, type AppThemeMeta } from '../themes';
import type { AppThemeId } from '../types';

interface ThemePickerProps {
  value: AppThemeId;
  onChange: (theme: AppThemeMeta) => void;
  compact?: boolean;
}

export default function ThemePicker({ value, onChange, compact = false }: ThemePickerProps) {
  return (
    <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-2 sm:grid-cols-4 gap-2.5'}>
      {APP_THEMES.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t)}
            aria-pressed={active}
            className={`group relative rounded-xl border text-left transition overflow-hidden ${
              compact ? 'p-2' : 'p-2.5'
            } ${
              active
                ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/30 shadow-md'
                : 'border-[var(--border)] hover:border-[var(--border-strong)] hover:-translate-y-0.5'
            }`}
            style={{ backgroundColor: t.bg }}
          >
            {/* Mini preview bar */}
            <div
              className={`w-full rounded-md border flex items-center justify-between px-1.5 ${
                compact ? 'h-5 mb-1.5' : 'h-7 mb-2'
              }`}
              style={{
                backgroundColor: t.surface,
                borderColor: t.mode === 'light' ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.1)'
              }}
            >
              <div className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: t.accent }} />
                <span className="w-2 h-2 rounded-full opacity-80" style={{ backgroundColor: t.accent2 }} />
              </div>
              <span
                className="w-5 h-1 rounded-full opacity-50"
                style={{ backgroundColor: t.text }}
              />
            </div>

            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <p
                  className="text-xs font-semibold truncate leading-tight"
                  style={{ color: t.text }}
                >
                  {t.name}
                </p>
                {!compact && (
                  <p
                    className="text-[10px] truncate mt-0.5 opacity-60"
                    style={{ color: t.text }}
                  >
                    {t.tagline}
                  </p>
                )}
              </div>
              {active && (
                <span
                  className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: t.accent,
                    color: t.id === 'catppuccin' || t.id === 'nord' || t.id === 'forest' || t.id === 'midnight' || t.id === 'oled' ? '#11111b' : '#ffffff'
                  }}
                >
                  <Check className="w-2.5 h-2.5" strokeWidth={3} />
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
