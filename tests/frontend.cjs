// Development regression suite. Node and playwright-core are never shipped.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require(require.resolve('playwright-core', {
  paths: [__dirname, path.resolve(__dirname, '../build')]
}));

async function run(browser, base) {
  const errors = [];
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  p.setDefaultTimeout(12000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('response', r => { if (r.status() >= 400) errors.push(r.url()); });
  await p.route('**/*', route => {
    const url = route.request().url();
    if (new URL(url).origin === base) return route.continue();
    errors.push('External request: ' + url);
    return route.abort();
  });
  let checks = 0;
  p.on('request', r => { if (r.url().endsWith('/api/analyze')) checks++; });
  const ready = () => p.waitForSelector('#btn-export:enabled');
  const row = day => p.locator('td.cell[data-day="' + day + '"]').evaluateAll(
    cells => cells.map(c => c.textContent || '0').join(''));
  const first = p.locator('.cell').first();
  const roster = p.locator('.roster-item');
  const shot = async name => {
    if (!process.env.OM35_SCREENSHOTS) return;
    await p.mouse.move(1, 1);
    await p.waitForTimeout(350);
    await p.screenshot({ path: path.join(process.env.OM35_SCREENSHOTS, name + '.png') });
  };
  const confirm = () => p.once('dialog', d => d.accept());
  await p.goto(base);
  await ready();
  assert.equal(await p.textContent('#crew-name'), 'DENG ZHIGUO');
  assert.equal(await roster.count(), 14);
  await shot('02-jo-selected');
  await roster.nth(2).press('Enter');
  assert(await roster.nth(2).evaluate(el => el === document.activeElement));
  await shot('01-overview');
  await roster.nth(4).click();
  await p.click('#more summary');
  await p.click('#btn-rules');
  await shot('03-rules');
  await p.keyboard.press('Escape');
  await p.click('#btn-page1');
  await shot('04-page1');
  for (const [width, height] of [[1093,614],[1366,768],[1440,1000]]) {
    await p.setViewportSize({ width, height });
    assert(await p.evaluate(() => {
      const dlg = document.querySelector('#page1-dialog').getBoundingClientRect();
      const save = document.querySelector('#page1-save').getBoundingClientRect();
      return save.bottom <= dlg.bottom && document.querySelector('#page1-table-wrap').clientHeight > 150;
    }));
  }
  assert.equal(await p.locator('#page1-rows tr').count(), 20);
  await p.keyboard.press('Escape');
  const download = p.waitForEvent('download');
  confirm();
  await p.click('#btn-export');
  const file = await download;
  assert.match(file.suggestedFilename(), /2026-11.*\.xlsx$/);
  assert.equal(await file.failure(), null);
  await p.waitForSelector('#toast.show.ok');
  await shot('05-exported');
  console.log('PASS bootstrap, crew focus, dialogs, Excel export');

  await p.setViewportSize({ width: 1366, height: 768 });
  const original = await row(1), second = await row(2);
  const originalButton = await roster.nth(4).elementHandle();
  const originalCell = await first.elementHandle();
  const initialChecks = checks;
  const a = await first.boundingBox();
  const b = await p.locator('td.cell[data-day="1"][data-slot="12"]').boundingBox();
  const y = a.y + a.height - 2;
  await p.mouse.move(a.x + a.width / 2, y);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2, y, { steps: 3 });
  assert.equal((await first.boundingBox()).y, a.y);
  assert.equal(await p.locator('.in-stroke').count(), 13);
  assert(await p.isDisabled('#btn-export'));
  await p.waitForTimeout(320);
  assert.equal(checks, initialChecks);
  await p.mouse.up();
  await ready();
  assert.equal(checks, initialChecks + 1);
  const painted = 'V'.repeat(13) + original.slice(13);
  assert.equal(await row(1), painted);
  assert.equal(await row(2), second);
  assert(await originalButton.evaluate(el => el.isConnected));
  assert(await originalCell.evaluate(el => el.isConnected));
  await p.keyboard.press('Control+z');
  assert.equal(await row(1), original);
  await p.keyboard.press('Control+y');
  assert.equal(await row(1), painted);
  await p.click('#btn-undo');
  await p.keyboard.press('End');
  await roster.first().click();
  assert.equal(await first.getAttribute('tabindex'), '0');
  assert(await p.isDisabled('#btn-redo'));
  await roster.nth(4).click();
  await p.click('#btn-redo');
  assert.equal(await row(1), painted);
  await p.click('#btn-undo');
  await first.focus();
  await p.keyboard.press('x');
  assert.equal(await row(1), 'X' + original.slice(1));
  assert(await p.isDisabled('#btn-redo'));
  assert.equal(await p.getAttribute('td:focus', 'data-slot'), '1');
  await p.keyboard.press('Escape');
  assert(await p.locator('#btn-remarks:focus').count());
  await p.click('#btn-undo');
  await ready();
  assert.equal(await row(1), original);
  console.log('PASS fast edge drag, one check per stroke, undo/redo, keyboard, stable DOM');

  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.setViewportSize({ width: 800, height: 700 });
  await p.click('#crew-violation-chip');
  assert.equal(await p.locator('.timeline').count(), 1);
  await p.locator('.reason-card').press('Enter');
  assert.equal(await p.locator('.window-cell').count(), 48);
  assert.equal(await p.getAttribute('td:focus', 'data-day'), '4');
  assert.equal(await p.getAttribute('td:focus', 'data-slot'), '32');
  assert.equal(await p.getAttribute('.window-cell >> nth=-1', 'data-slot'), '31');
  assert.equal(await p.getAttribute('.window-cell >> nth=-1', 'data-day'), '5');
  assert(await p.locator('td:focus').evaluate(td => {
    const r = td.getBoundingClientRect();
    return r.left >= document.querySelector('.corner').getBoundingClientRect().right &&
      r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  }));
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.click('#review-close');
  await p.click('#btn-edit');
  await p.fill('#f-name', 'UNSAVED');
  const prompt = p.waitForEvent('dialog');
  const esc = p.keyboard.press('Escape');
  const dialog = await prompt;
  assert.match(dialog.message(), /尚未保存/);
  await dialog.accept();
  await esc;
  assert.equal(await p.textContent('#crew-name'), 'DENG ZHIGUO');
  await p.click('#btn-page1');
  confirm();
  await p.click('#page1-prefill-current');
  await ready();
  assert.notEqual(await row(1), original);
  await p.click('#btn-undo');
  assert.equal(await row(1), original);
  confirm();
  await p.click('#more summary');
  await p.click('#btn-clear');
  assert.equal(await row(1), '0'.repeat(48));
  await p.click('#btn-undo');
  assert.equal(await row(1), original);
  confirm();
  await p.selectOption('#month', '2');
  await ready();
  assert.equal(await p.locator('tr.day-row').count(), 28);
  assert(await p.isDisabled('#btn-undo') && await p.isDisabled('#btn-redo'));
  console.log('PASS cross-day window, reduced motion, discard guard, prefill, clear, month reset');

  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await p.reload();
  await ready();
  assert.equal(await p.inputValue('#month'), '2');
  assert.equal(await row(1), '0'.repeat(48));
  confirm();
  await p.selectOption('#month', '11');
  await p.waitForFunction(() => document.querySelector('#month').value === '11');
  await ready();
  assert.equal(await row(1), original);
  await p.click('#btn-focus');
  assert(!await roster.first().isVisible());
  await p.click('#btn-focus');
  await p.click('#btn-remarks');
  await p.fill('#remarks-list input[data-day="1"]', 'TEST REMARK');
  await p.click('#remarks-form button[type="submit"]');
  await p.click('#btn-bars');
  await p.click('#btn-night');
  await p.setViewportSize({width: 1366, height: 864});
  await p.click('#btn-compact');
  await p.click('.vessel summary');
  await p.fill('#ship-name', 'TEST VESSEL');
  await p.click('#ship-done');
  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await p.reload();
  await ready();
  assert.equal(await p.textContent('#ship-label'), 'TEST VESSEL');
  for (const id of ['bars', 'compact', 'night']) assert.equal(await p.getAttribute('#btn-' + id, 'aria-pressed'), 'true');
  await p.click('#btn-remarks');
  assert.equal(await p.inputValue('#remarks-list input[data-day="1"]'), 'TEST REMARK');
  await p.keyboard.press('Escape');
  await p.click('#crew-violation-chip');
  await shot('06-night');
  // The second tab must retain its unsaved edits if a newer snapshot exists.
  const other = await browser.newPage();
  await other.goto(base);
  await other.waitForSelector('#btn-export:enabled');
  await p.click('.vessel summary');
  await p.fill('#ship-name', 'PERSISTED VESSEL');
  await p.click('#ship-done');
  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await other.click('.vessel summary');
  await other.fill('#ship-name', 'CONFLICT');
  await other.waitForSelector('#draft-status.is-error');
  assert.match(await other.getAttribute('#draft-status', 'title'), /其他窗口/);
  await other.close();
  await p.reload();
  await ready();
  assert.equal(await p.textContent('#ship-label'), 'PERSISTED VESSEL');
  await p.evaluate(() => localStorage.clear());
  console.log('PASS monthly autosave, reload, display preferences and folding');

  // CSS viewport sizes include 1920x1080 at 125% and 150%, and small displays.
  for (const [width, height, minimum] of [[1920,1080,25],[1536,864,17],[1440,1000,22],
    [1366,768,24],[1280,720,21],[1093,614,17],[1024,768,24],[900,700,0],[390,844,0]]) {
    await p.setViewportSize({ width, height });
    await p.goto(base + '/?demo=1');
    await ready();
    const rects = await p.evaluate(() => {
      const box = sel => document.querySelector(sel).getBoundingClientRect();
      const grid = document.querySelector('#grid-scroll');
      const c = box('td.cell'), active = box('.roster-item.active'), list = box('#roster-list');
      return {
        rows: Math.max(0, Math.floor((Math.min(innerHeight, box('#grid-scroll').bottom) - c.top) / c.height)),
        overflow: document.documentElement.scrollWidth - innerWidth,
        gridOverflow: grid.scrollWidth - grid.clientWidth,
        selected: active.left >= list.left - 1 && active.right <= list.right + 1 &&
          active.bottom <= list.bottom + 1 && active.top >= list.top - 1
      };
    });
    console.log(width, height, rects);
    assert.equal(rects.overflow, 0);
    if (width >= 1024) assert.equal(rects.gridOverflow, 0);
    assert(rects.selected && rects.rows >= minimum);
    if ([1366, 1024].includes(width)) await shot('desktop-' + width);
  }
  // Exercise the maximum roster with an isolated sample; analysis and export
  // still use the real Python service, including the full workbook template.
  await p.route('**/api/bootstrap', async route => {
    const response = await route.fetch();
    const json = await response.json();
    const sample = json.sample;
    sample.crew = Array.from({ length: 80 }, (_, i) => ({
      ...sample.crew[0], name: 'TEST ' + (i + 1), sheet: 'W' + (i + 1)
    }));
    await route.fulfill({ response, json });
  });
  await p.setViewportSize({ width: 1093, height: 614 });
  await p.goto(base + '/?demo=1');
  await ready();
  assert(await p.isDisabled('#btn-add-crew'));
  await roster.last().click();
  assert.equal(await p.textContent('#crew-name'), 'TEST 80');
  const before = await row(1);
  await p.click(before[0] === 'X' ? '.brush-v' : '.brush-x');
  const initialY = (await first.boundingBox()).y;
  await first.click();
  assert.equal((await first.boundingBox()).y, initialY);
  await ready();
  const after = await row(1);
  assert.notEqual(after[0], before[0]);
  assert.equal(after.slice(1), before.slice(1));
  const large = p.waitForEvent('download', { timeout: 60000 });
  confirm();
  await p.click('#btn-export');
  const book = await large;
  assert.equal(await book.failure(), null);
  if (process.env.OM35_SCREENSHOTS) await book.saveAs(path.join(process.env.OM35_SCREENSHOTS, 'test80.xlsx'));
  await roster.first().click();
  assert.equal(await row(1), before);
  console.log('PASS 80 people, last row selection, isolated edit, full export');
  const last = await p.evaluate(async () => (await (await fetch('/api/draft', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OM35-Draft': '1' },
    body: JSON.stringify({ action: 'read' })
  })).json()).draft);
  assert.equal(last.data.ship.name, 'PERSISTED VESSEL');
  assert.equal(last.data.crew.length, 14);
  assert.deepEqual(errors, []);
  console.log('PASS local requests only, responsive layouts');
}

(async () => {
  const fs = require('node:fs');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'om35-tests-'));
  const server = spawn(process.env.PYTHON || 'python3', ['-B', '-u', '-c',
    'from app import server; s=server.ThreadingHTTPServer((server.HOST,0),server.Handler); print(s.server_port); s.serve_forever()'],
    { env: { ...process.env, LOCALAPPDATA: temp }, cwd: process.env.OM35_ROOT || path.resolve(__dirname, '..'), stdio: ['ignore','pipe','inherit'] });
  let browser;
  try {
    const [data] = await once(server.stdout, 'data');
    const port = Number(data);
    assert(port > 0);
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    await run(browser, 'http://127.0.0.1:' + port);
  } finally {
    server.kill();
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
