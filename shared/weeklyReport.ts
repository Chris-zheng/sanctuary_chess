// Weekly report generation: prompt construction, strict output validation, and the
// orchestration shared by both runtimes.
//
// The model is a *narrator* over deterministic statistics. There is no engine
// evaluation in the server path, so the prompt forbids tactical/accuracy claims and
// the validator enforces the structure the UI and the plan tracker rely on.
import { completeJsonAuto, LlmError } from './llm.ts';
import type { FetchLike, LlmConfig } from './llm.ts';
import { computeFacts } from './week.ts';
import type { MistakeWeekSummary, SiteMatch, StoredGame, WeeklyFacts } from './week.ts';
import { analyzeWeekWithEngine, type EngineOptions } from './engineEval.ts';

export const PROMPT_VERSION = 'weekly-v3';
export const REPORT_VERSION = 1;
export const WEEK_MS = 7 * 86_400_000;

export type Locale = 'zh' | 'en';
export type RunStatus = 'queued' | 'fetching' | 'analyzing' | 'delivered' | 'failed';
export type PlanKind = 'drill' | 'opening' | 'puzzle' | 'game' | 'study';

const PLAN_KINDS: PlanKind[] = ['drill', 'opening', 'puzzle', 'game', 'study'];

export interface PlanItem {
  kind: PlanKind;
  title: string;
  detail: string;
  targetRef: string | null;
  targetValue: number | null;
}

export interface WeeklyReport {
  version: number;
  headline: string;
  summary: string;
  strengths: Array<{ title: string; evidence: string }>;
  weaknesses: Array<{ title: string; evidence: string }>;
  trainingPlan: PlanItem[];
  encouragement: string;
}

