// Docker HEALTHCHECK for the ViauCloudy server: GET /api/v1/health (no curl/wget needed in the image).
// Healthy = HTTP 200, which the server only returns when its database connection works.
const port = process.env.PORT || '4000';
const host = !process.env.HOST || ['0.0.0.0', '::', '[::]'].includes(process.env.HOST) ? '127.0.0.1' : process.env.HOST;
const url = `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}/api/v1/health`;

try {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { 'user-agent': 'docker-healthcheck' } });
  if (!res.ok) {
    console.error(`unhealthy: ${url} -> HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  process.exit(0);
} catch (err) {
  console.error(`unhealthy: ${url} -> ${err?.cause?.code ?? err?.message ?? err}`);
  process.exit(1);
}
