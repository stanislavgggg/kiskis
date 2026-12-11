/* global console, process */
// Печатает ::warning blocked-by-env только если в junit реально есть пропущенные тесты.
import { existsSync, readFileSync } from 'node:fs';

const f = process.argv[2] ?? 'e2e/test-results/junit.xml';
if (!existsSync(f)) process.exit(0);
const xml = readFileSync(f, 'utf8');
const skipped = new Set();
for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
  if (/<skipped/.test(m[2] ?? '')) skipped.add(/name="([^"]*)"/.exec(m[1])?.[1] ?? '?');
}
if (skipped.size) {
  console.log(
    `::warning title=blocked-by-env::Пропущено тестов: ${skipped.size} (нет QA_TELEGRAM_BOT_TOKEN?): ${[...skipped].join('; ')}`,
  );
}
