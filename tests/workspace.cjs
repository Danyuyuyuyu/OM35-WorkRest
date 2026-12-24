// Exercise the desktop inspector against the same server and sample as normal editing.
const assert = require('node:assert/strict');

module.exports = async function testWorkspace({p, base, ready, row, shot, roster, more}) {
  await p.setViewportSize({width:1920,height:920});
  await p.goto(base + '/?demo=1');
  await ready();
  await p.click('#btn-collapse');
  await p.reload();
  await ready();
  assert.equal(await p.getAttribute('#btn-collapse','aria-expanded'), 'false');
  await roster.nth(3).click();
  assert.equal(await p.getAttribute('.roster-item.active','data-index'), '3');
  await p.click('#summary-pill');
  assert.equal(await p.locator('.reason-card').count(), 10);
  await p.click('#review-close');
  await p.click('#btn-collapse');
  await p.waitForFunction(() => document.querySelector('aside').offsetWidth === document.querySelector('.brand').offsetWidth);
  await roster.nth(10).click();
  const cell = (d,s) => p.locator('td.cell[data-day="'+d+'"][data-slot="'+s+'"]');
  const selected = () => p.locator('td[data-selected]').count();
  const initial = await row(11);
  const bounds = await cell(11,26).boundingBox();
  assert.equal(await p.getAttribute('#btn-bars','aria-pressed'), 'true');
  assert.equal(await cell(11,18).getAttribute('data-bar'), null);
  assert.equal(await cell(11,20).getAttribute('data-bar'), 'V · 4h');
  await cell(11,26).click();
  await cell(11,31).click({modifiers:['Shift']});
  assert.equal(await selected(),6);
  assert.equal(await p.locator('#range-strip .inside').count(),6);
  assert.equal(await p.textContent('#range-time'),'13:00 – 16:00');
  assert.equal(await p.textContent('#range-duration'),'3 h');
  assert.match(await p.textContent('#day-stats'),/6\.5.*0\.0.*17\.5/);
  await shot('studio-entry');
  await more('#btn-bars');
  await p.waitForTimeout(230);
  assert.equal(await selected(),6);
  assert.deepEqual(await cell(11,26).boundingBox(),bounds);
  await more('#btn-bars');
  await p.click('.toolbar .brush-x');
  await ready();
  assert.equal((await row(11)).slice(26,32),'XXXXXX');
  assert.equal(await cell(11,29).getAttribute('data-bar'),'X · 3h');
  assert.match(await p.textContent('#day-stats'),/9\.5.*3\.0.*14\.5/);
  await p.click('#btn-undo');
  await ready();
  assert.equal(await row(11),initial);
  assert.equal(await cell(11,29).getAttribute('data-bar'),null);

  await p.click('#mode-review');
  assert.equal(await p.getAttribute('#mode-review','aria-pressed'),'true');
  assert.equal(await p.locator('.window-cell').count(),48);
  assert.equal(await p.locator('.window-start').count(),2);
  assert.deepEqual(await cell(11,26).boundingBox(),bounds);
  assert.match(await p.textContent('#reason-detail'), /8\.5 h.*10 h/s);
  await p.click('[data-rest="1"]');
  assert.equal(await p.locator('.rest-focus').count(),11);
  assert.equal(await p.locator('.detail-track .rest-hit').count(),1);
  await shot('studio-review');
  await p.click('#reason-next');
  assert.equal(await p.textContent('#reason-index'),'2 / 3');
  assert.match(await p.textContent('#reason-detail'),/R4/);
  assert.equal(await p.locator('.rest-focus').count(),0);
  await p.click('#reason-next');
  assert.equal(await p.getAttribute('td:focus','data-day'),'27');
  await p.click('#mode-entry');
  assert.equal(await p.locator('.window-cell').count(),0);
  assert.equal(await selected(),6);
  assert.equal(await p.getAttribute('td:focus','data-day'),'11');
  await p.click('#summary-pill');
  assert.equal(await p.locator('.reason-card').count(),10);
  await p.click('#reason-prev');
  assert.equal(await p.getAttribute('.roster-item.active','data-index'),'7');
  assert.equal(await p.textContent('#reason-index'),'6 / 10');
  await p.click('#review-close');
  assert.equal(await selected(),0);

  await roster.nth(10).click();
  await p.click('#mode-review');
  await more('#btn-night');
  await shot('studio-night');
  await more('#btn-night');
  // A pending preview stays stationary, but cannot drive actions or export.
  const preview = await p.textContent('#reason-detail');
  const badges = await p.locator('.roster-badge').allTextContents();
  const chip = await p.textContent('#crew-violation-chip');
  const summary = await p.textContent('#summary-pill');
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await p.route('**/api/analyze', async route => { await gate; await route.continue(); }, {times:1});
  const incremental = p.waitForRequest(r => r.url().endsWith('/api/analyze'));
  await cell(5,4).click();
  await p.keyboard.press('Delete');
  assert.equal((await incremental).headers()['x-om35-check'], undefined);
  assert.equal(await p.locator('.window-cell').count(),0);
  assert.equal(await p.textContent('#reason-detail'),preview);
  assert(await p.locator('.review-scroll').evaluate(el => el.inert));
  assert(await p.isDisabled('#btn-export'));
  assert.equal(await p.locator('.roster-badge[aria-busy=true]').count(),1);
  assert.deepEqual(await p.locator('.roster-badge').allTextContents(), badges);
  assert.equal(await p.textContent('#crew-violation-chip'),chip);
  assert.equal(await p.textContent('#summary-pill'),summary);
  assert(await p.isDisabled('#reason-next'));
  await p.waitForSelector('#analysis-time.is-busy');
  assert.equal(((await p.innerText('body')).match(/正在检查|检查中/g) || []).length,1);
  resume();
  await ready();
  assert(!await p.locator('.review-scroll').evaluate(el => el.inert));
  await p.click('#mode-entry');
  p.once('dialog', d => d.accept());
  await p.selectOption('#month','12');
  await p.waitForSelector('.day-row[data-day="31"]');
  await ready();
  await cell(31,47).click();
  await p.keyboard.press('v');
  await ready();
  assert.equal(await p.textContent('#range-time'),'23:30 – 24:00');
  const lastBox = await cell(31,47).boundingBox();
  for (const mode of ['review','entry']) {
    await p.click('#mode-'+mode);
    assert.deepEqual(await cell(31,47).boundingBox(),lastBox);
    const overflow = await p.locator('#grid-scroll').evaluate(g => ({
      x:g.scrollWidth - g.clientWidth, y:g.scrollHeight - g.clientHeight
    }));
    assert.deepEqual(overflow, {x:0, y:0});
  }
  // A narrow grid scrolls to the notes column. Its editor stays inside the cell.
  await p.setViewportSize({width:390,height:844});
  await p.locator('[data-remark-day="31"]').click();
  assert(await p.locator('.remark-editor').evaluate(input =>
    input.offsetParent === input.closest('td') && input.clientWidth < 100));
  await p.keyboard.press('Escape');
  await p.evaluate(() => {
    localStorage.removeItem('om35-bars');
    localStorage.removeItem('om35-night');
  });
  await p.setViewportSize({width:1440,height:1000});
  console.log('PASS desktop inspector, time bars, selection, persistent review and analysis invalidation');
};
