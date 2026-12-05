import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

// Independent integer oracle: the published model uses an LCG modulo 2^32.
// Use BigInt here instead of the engine's native uint32 arithmetic. Recall
// earns one point for the lower 3/4 of the generator's domain; Reread for
// the lower 1/4. A draw is used per decision; these are synthetic rewards.
function studyFixture(seed, actions) {
  let rng = BigInt(seed);
  let total = 0;
  return actions.map((action, step) => {
    rng = (1664525n * rng + 1013904223n) % (2n ** 32n);
    const reward = Number(rng < (action === 0 ? 0xc0000000n : 0x40000000n));
    total += reward;
    return {
      step: step + 1, action, reward, total, terminated: false,
      truncated: step === actions.length - 1,
    };
  });
}

const alternating = Array.from({ length: 8 }, (_, i) => i % 2);
const allRecall = Array(8).fill(0);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const status = (page) => page.locator('#run-status');
const rows = (page) => page.locator('#timeline tbody tr:has(td:nth-child(2))');
const sourceField = (page) => page.getByLabel('Policy expression', { exact: true });

async function openLab(page) {
  await page.goto('playground/');
  await expect(page.getByLabel('Seed', { exact: true })).toBeVisible();
}

async function configure(page, { seed = 1, horizon = 8, mode = 'code', source = 'steps % 2' } = {}) {
  await page.getByLabel('Seed', { exact: true }).fill(String(seed));
  await page.getByLabel('Decisions', { exact: true }).fill(String(horizon));
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption(mode);
  if (mode === 'code') await sourceField(page).fill(source);
}

async function completeRun(page, count = 8) {
  await button(page, 'Run').click();
  await expect(status(page)).toContainText(/Complete/i);
  await expect(rows(page)).toHaveCount(count);
}

async function openDisclosure(page, name) {
  const summary = page.locator('details > summary').filter({ hasText: name });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
}
async function openTools(page) {
  await openDisclosure(page, /^Tools — save, import or restore$/);
}

