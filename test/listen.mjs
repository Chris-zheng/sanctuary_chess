// Test helper: bind an ephemeral port that undici is willing to fetch from.
//
// On this machine the Windows dynamic port range starts at 1024, so `listen(0)`
// occasionally lands on a port Node's fetch refuses ("bad port") — 6000, 6666-6669,
// 10080 and friends. That made the suite fail roughly one run in a few hundred.
// Rebinding until the port is fetchable keeps it deterministic.
const BAD_PORTS = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101,
  102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427,
  465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990,
  993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6697, 10080,
]);

/**
 * @param {{ listen(port: number, host: string): any }} app
 */
export async function listenOnSafePort(app) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const port = server.address()?.port ?? 0;
    if (port > 0 && !BAD_PORTS.has(port)) {
      return { server, port, baseUrl: `http://127.0.0.1:${port}` };
    }

    await new Promise((resolve) => server.close(resolve));
  }

  throw new Error('could not bind a port that fetch() will accept');
}