export class ReportValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`invalid weekly report: ${issues.join('; ')}`);
    this.name = 'ReportValidationError';
    this.issues = issues;
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function requiredString(value: unknown, field: string, maxLength: number, issues: string[]): string {
  if (typeof value !== 'string' || !value.trim()) {
    issues.push(`${field} must be a non-empty string`);
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return trimmed.slice(0, maxLength);
  return trimmed;
}

function optionalString(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function itemList(
  value: unknown,
  field: string,
  maxItems: number,
  issues: string[],
): Array<{ title: string; evidence: string }> {
  if (!Array.isArray(value)) {
    issues.push(`${field} must be an array`);
    return [];
  }
  return value.slice(0, maxItems).map((entry, index) => {
    const record = (entry ?? {}) as Record<string, unknown>;
    return {
      title: requiredString(record.title, `${field}[${index}].title`, 80, issues),
      evidence: requiredString(record.evidence, `${field}[${index}].evidence`, 240, issues),
    };
  });
}

function planItems(
  value: unknown,
  issues: string[],
  trainingDaysPerWeek?: number,
): PlanItem[] {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push('trainingPlan must be a non-empty array');
    return [];
  }

  let limit = 4;
  if (
    typeof trainingDaysPerWeek === 'number' &&
    Number.isFinite(trainingDaysPerWeek) &&
    trainingDaysPerWeek >= 1
  ) {
    const requested = Math.trunc(trainingDaysPerWeek);
    const min = Math.max(1, requested - 2);
    const max = Math.min(10, requested + 2);
    if (value.length < min || value.length > max) {
      issues.push(`trainingPlan has ${value.length} items, expected about ${requested}`);
      return [];
    }
    limit = max;
  }

  return value.slice(0, limit).map((entry, index) => {
    const record = (entry ?? {}) as Record<string, unknown>;
    const rawKind = String(record.kind ?? '').trim().toLowerCase();
    const kind = (PLAN_KINDS as string[]).includes(rawKind) ? (rawKind as PlanKind) : 'study';
    const targetValue = Number(record.targetValue);

    return {
      kind,
      title: requiredString(record.title, `trainingPlan[${index}].title`, 80, issues),
      detail: requiredString(record.detail, `trainingPlan[${index}].detail`, 240, issues),
      targetRef: optionalString(record.targetRef, 80) || null,
      targetValue: Number.isFinite(targetValue) ? Math.trunc(targetValue) : null,
    };
  });
}

/** Validates and normalises model output into the stored report shape. */
export function parseWeeklyReport(raw: unknown, trainingDaysPerWeek?: number): WeeklyReport {
  const issues: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ReportValidationError(['output must be a JSON object']);
  }
  const value = raw as Record<string, unknown>;

  const report: WeeklyReport = {
    version: REPORT_VERSION,
    headline: requiredString(value.headline, 'headline', 60, issues),
    summary: requiredString(value.summary, 'summary', 400, issues),
    strengths: itemList(value.strengths, 'strengths', 3, issues),
    weaknesses: itemList(value.weaknesses, 'weaknesses', 3, issues),
    trainingPlan: planItems(value.trainingPlan, issues, trainingDaysPerWeek),
    encouragement: optionalString(value.encouragement, 80),
  };

  if (issues.length > 0) throw new ReportValidationError(issues);
  return report;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT: Record<Locale, string> = {
  zh: [
    '你是一位严谨、务实的国际象棋教练。你会收到一位业余棋手过去一周的跨平台对局统计与习惯指标（JSON）。',
    '硬性约束：',
    '1. 只能引用 JSON 中存在的数字、开局名、用时指标（clockStats）、错题本统计（mistakes）和着法序列。不得编造未出现在 JSON 中的准确率、引擎评估或具体战术。',
    '2. 结论要能追溯到给定数据；证据里尽量带上数字（例如“黑方 2 胜 5 负”“读秒局败率 80%”“本周错题本新增 5 题，其中中局 3 题”）。',
    '3. 训练计划必须具体、可在下周执行：写清做什么、做多少（盘数/题数/分钟）。优先针对本周暴露的薄弱点（开局、用时纪律、错题高发阶段）。',
    '4. 语气直接但不打击人，像真实教练。',
    '5. 只输出一个 JSON 对象，不要任何解释性文字或 Markdown。',
  ].join('\n'),
  en: [
    'You are a rigorous, pragmatic chess coach. You receive a JSON summary of an amateur player’s cross-platform games and behavioral metrics over one week.',
    'Hard constraints:',
    '1. Use only the numbers, opening names, clock discipline stats (`clockStats`), blunder vault metrics (`mistakes`), and move sequences present in the JSON. Never invent unmeasured accuracy, engine evaluations, or tactics.',
    '2. Every claim must trace back to the data; include numbers in the evidence (e.g. "2W-5L as Black", "80% loss rate in time trouble", "5 harvested mistakes, 3 in middlegame").',
    '3. The training plan must be concrete and doable next week: what to do and how much (games/puzzles/minutes). Target this week’s weakest areas (openings, clock habits, high-error phase).',
    '4. Be direct but not discouraging, like a real coach.',
    '5. Output a single JSON object with no prose and no Markdown.',
  ].join('\n'),
};

const OUTPUT_SHAPE = `{
  "headline": "one short sentence, max 60 chars",
  "summary": "2-4 sentences, max 400 chars",
  "strengths": [{ "title": "max 80 chars", "evidence": "max 240 chars, cite numbers" }],
  "weaknesses": [{ "title": "max 80 chars", "evidence": "max 240 chars, cite numbers" }],
  "trainingPlan": [{
    "kind": "drill | opening | puzzle | game | study",
    "title": "max 80 chars",
    "detail": "max 240 chars, include a quantity and a deadline",
    "targetRef": "optional short reference, e.g. an opening name or drill id, or null",
    "targetValue": 0
  }],
  "encouragement": "one short sentence, max 80 chars"
}`;

export function buildReportMessages(
  facts: WeeklyFacts,
  locale: Locale,
  trainingDaysPerWeek?: number,
): { system: string; user: string } {
  const noGames = facts.totals.games === 0 && facts.site.games === 0;
  const hasSite = facts.site.games > 0;
  const hasClock = facts.clockStats.gamesWithClock > 0;
  const hasMistakes = facts.mistakes.harvestedCount > 0 || facts.mistakes.dueCount > 0;
  const languageRule =
    locale === 'en' ? 'Write the JSON string values in English.' : 'JSON 的字符串内容用简体中文书写。';

  const trainingDaysRule =
    typeof trainingDaysPerWeek === 'number' &&
    Number.isFinite(trainingDaysPerWeek) &&
    trainingDaysPerWeek >= 1
      ? (() => {
          const days = Math.trunc(trainingDaysPerWeek);
          return locale === 'en'
            ? `The player trains ${days} day(s) per week; include about ${days} concrete items in trainingPlan (roughly one per training day).`
            : `该玩家计划每周训练 ${days} 天，请在 trainingPlan 中安排约 ${days} 项具体训练任务（大致对应每天 1 项）。`;
        })()
      : '';

  const noGamesRule = noGames
    ? locale === 'en'
      ? 'The player played no games this week. Say so plainly, do not invent results or weaknesses, and make the training plan a maintenance plan (e.g. review one opening, solve a set number of puzzles, play N games).'
      : '该玩家本周没有对局。如实说明，不要编造战绩或弱点；训练计划给一份“保持手感”的方案（例如复习一个开局、做固定数量的战术题、下 N 盘棋）。'
    : '';

  // The two populations must never be summed: facts.totals is external human rated
  // games (Chess.com / Lichess) and facts.site is games against the built-in engine.
  const siteRule = hasSite
    ? locale === 'en'
      ? `\`facts.totals\`, \`bySource\`, \`byTimeClass\`, \`byColor\`, \`rating\`, \`openings\`, \`clockStats\` and \`sampleLines\` describe external human games (chess.com / lichess). \`facts.site\` describes games the player played inside this app against the engine: different population, no rating, no real opponent. Treat them as separate evidence, never add them together, and say explicitly which group a claim comes from.`
      : `\`facts.totals\`、\`bySource\`、\`byTimeClass\`、\`byColor\`、\`rating\`、\`openings\`、\`clockStats\`、\`sampleLines\` 描述的是外部实战平台（chess.com / lichess）的对局；\`facts.site\` 描述的是在本站与引擎下的对局——人群不同、没有等级分、对手是引擎。两组数据要分开引用，**绝不能相加**，并且说明某个结论来自哪一组。`
    : '';

  const behavioralRule =
    hasClock || hasMistakes
      ? locale === 'en'
        ? `When non-empty, incorporate \`facts.clockStats\` (impulsive moves <3s, time-trouble loss rate) and \`facts.mistakes\` (client Stockfish blunder vault counts by phase and SRS review activity) into strengths/weaknesses and prescribe mistake-vault reviews when \`dueCount > 0\`.`
        : `若 \`facts.clockStats\`（秒走冲动率、读秒局败率）或 \`facts.mistakes\`（本地 Stockfish 抓出的个人错题阶段分布与复习进度）有数据，请结合它们分析行为短板，并在 \`dueCount > 0\` 时安排错题本间隔复习任务。`
      : '';

  const engine = facts.engine;
  const engineRule = engine
    ? locale === 'en'
      ? `\`facts.engine\` is a server-side shallow search (depth ${engine.depth}) over ${engine.games} of this week's external games: ${engine.plies} plies, accuracy ${engine.accuracy ?? 'n/a'}%, blunders ${engine.blunders}, mistakes ${engine.mistakes}, inaccuracies ${engine.inaccuracies}. It finds immediate tactical errors (hanging pieces, simple captures), not deep strategy. You may cite at most one engine moment: use its moveNumber, san and bestSan verbatim and say the engine preferred the alternative. Do not quote an accuracy number other than the one above.${engine.truncated ? ' The search was cut short by its time budget: say the sample is partial.' : ''}`
      : `\`facts.engine\` 是服务端浅层搜索（深度 ${engine.depth}）对本周 ${engine.games} 盘外部对局的分析：${engine.plies} 个半回合，准确率 ${engine.accuracy ?? '无'}%，漏着 ${engine.blunders}、失误 ${engine.mistakes}、不精确 ${engine.inaccuracies}。它抓的是直接的战术错误（送子、简单吃子），不是深层战略。最多引用其中一个 engine.moments：原样使用它的 moveNumber、san 与 bestSan，并说明引擎更推荐后者。不要引用上面之外的准确率数字。${engine.truncated ? '搜索因时间预算被截断，要说明样本不完整。' : ''}`
    : '';
  const fieldNameRule =
    locale === 'en'
      ? 'Never print internal field names or raw keys in report strings (no `facts.totals`, `clockStats`, `harvestedCount`, `impulsiveRate`, `totals.games=0`, `recentForm 为 D` etc.). Translate the data into plain language with numbers.'
      : '所有面向用户的字符串都用自然语言，不得出现内部字段名或原始键名（不要写 `facts.totals`、`clockStats`、`harvestedCount`、`impulsiveRate`、`totals.games=0`、`recentForm 为 D` 之类）；把数据翻译成自然语言和数字。';

  const user = [
    `Week start (epoch ms): ${facts.weekStart}`,
    `Timezone: ${facts.timezone}`,
    '',
    'Facts JSON:',
    JSON.stringify(facts),
    '',
    'Produce exactly this JSON shape:',
    OUTPUT_SHAPE,
    '',
    languageRule,
    trainingDaysRule,
    siteRule,
    behavioralRule,
    noGamesRule,
    engineRule,
    fieldNameRule,
  ]
    .filter(Boolean)
    .join('\n');

  return { system: SYSTEM_PROMPT[locale], user };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export interface SaveReportInput {
  userId: string;
  weekStart: number;
  source: string;
  facts: WeeklyFacts;
  report: WeeklyReport;
  model: string;
  promptVersion: string;
  tokensIn: number;
  tokensOut: number;
}

export interface WeeklyStore {
  loadGames(userId: string, fromMs: number, toMs: number): Promise<StoredGame[]>;
  /** Games played in this app during the window; empty when the user played none. */
  loadSiteMatches(userId: string, fromMs: number, toMs: number): Promise<SiteMatch[]>;
  /** Optional summary of harvested mistake cards & SRS progress for the week. */
  loadMistakeSummary?(userId: string, fromMs: number, toMs: number): Promise<MistakeWeekSummary>;
  saveReport(input: SaveReportInput): Promise<{ reportId: string }>;
  savePlanItems(reportId: string, userId: string, weekStart: number, items: PlanItem[]): Promise<void>;
  markRun(userId: string, weekStart: number, status: RunStatus, error?: string | null): Promise<void>;
}

export interface GenerateOptions {
  fetchImpl: FetchLike;
  /**
   * Providers in priority order. The first is the report language's own provider;
   * the rest are backups (see llmProviderChain). Each is tried in turn until one
   * returns a report that passes validation.
   */
  providers: LlmConfig[];
  store: WeeklyStore;
  userId: string;
  weekStart: number;
  timezone: string;
  locale: Locale;
  trainingDaysPerWeek?: number;
  /**
   * Enables the server-side engine pass over this week's external games. Undefined keeps
   * generation exactly as before (tests and the Express path do not pay the CPU cost).
   */
  engine?: EngineOptions;
  /**
   * Best-effort import hook, called once when the week contains no external games.
   *
   * Without it a user who binds chess.com/lichess mid-week gets "no games played"
   * until the weekly cron runs. It is called at most once per generation, and a
   * failure is logged and ignored — an upstream outage must not block a report that
   * can still be written from site games.
   */
  ensureGames?: (fromMs: number, toMs: number) => Promise<void>;
}

export interface GenerateResult {
  reportId: string;
  report: WeeklyReport;
  facts: WeeklyFacts;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** Provider/model attempts that did not produce the stored report, in order. */
  attempts: Array<{ model: string; error: string }>;
}

/**
 * Produces and stores one weekly report.
 *
 * The run row is driven through `analyzing -> delivered|failed` so a stuck or failed
 * generation is visible in `weekly_runs` instead of silently disappearing, and a
 * retry does not need to guess how far a previous attempt got.
 */
export async function generateWeeklyReport(options: GenerateOptions): Promise<GenerateResult> {
  const { store, userId, weekStart } = options;

  if (options.providers.length === 0) {
    throw new LlmError('not_configured', 'no model provider is configured');
  }

  await store.markRun(userId, weekStart, 'analyzing');

  try {
    let [games, siteMatches, mistakeSummary] = await Promise.all([
      store.loadGames(userId, weekStart, weekStart + WEEK_MS),
      store.loadSiteMatches(userId, weekStart, weekStart + WEEK_MS),
      store.loadMistakeSummary
        ? store.loadMistakeSummary(userId, weekStart, weekStart + WEEK_MS)
        : Promise.resolve(undefined),
    ]);

    // Nothing imported for this week yet: try once to pull it in, then reload.
    // Best effort only — an import failure must not turn into a failed report.
    if (games.length === 0 && options.ensureGames) {
      try {
        await options.ensureGames(weekStart, weekStart + WEEK_MS);
        games = await store.loadGames(userId, weekStart, weekStart + WEEK_MS);
      } catch (err) {
        console.error(
          `[weekly-report] import before generation failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const facts = computeFacts(games, weekStart, options.timezone, siteMatches, mistakeSummary);

    // Server-side engine pass. Optional and best effort: a slow or failing search must
    // never cost the user their report.
    if (options.engine && facts.totals.games > 0 && games.length > 0) {
      try {
        const engine = analyzeWeekWithEngine(games, options.engine);
        if (engine) facts.engine = engine;
      } catch (err) {
        console.error(
          `[weekly-report] engine analysis failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const messages = buildReportMessages(facts, options.locale, options.trainingDaysPerWeek);

    // Walk the provider chain. A failure — missing model, upstream error, or output
    // that fails validation — falls through to the next provider, because a second
    // model often follows the schema where the first did not.
    const attempts: Array<{ model: string; error: string }> = [];
    let completion: Awaited<ReturnType<typeof completeJsonAuto>> | null = null;
    let report: WeeklyReport | null = null;
    let lastError: unknown = null;

    for (const provider of options.providers) {
      try {
        const result = await completeJsonAuto(options.fetchImpl, provider, {
          system: messages.system,
          user: messages.user,
          // Reasoning models bill thinking against this budget; 900 truncated them.
          maxTokens: 2500,
        });
        report = parseWeeklyReport(result.data, options.trainingDaysPerWeek);
        completion = result;
        break;
      } catch (err) {
        attempts.push({
          model: provider.model,
          error: err instanceof Error ? err.message : String(err),
        });
        lastError = err;
      }
    }

    if (!completion || !report) {
      // Preserve the typed error so the API can still distinguish "the model
      // produced an unusable report" from "the provider is down".
      if (lastError instanceof ReportValidationError || lastError instanceof LlmError) throw lastError;
      throw new LlmError(
        'upstream',
        `all providers failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      );
    }

    const hasChessCom = facts.bySource.chesscom.games > 0;
    const hasLichess = facts.bySource.lichess.games > 0;
    const resolvedSource =
      (games.length > 0 && siteMatches.length > 0) || (hasChessCom && hasLichess)
        ? 'mixed'
        : hasLichess
          ? 'lichess'
          : hasChessCom
            ? 'chesscom'
            : siteMatches.length > 0
              ? 'site'
              : 'none';

    const { reportId } = await store.saveReport({
      userId,
      weekStart,
      source: resolvedSource,
      facts,
      report,
      model: completion.model,
      promptVersion: PROMPT_VERSION,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
    });

    await store.savePlanItems(reportId, userId, weekStart, report.trainingPlan);
    await store.markRun(userId, weekStart, 'delivered');

    return {
      reportId,
      report,
      facts,
      model: completion.model,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      attempts,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await store.markRun(userId, weekStart, 'failed', message).catch(() => {});
    throw err;
  }
}
