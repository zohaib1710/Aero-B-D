const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function allowedOrigin(origin: string, appUrl: string, development: boolean): boolean {
  try {
    const expected = new URL(appUrl);
    if (origin === expected.origin) return true;
    if (!development) return false;
    const requested = new URL(origin);
    return (
      origin === requested.origin &&
      loopbackHosts.has(expected.hostname) &&
      loopbackHosts.has(requested.hostname) &&
      requested.protocol === expected.protocol &&
      requested.port === expected.port
    );
  } catch {
    return false;
  }
}