async function exportRun(page) {
  await openTools(page);
  const pending = page.waitForEvent('download');
  await button(page, 'Export run').click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

async function assertTimeline(page, fixture) {
  await expect(rows(page)).toHaveCount(fixture.length);
  for (const [index, result] of fixture.entries()) {
    const cells = rows(page).nth(index).locator('th, td');
    await expect(cells.nth(0)).toHaveText(String(result.step));
    await expect(cells.nth(1)).toHaveText(result.action === 0 ? /Recall/i : /Reread/i);
    await expect(cells.nth(2)).toHaveText(String(result.reward));
    await expect(cells.nth(3)).toHaveText(String(result.total));
  }
}

function assertArchive(archive, fixture, expression) {
  expect(archive.schemaVersion).toBe(1);
  expect(archive.kind).toBe('rl-lab-run');
  expect(archive.backend).toBe('WebAssembly');
  expect(archive.config).toMatchObject({ seed: 1, horizon: 8, mode: 'code', source: expression });
  expect(archive.transitions).toHaveLength(fixture.length);
  for (const [i, row] of archive.transitions.entries()) {
    const expected = fixture[i];
    expect(row).toMatchObject({
      step: expected.step,
      action: expected.action,
      reward: expected.reward,
      terminated: expected.terminated,
      truncated: expected.truncated,
    });
    const earlier = fixture.slice(0, i);
    expect(row.observation).toMatchObject({
      steps: i,
      totalReward: earlier.reduce((sum, r) => sum + r.reward, 0),
      counts: [0, 1].map(action => earlier.filter(r => r.action === action).length),
    });
    expect(row.nextObservation).toMatchObject({ steps: expected.step, totalReward: expected.total });
    if (i > 0) expect(row.observation).toEqual(archive.transitions[i - 1].nextObservation);
    expect(row.actionSource).toBe('code');
  }
  expect(archive.stopReason).toBe('truncated');
}

test('homepage lesson link and direct playground execute genuine deterministic WASM', async ({ page, context, baseURL }, testInfo) => {
  const faults = [];
  const remote = [];
  const wasmResponses = [];
  let startedWorkers = 0;
  function observe(activePage) {
    activePage.on('pageerror', error => faults.push(error.message));
    activePage.on('console', message => {
      if (message.type() === 'error') faults.push(message.text());
    });
    activePage.on('worker', () => { startedWorkers += 1; });
  }
  observe(page);
  context.on('request', request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL).origin) remote.push(url.href);
  });
  context.on('response', response => {
    if (/\.wasm(?:\?|$)/.test(response.url())) wasmResponses.push(response);
  });

  await page.goto('./');
  const firstLesson = page.locator('main a[href*="lessons/"]').first();
  await expect(firstLesson).toBeVisible();
  await firstLesson.click();
  await expect(page).toHaveURL(/\/lessons\//);
  // The primary lesson is now executable Python; open its original native reference.
  await page.getByRole('link', { name: 'Open the native visual inspector', exact: true }).click();
  await expect(page).toHaveURL(/\/inspectors\/choose-observe-repeat\/$/);
  await expect(page.getByLabel('Seed', { exact: true })).toBeVisible();
  await configure(page);
  const start = performance.now();
  await completeRun(page);
  const elapsedMs = performance.now() - start;
  const fixture = studyFixture(1, alternating);
  expect(fixture.map(x => x.reward)).toEqual([1, 0, 1, 0, 1, 0, 0, 0]);
  await assertTimeline(page, fixture);
  expect(startedWorkers).toBeGreaterThan(0);
  expect(wasmResponses.length).toBeGreaterThan(0);
  const wasm = wasmResponses[0];
  expect(wasm.ok()).toBe(true);
  expect(wasm.headers()['content-type']).toMatch(/^application\/wasm(?:;|$)/i);
  // The dedicated worker has already terminated at the horizon, so the
  // browser's protocol may discard its response body. The fetch event above
  // proves that the worker loaded this URL; independently retrieve the exact
  // same static asset URL to check its binary header and response MIME.
  const binaryResponse = await context.request.get(wasm.url());
  expect(binaryResponse.ok()).toBe(true);
  expect(binaryResponse.headers()['content-type']).toMatch(/^application\/wasm(?:;|$)/i);
  const bytes = await binaryResponse.body();
  expect([...bytes.subarray(0, 4)]).toEqual([0, 97, 115, 109]); // WebAssembly binary magic.

  const archive = await exportRun(page);
  assertArchive(archive, fixture, 'steps % 2');
  await testInfo.attach('run-manifest.json', { body: JSON.stringify(archive, null, 2), contentType: 'application/json' });
  await testInfo.attach('lesson-measurement.json', {
    body: JSON.stringify({ viewport: page.viewportSize(), pacedEightDecisionRunMs: elapsedMs, wasmBytes: bytes.length }, null, 2),
    contentType: 'application/json',
  });
  // Keep the executed lesson available for evidence, and independently
  // navigate a second actual page directly to the standalone workspace.
  const playground = await context.newPage();
  observe(playground);
  await openLab(playground);
  await configure(playground);
  await completeRun(playground);
  await assertTimeline(playground, fixture);
  expect(remote, 'No external HTTP requests from core routes').toEqual([]);
  expect(faults, 'No console errors / uncaught exceptions in normal execution').toEqual([]);

  // Collect evidence only after both normal-run checks. WebKit Playwright's
  // screenshot preparation injects a temporary stylesheet to sync animations,
  // which an intentionally strict style-src CSP can block; it is not page code.
  await testInfo.attach('lesson.png', { body: await page.screenshot({ fullPage: true, caret: 'initial' }), contentType: 'image/png' });
});

