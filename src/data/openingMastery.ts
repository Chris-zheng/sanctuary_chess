// Client-side persistence for Opening & Trap Course SM-2 Mastery (Phase 4A)
import {
  type OpeningCourseMastery,
  recordOpeningCourseCompletion,
} from '../../shared/openingCourses';

const STORAGE_KEY = 'wizard_chess_opening_course_mastery_v1';

export type OpeningMasteryMap = Record<string, OpeningCourseMastery>;

export function loadOpeningMasteryMap(): OpeningMasteryMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as OpeningMasteryMap;
  } catch {
    return {};
  }
}

export function saveOpeningMasteryMap(map: OpeningMasteryMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function recordOpeningCourseRun(
  courseId: string,
  playerMoveCount: number,
  mistakeCount: number,
): OpeningCourseMastery {
  const map = loadOpeningMasteryMap();
  const next = recordOpeningCourseCompletion(map[courseId], courseId, playerMoveCount, mistakeCount);
  map[courseId] = next;
  saveOpeningMasteryMap(map);
  return next;
}
