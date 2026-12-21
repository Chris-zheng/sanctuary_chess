// Client service for Phase 4B Top-GM Broadcast Theater & AI Move Commentary
import {
  getCuratedMasterGameSummaries,
  type MasterBroadcastEvent,
  type MasterGameSummary,
} from '../../shared/masterBroadcast';
import {
  buildMasterCommentaryCacheKey,
  generateLocalMasterCommentary,
  type MasterCommentaryRequest,
  type MasterMoveCommentary,
} from '../../shared/masterCommentary';

export interface MasterEventsResponse {
  liveEvents: MasterBroadcastEvent[];
  curatedGames: MasterGameSummary[];
  liveAvailable: boolean;
  fetchedAt: number;
  llmConfigured: boolean;
}

export interface MasterRoundResponse {
  roundId: string;
  games: MasterGameSummary[];
  fetchedAt: number;
}

export interface MasterCommentResponse {
  commentary: MasterMoveCommentary;
  cached: boolean;
  llmConfigured: boolean;
  fallback?: boolean;
}

const commentaryMemoryCache = new Map<string, MasterCommentResponse>();

export async function fetchMasterEvents(): Promise<MasterEventsResponse> {
  try {
    const res = await fetch('/api/masters/events', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as MasterEventsResponse;
    return {
      liveEvents: Array.isArray(data.liveEvents) ? data.liveEvents : [],
      curatedGames:
        Array.isArray(data.curatedGames) && data.curatedGames.length > 0
          ? data.curatedGames
          : getCuratedMasterGameSummaries(),
      liveAvailable: Boolean(data.liveAvailable),
      fetchedAt: Number(data.fetchedAt || Date.now()),
      llmConfigured: Boolean(data.llmConfigured),
    };
  } catch {
    return {
      liveEvents: [],
      curatedGames: getCuratedMasterGameSummaries(),
      liveAvailable: false,
      fetchedAt: Date.now(),
      llmConfigured: false,
    };
  }
}

export async function fetchMasterRound(
  roundId: string,
  meta?: { event?: string; round?: string },
): Promise<MasterRoundResponse> {
  const qs = new URLSearchParams();
  if (meta?.event) qs.set('event', meta.event);
  if (meta?.round) qs.set('round', meta.round);
  const query = qs.toString();
  const url = `/api/masters/round/${encodeURIComponent(roundId)}${query ? `?${query}` : ''}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as MasterRoundResponse;
  return {
    roundId: data.roundId || roundId,
    games: Array.isArray(data.games) ? data.games : [],
    fetchedAt: Number(data.fetchedAt || Date.now()),
  };
}

export async function requestMasterMoveCommentary(
  req: MasterCommentaryRequest,
  signal?: AbortSignal,
): Promise<MasterCommentResponse> {
  const key = buildMasterCommentaryCacheKey(req);
  const hit = commentaryMemoryCache.get(key);
  if (hit && hit.commentary.source !== 'local') {
    return hit;
  }

  try {
    const res = await fetch('/api/masters/comment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'WizardChess',
      },
      body: JSON.stringify(req),
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as MasterCommentResponse;
    if (data?.commentary) {
      if (commentaryMemoryCache.size > 300) commentaryMemoryCache.clear();
      commentaryMemoryCache.set(key, data);
      return data;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
  }

  return {
    commentary: generateLocalMasterCommentary(req),
    cached: false,
    llmConfigured: false,
    fallback: true,
  };
}