test('edit changes executed actions and reward; reset replays exact same seed and source', async ({ page }) => {
  await openLab(page);
  await configure(page);
  await completeRun(page);
  const original = await exportRun(page);
  assertArchive(original, studyFixture(1, alternating), 'steps % 2');

  await sourceField(page).fill('0');
  // Previous data must not be presented as a new run after changing source.
  if (await rows(page).count()) {
    await expect(page.getByText(/stale|previous (run|result)/i).first()).toBeVisible();
    expect((await exportRun(page)).config.source).toBe('steps % 2');
  }
  await completeRun(page);
  const modified = await exportRun(page);
  const expected = studyFixture(1, allRecall);
  expect(expected.map(x => x.reward)).toEqual([1, 1, 1, 1, 1, 1, 0, 1]);
  await assertTimeline(page, expected);
  assertArchive(modified, expected, '0');
  expect(modified.transitions).not.toEqual(original.transitions);

  await button(page, 'Reset').click();
  await expect(status(page)).toContainText(/Ready to start/i);
  await expect(rows(page)).toHaveCount(0);
  await expect(sourceField(page)).toHaveValue('0');
  await completeRun(page);
  expect((await exportRun(page)).transitions).toEqual(modified.transitions);
});

test('step is keyboard-operable and inspector distinguishes transition and horizon', async ({ page }) => {
  await openLab(page);
  await configure(page, { mode: 'manual', horizon: 2 });
  await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('0');
  const step = button(page, 'Step');
  await step.focus();
  await expect(step).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText(/Ready for another decision/i);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator('th, td').nth(2)).toHaveText('1');
  await openDisclosure(page, /^Inspect the last transition$/);
  await expect(page.locator('#inspector')).toBeVisible();
  await expect(page.locator('#inspector')).toContainText(/Previous decisions/i);
  await expect(page.locator('#inspector')).toContainText(/Truncated/i);

  await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('1');
  await step.focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText(/Complete/i);
  await assertTimeline(page, studyFixture(1, [0, 1]));
  const actual = await exportRun(page);
  expect(actual.transitions.map(row => [row.terminated, row.truncated])).toEqual([[false, false], [false, true]]);
});

test('pause halts progress, resume advances, cancel stops and reset discards stale messages', async ({ page }) => {
  await openLab(page);
  await configure(page, { horizon: 100 });
  await button(page, 'Run').click();
  await expect(status(page)).toContainText(/Running/i);
  await expect.poll(() => rows(page).count()).toBeGreaterThan(0);
  await button(page, 'Pause').click();
  await expect(status(page)).toContainText(/Paused/i);
  const countAtPause = await rows(page).count();
  // Documented behaviour permits an already-requested decision to finish.
  await new Promise(resolve => setTimeout(resolve, 200));
  const pausedCount = await rows(page).count();
  expect(pausedCount).toBeLessThan(100);
  expect(pausedCount).toBeGreaterThanOrEqual(countAtPause);
  expect(pausedCount).toBeLessThanOrEqual(countAtPause + 1);
  // Observe a quiet window longer than several ordinary 80ms decision intervals.
  await new Promise(resolve => setTimeout(resolve, 400));
  await expect(rows(page)).toHaveCount(pausedCount);
  await button(page, 'Resume').click();
  await expect(status(page)).toContainText(/Running/i);
  await expect.poll(() => rows(page).count()).toBeGreaterThan(pausedCount);
  await button(page, 'Cancel').click();
  await expect(status(page)).toContainText(/Cancelled/i);
  const cancelledCount = await rows(page).count();
  await new Promise(resolve => setTimeout(resolve, 350));
  await expect(rows(page)).toHaveCount(cancelledCount);
  expect(cancelledCount).toBeLessThan(100);
  await button(page, 'Reset').click();
  await expect(rows(page)).toHaveCount(0);
  await configure(page, { horizon: 2 });
  await completeRun(page, 2);
  await assertTimeline(page, studyFixture(1, [0, 1]));
});

