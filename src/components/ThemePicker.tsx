import { Check, Moon, Palette, Sparkles, Sun, Sunset } from 'lucide-react';
import {
  APP_ACCENTS,
  APP_SURFACES,
  APP_THEMES,
  computeAccentInk,
  getAppThemeMeta,
  type AppSurfaceMeta,
  type AppThemeMeta
} from '../themes';
import type { AppSurfaceMode, AppThemeId } from '../types';

interface ThemePickerProps {
  value: AppThemeId;
  surfaceMode?: AppSurfaceMode;
  accentColor?: string;
  onChange: (theme: AppThemeMeta) => void;
  onSelectSurface?: (surface: AppSurfaceMeta) => void;
  onSelectAccent?: (hex: string) => void;
  compact?: boolean;
}

const SURFACE_ICON: Record<AppSurfaceMode, typeof Sun> = {
  light: Sun,
  warm: Sunset,
  soft: Sparkles,
  dark: Moon,
  oled: Moon
};

export default function ThemePicker({
  value,
  surfaceMode,
  accentColor,
  onChange,
  onSelectSurface,
  onSelectAccent,
  compact = false
}: ThemePickerProps) {
  const preset = getAppThemeMeta(value);
  const activeSurface: AppSurfaceMode = surfaceMode || preset.surfaceMode;
  const isLight = activeSurface === 'light' || activeSurface === 'warm';
  const activeAccent = (accentColor || preset.accent).toLowerCase();

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* 1. Surface Mode (Light / Warm / Soft / Dark / OLED) */}
      {onSelectSurface && (
        <div className="space-y-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] block">
            Surface Mode
          </span>
          <div className="grid grid-cols-5 gap-1.5">
            {APP_SURFACES.map((s) => {
              const Icon = SURFACE_ICON[s.id];
              const isActive = !!surfaceMode && surfaceMode === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSurface(s)}
                  aria-pressed={isActive}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl border transition ${
                    compact ? 'py-1.5 px-1' : 'py-2.5 px-1.5'
                  } ${
                    isActive
                      ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/25 shadow-sm'
                      : 'border-[var(--border)] hover:border-[var(--border-strong)]'
                  }`}
                  style={{ backgroundColor: s.bg, color: s.text }}
                >
                  <Icon className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
                  <span className={compact ? 'text-[9.5px] font-semibold' : 'text-[10.5px] font-semibold'}>
                    {s.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Accent Color Swatches + Custom Color Picker */}
      {onSelectAccent && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
              Accent Color
            </span>
            <span className="text-[10px] font-mono text-[var(--text-dim)] uppercase">
              {activeAccent}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {APP_ACCENTS.map((a) => {
              const hex = isLight && a.lightHex ? a.lightHex : a.hex;
              const selected = activeAccent === hex.toLowerCase();
              return (
                <button
                  key={a.id}
                  type="button"
                  title={a.name}
                  aria-label={`Accent ${a.name}`}
                  aria-pressed={selected}
                  onClick={() => onSelectAccent(hex)}
                  style={{ backgroundColor: hex, color: computeAccentInk(hex) }}
                  className={`${
                    compact ? 'w-6 h-6' : 'w-8 h-8'
                  } rounded-full flex items-center justify-center transition transform hover:scale-110 active:scale-95 ${
                    selected ? 'ring-2 ring-offset-2 ring-offset-[var(--surface)] ring-[var(--text)]' : 'border border-black/15'
                  }`}
                >
                  {selected && <Check className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} strokeWidth={3} />}
                </button>
              );
            })}

            {/* Custom Hex Color Picker */}
            <label
              title="Custom accent color"
              className={`${
                compact ? 'w-6 h-6' : 'w-8 h-8'
              } rounded-full border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)] hover:border-[var(--accent)] flex items-center justify-center cursor-pointer relative overflow-hidden transition hover:scale-110`}
            >
              <Palette className={compact ? 'w-3 h-3 text-[var(--text-muted)]' : 'w-3.5 h-3.5 text-[var(--text-muted)]'} />
              <input
                type="color"
                aria-label="Pick custom accent color"
                value={/^#[0-9a-fA-F]{6}$/.test(activeAccent) ? activeAccent : '#e4e4e7'}
                onChange={(e) => onSelectAccent(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </label>
          </div>
        </div>
      )}

      {/* 3. One-Click Curated Presets */}
      <div className="space-y-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] block">
          Quick Presets
        </span>
        <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-2 sm:grid-cols-4 gap-2'}>
          {APP_THEMES.map((t) => {
            const active = !surfaceMode && !accentColor && value === t.id;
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
                <div
                  className={`w-full rounded-md border flex items-center justify-between px-1.5 ${
                    compact ? 'h-4 mb-1.5' : 'h-6 mb-2'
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
                  <span className="w-4 h-1 rounded-full opacity-45" style={{ backgroundColor: t.text }} />
                </div>

                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold truncate leading-tight" style={{ color: t.text }}>
                      {t.name}
                    </p>
                    {!compact && (
                      <p className="text-[9.5px] truncate mt-0.5 opacity-60" style={{ color: t.text }}>
                        {t.tagline}
                      </p>
                    )}
                  </div>
                  {active && (
                    <span
                      className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                      style={{ backgroundColor: t.accent, color: computeAccentInk(t.accent) }}
                    >
                      <Check className="w-2.5 h-2.5" strokeWidth={3} />
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
