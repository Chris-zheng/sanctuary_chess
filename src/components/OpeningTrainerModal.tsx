import React, { useEffect, useMemo, useState } from 'react';
import {
  OPENING_COURSES,
  isOpeningCourseDue,
  type OpeningCourseCategory,
} from '../../shared/openingCourses';
import { loadOpeningMasteryMap, type OpeningMasteryMap } from '../data/openingMastery';
import { type Locale, UI_TEXT } from '../i18n/locale';

interface OpeningTrainerModalProps {
  open: boolean;
  locale: Locale;
  onClose: () => void;
  onStartCourse: (courseId: string, blindMode: boolean) => void;
}

type CategoryFilter = 'all' | OpeningCourseCategory;
type SideFilter = 'all' | 'w' | 'b';

export const OpeningTrainerModal: React.FC<OpeningTrainerModalProps> = ({
  open,
  locale,
  onClose,
  onStartCourse,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [side, setSide] = useState<SideFilter>('all');
  const [masteryMap, setMasteryMap] = useState<OpeningMasteryMap>({});

  useEffect(() => {
    if (!open) return;
    setMasteryMap(loadOpeningMasteryMap());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const summary = useMemo(() => {
    const now = Date.now();
    let completedCount = 0;
    let dueCount = 0;
    for (const c of OPENING_COURSES) {
      const m = masteryMap[c.id];
      if (m && m.completions > 0) completedCount += 1;
      if (isOpeningCourseDue(m, now)) dueCount += 1;
    }
    return { total: OPENING_COURSES.length, completedCount, dueCount };
  }, [masteryMap]);

  const filtered = useMemo(() => {
    return OPENING_COURSES.filter((c) => {
      if (category !== 'all' && c.category !== category) return false;
      if (side !== 'all' && c.playerSide !== side) return false;
      return true;
    });
  }, [category, side]);

  if (!open) return null;

  const categoryLabel = (cat: OpeningCourseCategory): string => {
    if (cat === 'mainline') return t.openingCatMainline;
    if (cat === 'tactical') return t.openingCatTactical;
    if (cat === 'positional') return t.openingCatPositional;
    return t.openingCatTrap;
  };

  return (
    <div
      className="history-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t.openingModalTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="history-modal-shell opening-trainer-modal">
        <header className="history-modal-head">
          <div>
            <h2 className="history-modal-title">{t.openingModalTitle}</h2>
            <p className="history-modal-sub">
              {t.openingModalSub(summary.completedCount, summary.total, summary.dueCount)}
            </p>
          </div>
          <button
            type="button"
            className="sanctum-close-btn"
            onClick={onClose}
            aria-label={t.close}
          >
            ✕
          </button>
        </header>

        <div className="opening-filter-bar">
          <div className="opening-seg-row" role="group" aria-label={t.openingCatFilterAria}>
            {(['all', 'mainline', 'tactical', 'positional', 'trap'] as CategoryFilter[]).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`opening-filter-tab ${category === cat ? 'active' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {cat === 'all' ? t.openingCatAll : categoryLabel(cat)}
                </button>
              ),
            )}
          </div>

          <div className="opening-seg-row" role="group" aria-label={t.openingSideFilterAria}>
            {(['all', 'w', 'b'] as SideFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                className={`opening-filter-tab ${side === s ? 'active' : ''}`}
                onClick={() => setSide(s)}
              >
                {s === 'all' ? t.openingSideAll : s === 'w' ? t.playWhite : t.playBlack}
              </button>
            ))}
          </div>
        </div>

        <div className="opening-course-grid">
          {filtered.map((course) => {
            const mastery = masteryMap[course.id];
            const due = isOpeningCourseDue(mastery);
            const completions = mastery?.completions ?? 0;
            const bestAcc = mastery?.bestAccuracyPct ?? 0;
            const movePreview = course.steps
              .slice(0, 6)
              .map((st, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}.${st.san}` : st.san))
              .join(' ');

            return (
              <article key={course.id} className="opening-course-card">
                <div className="opening-card-head">
                  <h3 className="opening-card-title">
                    {isEn ? course.nameEn : course.nameZh}
                  </h3>
                  <div className="opening-card-meta">
                    <span>{course.eco}</span>
                    <span aria-hidden="true">·</span>
                    <span>{course.playerSide === 'w' ? t.playWhite : t.playBlack}</span>
                    <span aria-hidden="true">·</span>
                    <span>{categoryLabel(course.category)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.openingRecommendedElo(course.recommendedElo)}</span>
                  </div>
                </div>

                <p className="opening-card-tagline">
                  {isEn ? course.taglineEn : course.taglineZh}
                </p>

                <div className="opening-card-line">{movePreview} …</div>

                <div className="opening-card-foot">
                  <span className={`opening-card-status ${due ? 'is-due' : completions > 0 ? 'is-done' : ''}`}>
                    {due
                      ? t.openingStatusDue
                      : completions > 0
                      ? t.openingStatusMastery(completions, bestAcc)
                      : t.openingStatusNew}
                  </span>
                  <div className="opening-card-actions">
                    <button
                      type="button"
                      className="otb-btn primary"
                      onClick={() => {
                        onStartCourse(course.id, false);
                        onClose();
                      }}
                    >
                      {t.openingStartGuidedBtn}
                    </button>
                    <button
                      type="button"
                      className="otb-btn"
                      onClick={() => {
                        onStartCourse(course.id, true);
                        onClose();
                      }}
                    >
                      {t.openingStartBlindBtn}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
