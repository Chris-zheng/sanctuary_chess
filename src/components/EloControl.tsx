import React, { useEffect, useState } from 'react';
import { ELO_MAX, ELO_MIN, ELO_STEP, normalizeElo } from '../ai/trainingData';
import { type Locale, UI_TEXT, getEloTierLabel } from '../i18n/locale';

interface EloControlProps {
  value: number;
  locale: Locale;
  onChange: (nextElo: number) => void;
  idPrefix?: string;
}

export const EloControl: React.FC<EloControlProps> = ({
  value,
  locale,
  onChange,
  idPrefix = 'elo',
}) => {
  const normalized = normalizeElo(value);
  const [draft, setDraft] = useState<string>(String(normalized));
  const t = UI_TEXT[locale];
  const tierLabel = getEloTierLabel(normalized, locale);

  useEffect(() => {
    setDraft(String(normalized));
  }, [normalized]);

  const commitDraft = (rawText: string) => {
    const cleaned = rawText.replace(/[^\d]/g, '');
    if (!cleaned) {
      setDraft(String(normalized));
      return;
    }
    const parsed = parseInt(cleaned, 10);
    const snapped = normalizeElo(parsed);
    setDraft(String(snapped));
    if (snapped !== normalized) {
      onChange(snapped);
    }
  };

  const stepBy = (delta: number) => {
    const next = normalizeElo(normalized + delta);
    setDraft(String(next));
    if (next !== normalized) {
      onChange(next);
    }
  };

  return (
    <div className="elo-ctrl-wrap">
      <div className="elo-ctrl-top">
        <div className="elo-stepper" role="group" aria-label={t.eloLabel}>
          <button
            type="button"
            className="elo-step-btn"
            disabled={normalized <= ELO_MIN}
            onClick={() => stepBy(-ELO_STEP)}
            aria-label="-100 ELO"
          >
            −
          </button>
          <div className="elo-input-box">
            <input
              id={`${idPrefix}-input`}
              type="text"
              inputMode="numeric"
              className="elo-num-input"
              value={draft}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                setDraft(raw);
                const parsed = parseInt(raw, 10);
                if (
                  Number.isFinite(parsed) &&
                  parsed >= ELO_MIN &&
                  parsed <= ELO_MAX &&
                  parsed % ELO_STEP === 0
                ) {
                  onChange(parsed);
                }
              }}
              onBlur={() => commitDraft(draft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft(draft);
                  (e.currentTarget as HTMLInputElement).blur();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  stepBy(ELO_STEP);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  stepBy(-ELO_STEP);
                }
              }}
              aria-label={t.eloLabel}
            />
            {normalized >= ELO_MAX && (
              <span className="elo-plus-suffix" aria-hidden="true">
                +
              </span>
            )}
          </div>
          <button
            type="button"
            className="elo-step-btn"
            disabled={normalized >= ELO_MAX}
            onClick={() => stepBy(ELO_STEP)}
            aria-label="+100 ELO"
          >
            +
          </button>
        </div>

        <span className="elo-tier-readout">{tierLabel}</span>
      </div>

      <input
        type="range"
        className="sanctum-slider"
        min={ELO_MIN}
        max={ELO_MAX}
        step={ELO_STEP}
        value={normalized}
        onChange={(e) => {
          const next = normalizeElo(parseInt(e.target.value, 10));
          setDraft(String(next));
          onChange(next);
        }}
        aria-label={t.eloLabel}
      />
    </div>
  );
};
