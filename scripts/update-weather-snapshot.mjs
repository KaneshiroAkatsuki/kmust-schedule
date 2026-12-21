import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const WEATHER_URL = 'https://kmust-schedule-sync.yuheng-kaneshiro.workers.dev/api/weather';
const OUTPUT_PATH = new URL('../data/weather.json', import.meta.url);

export function buildWeatherSnapshot(payload, now = new Date()) {
  const data = payload?.data;
  if (!payload?.ok || !Number.isFinite(data?.current?.temperature) ||
      typeof data.current.condition !== 'string' || !data.current.condition.trim() ||
      !Array.isArray(data.hourly) || !Array.isArray(data.daily) || !data.daily.some((day) =>
        Number.isFinite(Date.parse(day?.date)) && Number.isFinite(day?.high) && Number.isFinite(day?.low))) {
    throw new Error('weather payload validation failed');
  }

  const fetchedAt = Date.parse(data.fetchedAt);
  const observedAt = Date.parse(data.observedAt);
  const clock = now.getTime();
  if (data.stale || !Number.isFinite(fetchedAt) || !Number.isFinite(observedAt) ||
      Math.min(fetchedAt, observedAt) < clock - 2 * 60 * 60 * 1000 ||
      Math.max(fetchedAt, observedAt) > clock + 5 * 60 * 1000) {
    throw new Error('weather payload is stale or has invalid timestamps');
  }

  // The Worker can return fresh current and daily weather without hourly data.
  const currentHour = Math.floor(clock / 3600000) * 3600000;
  const hourly = data.hourly.filter((item) => Date.parse(item?.time) >= currentHour);
  return { ok: true, snapshotGeneratedAt: now.toISOString(), data: { ...data, hourly } };
}

async function downloadWeather() {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(WEATHER_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error(`weather response ${response.status}`);
      return buildWeatherSnapshot(await response.json());
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError || new Error('weather snapshot download failed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const snapshot = await downloadWeather();
  await fs.mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  console.log(`Saved ${snapshot.data.hourly.length} hourly and ${snapshot.data.daily.length} daily weather entries.`);
}
