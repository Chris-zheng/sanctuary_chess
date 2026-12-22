// Client helper for Grounded Master Coach Explanation (P2)
// Calls POST /api/coach/explain with in-memory caching and automatically falls
// back to the local chess.js-verified Grandmaster explanation when offline or
// when running in local Vite preview without the Cloudflare Worker backend.
import {
  buildCoachExplainCacheKey,
  generateLocalCoachExplanation,
  type CoachDeepExplanation,
  type CoachExplainRequest,
} from '../../shared/coachExplain';

const memoryCache = new Map<string, CoachDeepExplanation>();
const MAX_CACHE_ENTRIES = 60;

function putCache(key: string, value: CoachDeepExplanation) {
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, value);
}

export async function fetchCoachDeepExplanation(
  req: CoachExplainRequest,
  signal?: AbortSignal,
): Promise<CoachDeepExplanation> {
  const key = buildCoachExplainCacheKey(req);
  const cached = memoryCache.get(key);
  if (cached) return cached;

  try {
    const res = await fetch('/api/coach/explain', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wizard-Client': 'web',
      },
      body: JSON.stringify(req),
      signal,
    });

    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        explanation?: CoachDeepExplanation;
      } | null;
      if (data?.explanation && data.explanation.whyMistake && data.explanation.opponentIntent) {
        putCache(key, data.explanation);
        return data.explanation;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // Network/dev-server error: fall through cleanly to verified local coach
  }

  const local = generateLocalCoachExplanation(req);
  putCache(key, local);
  return local;
}
