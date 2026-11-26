// Docker HEALTHCHECK for the ViauCloudy web app (Next.js standalone server).
// Liveness only: any HTTP answer means the Node server is up. A 5xx caused by the media server being
// down must not mark the web container unhealthy, so the probe asks for a static path that never renders
// a page or calls the API.
const port = process.env.PORT || '3000';
const url = `http://127.0.0.1:${port}/_next/static/healthcheck`;

try {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'manual', headers: { 'user-agent': 'docker-healthcheck' } });
  await res.arrayBuffer();
  process.exit(0);
} catch (err) {
  console.error(`unhealthy: ${url} -> ${err?.cause?.code ?? err?.message ?? err}`);
  process.exit(1);
}