test('invalid expression reports an actionable error, then corrected expression executes', async ({ page }) => {
  await openLab(page);
  await configure(page, { source: 'steps + )' });
  await button(page, 'Run').click();
  await expect(status(page)).toContainText(/Error:/i);
  await expect(rows(page)).toHaveCount(0);
  await sourceField(page).fill('0');
  await completeRun(page);
  await assertTimeline(page, studyFixture(1, allRecall));
});

test('draft reload never starts a run; imported config is previewed and requires an explicit action', async ({ page }) => {
  await openLab(page);
  await configure(page, { source: '0' });
  await completeRun(page);
  const archive = await exportRun(page);
  await sourceField(page).fill('steps % 2');
  await page.reload();
  await expect(sourceField(page)).toHaveValue('steps % 2');
  await expect(rows(page)).toHaveCount(0);
  await expect(status(page)).not.toContainText(/Running/i);

  await openTools(page);
  const file = page.getByLabel('Import run', { exact: true });
  await file.setInputFiles({
    name: 'invalid.json', mimeType: 'application/json',
    buffer: Buffer.from('{"kind":"not-a-run"}'),
  });
  await expect(page.getByText(/Import rejected:/)).toBeVisible();
  await expect(button(page, 'Use imported configuration')).toBeDisabled();
  await expect(rows(page)).toHaveCount(0);
  await file.setInputFiles({
    name: 'oversized.json', mimeType: 'application/json',
    buffer: Buffer.alloc(256 * 1024 + 1, 32),
  });
  await expect(page.getByText(/File is too large/)).toBeVisible();
  await expect(button(page, 'Use imported configuration')).toBeDisabled();
  await file.setInputFiles({
    name: 'synthetic-run.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(archive)),
  });
  await expect(button(page, 'Use imported configuration')).toBeEnabled();
  await expect(sourceField(page)).toHaveValue('steps % 2');
  await expect(rows(page)).toHaveCount(0);
  await button(page, 'Use imported configuration').click();
  await expect(sourceField(page)).toHaveValue('0');
  await expect(rows(page)).toHaveCount(0);
  await completeRun(page);
  expect((await exportRun(page)).transitions).toEqual(archive.transitions);
  await page.reload();
  // An imported transient draft must not overwrite the locally saved original.
  await expect(sourceField(page)).toHaveValue('steps % 2');
  await expect(rows(page)).toHaveCount(0);
});

