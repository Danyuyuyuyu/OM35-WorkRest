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
  p.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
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
  const dayRow = day => p.locator('tr.day-row[data-day="' + day + '"]');
  const checkHours = async day => {
    const marks = await row(day);
    const hours = regex => ((marks.match(regex) || []).length / 2).toFixed(1);
    assert.equal(await dayRow(day).locator('.daily-overtime').textContent(), hours(/X/g));
    assert.equal(await dayRow(day).locator('.daily-total').textContent(), hours(/[VX]/g));
  };
  const roster = p.locator('.roster-item');
  const shot = async name => {
    if (!process.env.OM35_SCREENSHOTS) return;
    await p.mouse.move(1, 1);
    await p.waitForTimeout(350);
    await p.screenshot({ path: path.join(process.env.OM35_SCREENSHOTS, name + '.png') });
  };
  const more = async selector => {
    await p.click('#more summary');
    await p.click(selector);
    if (await p.locator('#more').evaluate(el => el.open)) await p.keyboard.press('Escape');
  };
  const confirm = () => p.once('dialog', d => d.accept());
  // Isolated UI cases use a test-only roster, never an application demo mode.
  let sample = null;
  const isolated = async route => {
    const {action,period} = route.request().postDataJSON();
    if (action === 'read' && !period) return route.fulfill({json:{draft:sample && {data:sample,selected:2,revision:0}}});
    if (['snapshot','save'].includes(action)) return route.fulfill({json:{draft:{revision:1,saved:new Date().toISOString()}}});
    return route.continue();
  };
  await p.route('**/api/draft',isolated);
  await require('./crew-entry.cjs')({p,base,ready,shot,more});
  sample = structuredClone(require('./fixtures/month.json'));
  sample.crew[7].crewId = 'TEST-ID-8';
  if (process.env.OM35_SCHEDULE_ONLY) {
    await require('./schedule.cjs')({p,base,ready,more,shot,row});
    return assert.deepEqual(errors,[]);
  }
  if (!process.env.OM35_RANGE_ONLY) {
    await require('./menu-language.cjs')({p,base,ready,row,shot,roster,more});
    if (process.env.OM35_MENU_ONLY) return assert.deepEqual(errors, []);
    await require('./schedule.cjs')({p,base,ready,more,shot,row});
    await require('./workspace.cjs')({p,base,ready,row,shot,roster,more});
    if (process.env.OM35_WORKSPACE_ONLY) return assert.deepEqual(errors, []);
  }
  await require('./grid-selection.cjs')({p,base,ready,row,shot,roster});
  if (process.env.OM35_RANGE_ONLY) return assert.deepEqual(errors, []);
  await p.goto(base);
  await ready();
  await p.unroute('**/api/draft',isolated);
  assert.match(await p.textContent('#summary-pill'), /10 项违规.*7 人/);
  const cases = require('./fixtures/input.json');
  const contract = await p.evaluate(async fixtures => {
    const { boot, state, crew } = await import('/js/core/store.js');
    const { parsePage1Schedule } = await import('/js/domain/page1.js');
    const { validateCrew } = await import('/js/domain/roster.js');
    const { monthBytes, updateRemarks } = await import('/js/core/actions.js');
    const { canRestore } = await import('/js/core/history.js');
    const { input } = boot;
    const schedules = fixtures.schedules.map(([text]) => parsePage1Schedule(text, input).canonical ?? null);
    const identifiers = fixtures.identifiers.map(([key, a, b]) => {
      const [first, second] = state.data.crew;
      return !validateCrew({...second, [key]: b}, {crew: [{...first, [key]: a}]}, input);
    });
    const person = crew(), previous = person.remarks, version = state.editVersion;
    const limit = input.maxMonthBytes, alert = window.alert;
    let warning;
    try {
      input.maxMonthBytes = monthBytes(state.data);
      window.alert = message => { warning = message; };
      const accepted = updateRemarks(person, {...previous, 1: (previous[1] || '') + '新'});
      return { schedules, identifiers, warning, unchanged: !accepted && previous === person.remarks &&
        version === state.editVersion && !canRestore(person, 'undo') };
    } finally {
      input.maxMonthBytes = limit;
      window.alert = alert;
    }
  }, cases);
  assert.deepEqual(contract.schedules, cases.schedules.map(row => row[1]));
  assert.deepEqual(contract.identifiers, cases.identifiers.map(row => row[3]));
  assert.match(contract.warning, /容量/);
  assert(contract.unchanged);
  console.log('PASS shared input validation and capacity guard before edit/history');
  await roster.nth(4).click();
  const selectedName = await p.textContent('#crew-name');
  assert.equal(await roster.count(), 14);
  await shot('02-jo-selected');
  await roster.nth(2).press('Enter');
  assert(await roster.nth(2).evaluate(el => el === document.activeElement));
  await shot('01-overview');
  await roster.nth(4).click();
  await p.click('#more summary');
  assert.equal(await p.locator('#x-palette, [data-brush="B"]').count(), 0);
  assert.equal(await p.locator('.toolbar .brush-btn').count(), 3);
  assert.match(await p.textContent('.toolbar [data-action="0"]'), /B休息/);
  assert.equal(await p.locator('td.cell.x').first().evaluate(c => getComputedStyle(c).color), 'rgb(0, 0, 204)');
  await p.click('#btn-rules');
  assert.match(await p.textContent('#rules-body'), /MLC-003.*空白计为休息/s);
  await shot('03-rules');
  await p.keyboard.press('Escape');
  await more('#btn-page1');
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
  const exportReq = p.waitForRequest(r => r.url().endsWith('/api/export'));
  const finalCheck = p.waitForRequest(r => r.url().endsWith('/api/analyze'));
  await p.click('#btn-export');
  assert.equal((await finalCheck).headers()['x-om35-check'], 'full');
  assert.equal((await exportReq).postDataJSON().xPalette, undefined);
  const file = await download;
  assert.match(file.suggestedFilename(), /2026-11.*\.xlsx$/);
  assert.equal(await file.failure(), null);
  await p.waitForSelector('#toast.show.ok');
  await shot('05-exported');
  if (process.env.OM35_EXPORT_CHECKS) {
    await file.saveAs(path.join(process.env.OM35_EXPORT_CHECKS, 'OM35-DEMO-XLSX-color.xlsx'));
  }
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
  await p.mouse.up();
  assert.equal(await p.locator('td[data-selected]').count(), 13);
  assert.equal(await row(1), original);
  await p.waitForTimeout(320);
  assert.equal(checks, initialChecks);
  await p.keyboard.press('v');
  await ready();
  assert.equal(checks, initialChecks + 1);
  const painted = 'V'.repeat(13) + original.slice(13);
  assert.equal(await row(1), painted);
  assert.equal(await row(2), second);
  assert(await originalButton.evaluate(el => el.isConnected));
  assert(await originalCell.evaluate(el => el.isConnected));
  await p.keyboard.press('Control+z');
  assert.equal(await row(1), original);
  await checkHours(1);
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
  await checkHours(1);
  assert(await p.isDisabled('#btn-redo'));
  assert.equal(await p.getAttribute('td:focus', 'data-slot'), '1');
  await p.keyboard.press('Escape');
  assert(await p.locator('#btn-remarks:focus').count());
  await p.click('#btn-undo');
  await ready();
  assert.equal(await row(1), original);
  console.log('PASS fast edge drag, one check per operation, undo/redo, keyboard, stable DOM');

  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.setViewportSize({ width: 800, height: 700 });
  await p.click('#crew-violation-chip');
  assert.equal(await p.locator('.timeline').count(), 2);
  await p.selectOption('#reasons-rule-filter','R4');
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
  assert.equal(await p.textContent('#crew-name'), selectedName);
  await more('#btn-page1');
  confirm();
  await p.click('#page1-fill');
  await p.click('#page1-confirm-fill');
  await ready();
  const templateDay = await row(1);
  assert.match(templateDay, /^[VX0]+$/);
  assert([...original].every((ch,i) => ch !== 'X' || templateDay[i] === 'X'));
  await p.click('#btn-undo');
  assert.equal(await row(1), original);
  confirm();
  await p.click('#more summary');
  await p.click('#btn-clear');
  await p.waitForFunction(() => [...document.querySelectorAll('td.cell')].every(td => !td.textContent));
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
  assert.match(await p.textContent('#crew-stats'), /672.0h/);
  assert.equal(await p.locator('.unfilled, #confirm-rest').count(), 0);
  await first.click();
  await p.keyboard.press('v');
  await first.click();
  await p.keyboard.press('Delete');
  assert.equal(await row(1), '0'.repeat(48));
  await p.keyboard.press('Control+z');
  assert.equal((await row(1))[0], 'V');
  await p.keyboard.press('b');
  await p.keyboard.press('x');
  await ready();
  assert.equal(await row(1), '0X' + '0'.repeat(46));
  await checkHours(1);
  assert.equal(await dayRow(1).locator('.daily-overtime').textContent(), '0.5');
  assert.match(await p.textContent('#crew-stats'), /671.5h/);
  await p.click('#btn-remarks');
  await p.click('#add-event');
  await p.selectOption('[name=startSlot]', '1');
  await p.selectOption('[name=endSlot]', '2');
  await p.fill('[name=detail]', 'Night call');
  await p.fill('[name=restStart]', '2026-02-01T01:00');
  await p.click('#remarks-form button[type=submit]');
  assert.match(await p.textContent('#event-error'), /成对/);
  await p.fill('[name=restEnd]', '2026-02-01T02:30');
  await p.click('#remarks-form button[type=submit]');
  assert.match(await p.textContent('[data-remark-day="1"]'), /Night call/);
  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await p.reload();
  await ready();
  assert.equal(await row(1), '0X' + '0'.repeat(46));
  await p.click('#crew-violation-chip');
  assert.doesNotMatch(await p.textContent('body'), /资料待核实|短休/);
  assert.match(await p.textContent('#crew-violation-chip'), /未检出违规/);
  assert.equal(await p.locator('#reasons-rule-filter option').count(), 6);
  assert.match(await p.textContent('[data-remark-day="1"]'), /Night call/);
  await p.click('#review-close');
  await p.click('[data-remark-day="1"]');
  assert.equal(await p.inputValue('.remark-editor'),'');
  await p.fill('.remark-editor','值班备注');
  await p.click('td.cell[data-day="2"][data-slot="1"]');
  assert.match(await p.textContent('[data-remark-day="1"]'),/值班备注.*Night call/);
  assert.equal(await row(1), '0X' + '0'.repeat(46));
  await p.click('#btn-remarks');
  assert.equal(await p.inputValue('#remarks-list [data-day="1"]'),'值班备注');
  assert.equal(await p.inputValue('[name=detail]'), 'Night call');
  assert.equal(await p.inputValue('[name=restEnd]'), '2026-02-01T02:30');
  await p.keyboard.press('Escape');
  console.log('PASS blank rest, Delete, B for rest, event and compensation persistence');
  confirm();
  await p.selectOption('#month', '11');
  await p.waitForFunction(() => document.querySelector('#month').value === '11');
  await ready();
  assert.equal(await row(1), original);
  assert.equal(await p.locator('#btn-focus').count(), 0);
  await p.click('#btn-collapse');
  await p.waitForFunction(() => document.querySelector('aside').offsetWidth === 96);
  assert(await roster.first().isVisible());
  assert(!await roster.first().locator('.r-name').isVisible());
  assert(await roster.first().locator('.roster-avatar').isVisible());
  assert(await roster.first().locator('.roster-badge').isVisible());
  assert.match(await p.innerText('.summary-short'), /项\n.*人/);
  await shot('folded-roster');
  await p.click('#btn-collapse');
  await p.waitForSelector('.r-name');
  const noteChecks = checks;
  await p.click('[data-remark-day="30"]');
  assert.equal(await p.locator('#remarks-dialog[open]').count(),0);
  const longRemark = '抵港 <AB> & ' + '装卸作业'.repeat(45);
  await p.fill('.remark-editor', longRemark);
  await p.keyboard.press('Enter');
  await p.click('[data-remark-day="1"]');
  await p.fill('.remark-editor','TEST REMARK');
  await p.keyboard.press('Enter');
  assert.equal(checks, noteChecks);
  assert(await p.isEnabled('#btn-export'));
  assert.equal(await p.getAttribute('.remark-editor:focus','aria-label'),'2 日备注');
  const oldNote = await p.inputValue('.remark-editor');
  await p.fill('.remark-editor','DISCARD');
  await p.keyboard.press('Escape');
  assert.equal(await p.textContent('[data-remark-day="2"]'),oldNote);
  await p.keyboard.press('Control+z');
  assert.notEqual(await p.textContent('[data-remark-day="1"]'),'TEST REMARK');
  await p.keyboard.press('Control+y');
  assert.equal(await p.getAttribute('[data-remark-day="30"]', 'title'), longRemark);
  assert.equal(await p.textContent('[data-remark-day="30"]'), longRemark);
  assert.equal(await p.textContent('[data-remark-day="1"]'), 'TEST REMARK');
  await roster.first().click();
  assert.notEqual(await p.textContent('[data-remark-day="1"]'), 'TEST REMARK');
  await roster.nth(4).click();
  assert.equal(await p.textContent('[data-remark-day="1"]'), 'TEST REMARK');
  await more('#btn-bars');
  await more('#btn-night');
  await p.setViewportSize({width: 1366, height: 864});
  await more('#btn-compact');
  await p.click('.vessel summary');
  await p.fill('#ship-name', 'TEST VESSEL');
  await p.click('#ship-done');
  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await p.reload();
  await ready();
  assert.equal(await p.textContent('#ship-label'), 'TEST VESSEL');
  assert.equal(await p.textContent('[data-remark-day="1"]'), 'TEST REMARK');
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

  // The active period must drive the grid and prefill even after reload.
  await roster.nth(7).click();
  assert.equal(await p.locator('.day-row.inactive').count(), 13);
  await p.click('#btn-edit');
  await p.selectOption('#f-startDay','17');
  await p.selectOption('#f-startSlot','25');
  await p.selectOption('#f-endSlot','24');
  await p.click('#crew-form button[type=submit]');
  assert.match(await p.textContent('#crew-error'), /晚于/);
  await p.selectOption('#f-endSlot','38');
  assert.equal(await p.locator('#f-crewId').count(),0);
  await p.click('#crew-form button[type=submit]');
  await ready();
  assert.equal(await p.locator('td.cell').count(),13);
  assert.equal(await p.locator('[data-remark-day]').count(),1);
  assert.equal(await dayRow(1).locator('.daily-overtime').textContent(), '—');
  // Guarantee a nonempty target.
  await first.focus();
  await p.keyboard.press('X');
  await checkHours(17);
  await ready();
  await more('#btn-page1');
  confirm();
  await p.click('#page1-fill');
  await p.click('#page1-confirm-fill');
  await ready();
  await p.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存'));
  await p.reload();
  await ready();
  assert.equal(await p.locator('td.cell').count(),13);
  assert.equal(await p.locator('.inactive-slot').count(),35);
  await p.click('#btn-edit');
  assert.equal(await p.evaluate(async () => (await import('/js/core/store.js')).crew().crewId),'TEST-ID-8');
  await p.keyboard.press('Escape');
  console.log('PASS partial-day validation, prefill and restored service range');

  // Earlier we cleared the roster. Create a 16-hour overnight shift explicitly.
  await roster.nth(3).click();
  await p.locator('td.cell[data-day="30"][data-slot="40"]').focus();
  for (let i = 0; i < 8; i++) await p.keyboard.press('v');
  await ready();
  assert.equal((await row(30)).slice(-8),'VVVVVVVV');
  confirm();
  await p.selectOption('#month','12');
  await p.waitForFunction(() => document.querySelector('#month').value === '12');
  await ready();
  await first.focus();
  for (let i = 0; i < 24; i++) await p.keyboard.press('v');
  await ready();
  assert.equal((await row(1)).slice(0,24),'V'.repeat(24));
  assert.match(await p.textContent('#crew-sheet'), /已接上月/);
  await p.click('#crew-violation-chip');
  await p.selectOption('#reasons-rule-filter','R5');
  assert.match(await p.textContent('.reason-card'), /11-30 20:00.*12-01 12:00.*16.0h/);
  await p.locator('.reason-card').first().press('Enter');
  assert.equal(await p.locator('.window-cell').count(), 24);
  await p.click('#review-close');
  confirm();
  await p.selectOption('#month','11');
  await p.waitForFunction(() => document.querySelector('#month').value === '11');
  await ready();
  await roster.nth(3).click();
  await p.click('#crew-violation-chip');
  await p.selectOption('#reasons-rule-filter','R5');
  assert.match(await p.textContent('.reason-card'), /11-30 20:00.*12-01 12:00.*16.0h/);
  await p.locator('.reason-card').first().press('Enter');
  assert.equal(await p.locator('.window-cell').count(), 8);
  console.log('PASS cross-month saved drafts, both sides and clipped highlights');

  await p.route('**/api/draft',isolated);
  // CSS viewport sizes include 1920x1080 at 125% and 150%, and small displays.
  for (const [width, height, minimum] of [[1920,1080,30],[1920,920,30],[1536,864,17],[1440,1000,22],
    [1366,768,24],[1280,720,21],[1093,614,17],[1024,768,24],[900,700,0],[390,844,0]]) {
    await p.setViewportSize({ width, height });
    await p.goto(base);
    await ready();
    if (width === 390) await shot('phone-roster');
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
    if (width === 1920) {
      assert(await p.evaluate(() => {
        const rect = sel => document.querySelector(sel).getBoundingClientRect();
        return rect('td.cell[data-slot="47"]').right <= rect('td.daily-total').left + 1 &&
          rect('td.daily-remark').width >= 220 && rect('td.daily-remark').right <= innerWidth &&
          rect('td.daily-overtime').right <= rect('td.daily-remark').left + 1;
      }));
      if (height === 920) {
        // Exercise real editing in the isolated fixture, including a full month.
        await roster.nth(2).click();
        await p.click('#btn-remarks');
        await p.click('#remarks-clear-btn');
        const notes = ['AT SEA', 'ARRIVAL', 'IN PORT', 'DEPARTURE', 'AT SEA', 'FIRE DRILL', 'AT SEA'];
        for (const [i, note] of notes.entries()) {
          await p.fill('#remarks-list input[data-day="' + (i+1) + '"]', note);
        }
        await p.click('#remarks-form button[type=submit]');
        await ready();
        await p.waitForSelector('#toast.show', { state: 'hidden' });
        await shot('desktop-1080p');
        await p.click('td.cell[data-day="3"][data-slot="24"]');
        await p.click('td.cell[data-day="8"][data-slot="31"]',{modifiers:['Shift']});
        await p.keyboard.press('Control+c');
        await p.click('td.cell[data-day="13"][data-slot="10"]');
        await p.click('td.cell[data-day="18"][data-slot="17"]',{modifiers:['Shift']});
        await p.waitForSelector('#toast.show',{state:'hidden'});
        await shot('copy');
        await p.keyboard.press('Escape');
        await p.click('[data-remark-day="8"]');
        await p.fill('.remark-editor','CARGO WATCH');
        await shot('inline');
        await p.keyboard.press('Escape');
        await p.click('td.cell[data-day="2"][data-slot="12"]');
        await p.click('td.cell[data-day="10"][data-slot="19"]',{modifiers:['Shift']});
        await p.click('td.cell[data-day="7"][data-slot="18"]',{button:'right'});
        await p.hover('#grid-menu [data-panel="fill"]');
        if (process.env.OM35_SCREENSHOTS) await p.screenshot({path:path.join(process.env.OM35_SCREENSHOTS,'selection.png')});
        await p.keyboard.press('Escape');
        await p.keyboard.press('Escape');
        confirm();
        await p.selectOption('#month', '12');
        await p.waitForSelector('tr.day-row[data-day="31"]');
        await ready();
        assert.equal(await p.textContent('[data-remark-day="1"]'), '');
        assert(await p.evaluate(() => {
          const grid = document.querySelector('#grid-scroll');
          return grid.scrollHeight <= grid.clientHeight && grid.scrollWidth <= grid.clientWidth;
        }));
      }
    }
    if (width === 390) {
      await first.focus();
      await p.keyboard.press('End');
      assert(await p.evaluate(() => document.activeElement.getBoundingClientRect().right <=
        document.querySelector('th.daily-total').getBoundingClientRect().left + 1));
    }
    if ([1366, 1024].includes(width)) await shot('desktop-' + width);
  }
  // Exercise the maximum roster with an isolated sample; analysis and export
  // still use the real Python service, including the full workbook template.
  sample.crew = Array.from({length:80}, (_,i) => ({
    ...sample.crew[0], name:'TEST ' + (i+1), sheet:'W' + (i+1)
  }));
  await p.setViewportSize({ width: 1093, height: 614 });
  await p.goto(base);
  await ready();
  assert(await p.isDisabled('#btn-add-crew'));
  await roster.last().click();
  assert.equal(await p.textContent('#crew-name'), 'TEST 80');
  const before = await row(1);
  const initialY = (await first.boundingBox()).y;
  await first.click();
  await p.click(before[0] === 'X' ? '.toolbar .brush-v' : '.toolbar .brush-x');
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
  await p.unroute('**/api/draft',isolated);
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
    'from app import server; server.LOG_PATH=server.DRAFT_PATH.parent.parent / "app.log"; s=server.ThreadingHTTPServer((server.HOST,0),server.Handler); print(s.server_port); s.serve_forever()'],
    { env: { ...process.env, LOCALAPPDATA: temp }, cwd: process.env.OM35_ROOT || path.resolve(__dirname, '..'), stdio: ['ignore','pipe','inherit'] });
  let browser;
  try {
    const [data] = await once(server.stdout, 'data');
    const port = Number(data);
    assert(port > 0);
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const base = 'http://127.0.0.1:' + port;
    if (!process.env.OM35_RECOVERY_ONLY && !process.argv.includes('--recovery')) await run(browser, base);
    if (!process.env.OM35_SCHEDULE_ONLY && !process.env.OM35_MENU_ONLY && !process.env.OM35_WORKSPACE_ONLY && !process.env.OM35_RANGE_ONLY) {
      await require('./recovery.cjs')(browser, base, temp);
      await require('./fleet.cjs')(browser, base, temp);
    }
  } finally {
    server.kill();
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
