import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'https://trymesa.online';
const phases = [
  { rate: 2, requests: 40 },
  { rate: 5, requests: 100 },
  { rate: 10, requests: 200 },
  { rate: 15, requests: 300 }
];

async function request(path) {
  const start = performance.now();
  try {
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
    const bytes = await response.arrayBuffer();
    return { path, ms: performance.now() - start, status: response.status, bytes: bytes.byteLength };
  } catch (error) {
    return { path, ms: performance.now() - start, status: error.name };
  }
}

function summary(samples) {
  const times = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const p = (q) => Math.round(times[Math.ceil(q * times.length) - 1] ?? 0);
  return {
    requests: samples.length,
    statuses: Object.fromEntries([...new Set(samples.map((x) => x.status))].map((s) => [s, samples.filter((x) => x.status === s).length])),
    p50: p(.5), p95: p(.95), max: p(1)
  };
}

for (const { rate, requests } of phases) {
  const samples = [];
  const pending = new Set();
  const started = performance.now();
  let stopped = false;
  for (let i = 0; i < requests && !stopped; i++) {
    await delay(Math.max(0, started + i * 1000 / rate - performance.now()));
    if (pending.size >= 12) await Promise.race(pending);
    if (stopped) break;
    const path = i % 10 === 0 ? '/api/health' : i % 3 === 0 ? '/demo' : '/';
    const task = request(path).then((sample) => {
      samples.push(sample);
      if (sample.status === 429 || samples.filter((x) => x.status !== 200).length >= 3) stopped = true;
    }).finally(() => pending.delete(task));
    pending.add(task);
  }
  await Promise.all(pending);
  console.log(JSON.stringify({
    targetRequestsPerSecond: rate,
    actualRequestsPerSecond: +(samples.length / ((performance.now() - started) / 1000)).toFixed(1),
    stopped,
    all: summary(samples),
    health: summary(samples.filter((x) => x.path === '/api/health')),
    pages: summary(samples.filter((x) => x.path !== '/api/health'))
  }));
  if (stopped) break;
}