test('follow both chapter-0 native inspectors from their unmodified starting presets', async ({ page }) => {
  await page.goto('inspectors/choose-observe-repeat/');
  await expect(page.getByLabel('Seed', { exact: true })).toHaveValue('1');
  await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toHaveValue('manual');
  await expect(page.getByLabel('Decisions', { exact: true })).toHaveValue('8');
  for (const action of ['0', '1']) {
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption(action);
    await button(page, 'Step').click();
    await expect(status(page)).toContainText(/Ready for another decision/i);
  }
  const firstTwo = (await exportRun(page)).transitions;
  expect(firstTwo.map(r => [r.action, r.reward])).toEqual([[0, 1], [1, 0]]);
  await button(page, 'Reset').click();
  for (const action of ['0', '1']) {
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption(action);
    await button(page, 'Step').click();
    await expect(status(page)).toContainText(/Ready for another decision/i);
  }
  expect((await exportRun(page)).transitions).toEqual(firstTwo);
  await page.getByLabel('Seed', { exact: true }).fill('8');
  await button(page, 'Reset').click();
  for (const action of ['0', '1']) {
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption(action);
    await button(page, 'Step').click();
    await expect(status(page)).toContainText(/Ready for another decision/i);
  }
  await completeRun(page);
  await assertTimeline(page, studyFixture(8, [0, 1, 1, 1, 1, 1, 1, 1]));

  // The second lesson's fixed baseline should start ready without user edits.
  await page.goto('inspectors/rules-predictions-learners/');
  await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toHaveValue('fixed');
  await completeRun(page);
  await assertTimeline(page, studyFixture(1, allRecall));
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('learner');
  await button(page, 'Reset').click();
  for (const _ of [0, 1]) {
    await button(page, 'Step').click();
    await expect(status(page)).toContainText(/Ready for another decision/i);
  }
  const partial = (await exportRun(page)).transitions;
  expect(partial.map(r => [r.action, r.reward])).toEqual([[0, 1], [1, 0]]);
  expect(partial[1].nextObservation).toMatchObject({ counts: [1, 1], means: [1, 0] });
  await openDisclosure(page, /^Inspect counts and mean feedback$/);
  await expect(page.locator('#estimates')).toBeVisible();
  await expect(page.locator('#estimates')).toContainText(/Mean reward/i);
  await button(page, 'Step').click();
  await expect(status(page)).toContainText(/Ready for another decision/i);
  await expect(rows(page).nth(2).locator('th, td').nth(1)).toHaveText(/Recall/i);
  await completeRun(page);
  await assertTimeline(page, studyFixture(1, [0, 1, 0, 0, 0, 0, 0, 0]));

  await page.getByLabel('Seed', { exact: true }).fill('20');
  await button(page, 'Reset').click();
  await completeRun(page);
  const learner20 = await exportRun(page);
  expect(learner20.transitions.reduce((sum, r) => sum + r.reward, 0)).toBe(6);
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('fixed');
  await button(page, 'Reset').click();
  await completeRun(page);
  await assertTimeline(page, studyFixture(20, allRecall));
  const fixed20 = await exportRun(page);
  expect(fixed20.transitions.reduce((sum, r) => sum + r.reward, 0)).toBe(6);

  // The lesson's optional implementation activity changes the actual policy.
  await page.getByLabel('Seed', { exact: true }).fill('1');
  await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('code');
  await expect(sourceField(page)).toHaveValue('steps % 2');
  await button(page, 'Reset').click();
  await completeRun(page);
  await assertTimeline(page, studyFixture(1, alternating));
  await sourceField(page).fill('1 - (steps % 2)');
  await button(page, 'Reset').click();
  await completeRun(page);
  await assertTimeline(page, studyFixture(1, alternating.map(action => 1 - action)));
});

test('layout has no whole-page horizontal overflow; core controls and data have accessible semantics', async ({ page, browserName }, testInfo) => {
  // Firefox content processes in this pinned headless browser crash when
  // Playwright's semantic query/label injection is combined with axe in
  // this same page. The other tests exercise the real accessible control
  // names; prepare the identical executed state via IDs for this scan.
  await page.goto('playground/');
  await page.locator('#mode').selectOption('code');
  await page.locator('#horizon').fill('2');
  await page.locator('#source').fill('steps % 2');
  await page.locator('#run').click();
  await expect(status(page)).toContainText(/Complete/i);
  await expect(rows(page)).toHaveCount(2);
  // Firefox's runPartial path crashes this pinned browser in the local
  // environment. The documented legacy mode runs the same accessibility
  // rules; only cross-origin frame scanning differs. This lab has no frames.
  await expect(page.locator('iframe,frame')).toHaveCount(0);
  const builder = new AxeBuilder({ page });
  if (browserName === 'firefox') builder.setLegacyMode();
  const scan = await builder
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  await testInfo.attach('axe.json', {
    body: JSON.stringify({ violations: scan.violations, incomplete: scan.incomplete, passes: scan.passes.map(p => p.id) }, null, 2),
    contentType: 'application/json',
  });
  expect(scan.violations.map(({ id, impact, nodes }) => ({ id, impact, elements: nodes.map(n => n.target) }))).toEqual([]);
  // A data table may scroll within its own container but never push the page wide.
  const layout = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(layout.document).toBeLessThanOrEqual(layout.viewport);
  expect(layout.body).toBeLessThanOrEqual(layout.viewport);
  await expect(page.locator('#timeline').getByRole('columnheader', { name: 'Reward', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).not.toHaveCount(0);
  await testInfo.attach('playground.png', { body: await page.screenshot({ fullPage: true, caret: 'initial' }), contentType: 'image/png' });
});
