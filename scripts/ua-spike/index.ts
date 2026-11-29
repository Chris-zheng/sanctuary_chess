// Spike: can a Cloudflare Worker set its own User-Agent on outbound fetch, and does
// api.chess.com accept a Worker-originated request?
//
// Background: chess.com's public API documentation asks callers to send a descriptive
// User-Agent. Some runtimes treat User-Agent as a forbidden header and silently drop it,
// which would leave the weekly-ingest design without a way to identify our traffic.
//
// Run (local workerd, same header-processing code as production):
//   npx wrangler dev --config scripts/ua-spike/wrangler.toml --port 8799
//
// Then, in another shell:
//   curl "http://127.0.0.1:8799/?target=echo&mode=custom"
//   curl "http://127.0.0.1:8799/?target=echo&mode=default"
//   curl "http://127.0.0.1:8799/?target=chesscom&mode=custom"
//   curl "http://127.0.0.1:8799/?target=chesscom&mode=default"
//
// Caveats: this proves runtime header handling and chess.com's acceptance of the
// request from *this host's* network. It does not prove Cloudflare production egress
// behaves identically (different IP ranges / bot rules); confirm with one deployed run.

const IDENTIFYING_USER_AGENT =
  'SanctuaryChess/0.1 (+https://github.com/Chris-zheng/sanctuary_chess)';

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const target = url.searchParams.get('target') === 'echo' ? 'echo' : 'chesscom';
    const mode = url.searchParams.get('mode') === 'default' ? 'default' : 'custom';
    const username = url.searchParams.get('user') || 'hikaru';

    const headers = new Headers({ Accept: 'application/json' });
    if (mode === 'custom') {
      headers.set('User-Agent', IDENTIFYING_USER_AGENT);
    }

    const targetUrl =
      target === 'echo'
        ? 'https://httpbin.org/headers'
        : `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`;

    let res: Response;
    try {
      res = await fetch(targetUrl, { headers });
    } catch (err) {
      return Response.json(
        { target, mode, error: err instanceof Error ? err.message : String(err) },
        { status: 502 },
      );
    }

    const text = await res.text();

    if (target === 'echo') {
      let receivedUserAgent: string | null = null;
      try {
        receivedUserAgent = JSON.parse(text)?.headers?.['User-Agent'] ?? null;
      } catch {
        // non-JSON echo response
      }
      return Response.json({
        target,
        mode,
        requestedUserAgent: mode === 'custom' ? IDENTIFYING_USER_AGENT : null,
        status: res.status,
        receivedUserAgent,
        userAgentPassedThrough:
          mode === 'custom' ? receivedUserAgent === IDENTIFYING_USER_AGENT : null,
      });
    }

    return Response.json({
      target,
      mode,
      requestedUserAgent: mode === 'custom' ? IDENTIFYING_USER_AGENT : null,
      status: res.status,
      contentType: res.headers.get('content-type'),
      bodyLooksLikeJson: text.trimStart().startsWith('{'),
      firstBytes: text.slice(0, 160),
    });
  },
};
