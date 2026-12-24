const assert = require('node:assert/strict');

module.exports = async function testMenuLanguage({p,base,ready,row,shot,roster,more}) {
  const cell = (day,slot) => p.locator(`td.cell[data-day="${day}"][data-slot="${slot}"]`);
  const right = target => target.click({button:'right'});
  const key = k => p.keyboard.press(k);
  const menu = p.locator('#grid-menu');
  const submenu = p.locator('#grid-submenu');
  const language = code => '.language-switch input[value="' + code + '"]';
  const checkLanguage = async code => {
    assert.equal(await p.getAttribute('html','lang'),code);
    assert.equal(await p.locator('.language-switch input:checked').inputValue(),code);
    assert.deepEqual(await p.locator('.language-switch span').allTextContents(),['中文','English']);
  };
  const chooseLanguage = async code => {
    await more(language(code));
    await checkLanguage(code);
  };
  const snapshot = () => p.evaluate(async () => {
    const {state} = await import('/js/core/store.js');
    return JSON.stringify([state.data,state.selected,state.editVersion,state.analysisSeq,state.dirty]);
  });
  const inside = async locator => {
    const b = await locator.boundingBox();
    const {width,height} = p.viewportSize();
    assert(b && b.x >= 0 && b.y >= 0 && b.x+b.width <= width && b.y+b.height <= height, JSON.stringify(b));
  };
  await p.setViewportSize({width:1920,height:920});
  await p.goto(base + '/?demo=1');
  await ready();
  const status = p.locator('#service-status');
  const waitStatus = text => p.waitForFunction(value =>
    document.querySelector('#service-status').textContent === value, text);
  await waitStatus('已连接');
  await roster.nth(10).click();
  const original = await row(11);
  await cell(11,26).click();
  await cell(11,31).click({modifiers:['Shift']});
  const trigger = p.locator('#more summary');
  await trigger.click();
  await checkLanguage('zh-CN');
  await shot('more-zh');
  const popupFits = () => p.locator('#more .pop').evaluate(el =>
    el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight);
  assert(await popupFits());
  await inside(p.locator('#btn-clear'));
  await key('ArrowDown');
  assert(await p.locator('#btn-page1').evaluate(b => b === document.activeElement));
  await key('ArrowDown');
  await key('ArrowDown');
  await key('ArrowDown');
  assert(await p.locator(language('zh-CN')).evaluate(el => el === document.activeElement));
  await key('ArrowRight');
  await checkLanguage('en');
  await key('ArrowLeft');
  await checkLanguage('zh-CN');
  const selectedCell = await cell(11,26).elementHandle();
  await p.click(language('zh-CN'));
  assert(await selectedCell.evaluate(td => td.isConnected), 'Re-selecting current language rebuilt the grid');
  await key('ArrowDown');
  assert(await p.locator('#btn-night').evaluate(el => el === document.activeElement));
  await p.click('#btn-night');
  await p.click('#btn-compact');
  assert(await p.isVisible('#more .pop'));
  await p.click('#btn-compact');
  await p.evaluate(() => localStorage.removeItem('om35-compact'));
  await p.click('#btn-night');
  await key('Escape');
  assert(await trigger.evaluate(el => el === document.activeElement));
  assert.equal(await p.locator('td[data-selected]').count(),6);
  // The connection badge must reflect this OM 35 instance, even with internet access.
  const beforeHealth = await snapshot();
  await p.route('**/api/health', route => route.abort(), {times:1});
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitStatus('连接中断');
  assert.match(await status.getAttribute('title'),/保留当前页面/);
  await p.waitForSelector('#offline-dialog[open]');
  await p.click('#offline-dismiss');
  assert(!(await p.isVisible('#offline-dialog')));
  await trigger.click();
  await p.click(language('en'));
  await checkLanguage('en');
  assert.equal(await status.textContent(),'Disconnected');
  assert.doesNotMatch(await p.innerText('#more .pop'), /[夜间紧凑规则]/);
  assert(await popupFits());
  await shot('more-en');
  await p.click(language('zh-CN'));
  await checkLanguage('zh-CN');
  await key('Escape');
  await waitStatus('已连接');
  assert.equal(await snapshot(),beforeHealth);
  assert.equal(await p.locator('td[data-selected]').count(),6);
  console.log('PASS more actions, display settings, disconnected and automatic recovery');
  await menu.evaluate(el => {
    el.addEventListener('transitionrun', e => {
      if (e.target === el && e.propertyName === 'opacity') el.dataset.faded = 'yes';
    });
  });
  await right(cell(11,28));
  assert.equal(await p.textContent('#menu-duration'),'3.0 h');
  assert.match(await p.textContent('#menu-range'),/11 日.*13:00–16:00/);
  assert.equal(await menu.locator('.brush-btn').count(),3);
  await menu.locator('[data-panel=fill]').hover();
  assert(await submenu.evaluate(el => el.hidden));
  await submenu.waitFor();
  await inside(submenu);
  await shot('menu-zh');
  assert.equal(await menu.getAttribute('data-faded'),'yes');
  const box = await menu.boundingBox(), start = await cell(11,26).boundingBox(), end = await cell(11,31).boundingBox();
  assert(box.y >= start.y+start.height || box.y+box.height <= start.y ||
    box.x >= end.x+end.width || box.x+box.width <= start.x);
  await key('Escape');
  const data = await snapshot();
  await chooseLanguage('en');
  assert.equal(await snapshot(), data);
  await checkLanguage('en');
  assert.equal(await p.textContent('#mode-entry'),'Entry');
  assert.equal(await p.locator('td[data-selected]').count(),6);
  await key('Shift+F10');
  await menu.waitFor();
  assert.equal(await p.textContent('#menu-range'),'Day 11 · 13:00–16:00');
  assert.match(await menu.innerText(),/Cut.*Copy.*Paste.*Quick fill.*Quick notes/s);
  await menu.locator('[data-panel=notes]').focus();
  await key('ArrowRight');
  assert(await submenu.locator('button:visible').first().evaluate(b => b === document.activeElement));
  await shot('menu-en');
  await key('ArrowLeft');
  assert(await menu.locator('[data-panel=notes]').evaluate(b => b === document.activeElement));
  await menu.locator('[data-action=X]').click();
  await ready();
  assert.equal((await row(11)).slice(26,32),'XXXXXX');
  await chooseLanguage('zh-CN');
  await key('Control+z');
  await ready();
  assert.equal(await row(11),original);
  await cell(11,28).click({modifiers:['Control']});
  await right(cell(11,28));
  assert.equal(await p.textContent('#menu-duration'),'3.0 h');
  assert.match(await p.textContent('#menu-range'),/2 个区域.*6 格/);
  for (const action of ['copy','cut']) {
    const button = menu.locator('[data-action='+action+']');
    assert(await button.isDisabled());
    assert.match(await button.getAttribute('title'),/矩形/);
  }
  await key('Escape');
  await p.click('#mode-review');
  await p.click('#reason-next');
  const index = await p.textContent('#reason-index');
  await p.locator('[data-rest]:enabled').first().click();
  const count = await p.locator('.rest-focus').count();
  assert(count > 0);
  await p.click('.reason-more summary');
  await chooseLanguage('en');
  assert.equal(await p.textContent('#reason-index'),index);
  assert.equal(await p.locator('.rest-focus').count(),count);
  assert.equal(await p.locator('.reason-more[open]').count(),1);
  assert.match(await p.innerText('#reason-detail'),/R4.*Longest rest/s);
  assert.doesNotMatch(await p.innerText('#reason-detail'),/\p{Script=Han}/u);
  await shot('review-en');
  await p.click('#mode-entry');
  await p.reload();
  await ready();
  await checkLanguage('en');
  for (const [open,selector] of [['#btn-page1','#page1-dialog'],['#btn-edit','#crew-dialog'],
    ['#btn-remarks','#remarks-dialog'],['#btn-rules','#rules-dialog']]) {
    if (open === '#btn-rules' || open === '#btn-page1') await p.click('#more summary');
    await p.click(open);
    if (open === '#btn-remarks') await p.click('#add-event');
    if (open === '#btn-page1') {
      await shot('schedule-en');
      assert(await p.locator('.page1-table thead th').evaluateAll(cells =>
        cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)));
    }
    assert.doesNotMatch(await p.innerText(selector),/\p{Script=Han}/u);
    if (open === '#btn-remarks') p.once('dialog', d => d.accept());
    await key('Escape');
  }
  await more('#btn-night');
  await trigger.click();
  await shot('more-night');
  await key('Escape');
  await right(cell(30,47));
  await menu.locator('[data-panel=notes]').hover();
  await submenu.waitFor();
  await inside(menu);
  await inside(submenu);
  await shot('menu-night');
  const target = await cell(30,47).boundingBox();
  for (const popup of [menu,submenu]) {
    const b = await popup.boundingBox();
    assert(b.x+b.width <= target.x || b.x >= target.x+target.width ||
      b.y+b.height <= target.y || b.y >= target.y+target.height, 'Last slot obscured');
  }
  await key('Escape');
  await right(p.locator('[data-select-day="15"]'));
  assert.match(await p.textContent('#menu-range'), /Day 15.*48 cells/);
  assert.equal(await p.textContent('#menu-duration'),'24.0 h');
  await key('Escape');
  await more('#btn-night');
  for (const width of [1920,1440,1366,1200,1093,1024,960,900,768,390]) {
    await p.setViewportSize({width,height:920});
    const sizes = await p.evaluate(() => {
      const extra = s => {
        const el = document.querySelector(s);
        return el.scrollWidth - el.clientWidth;
      };
      return [extra('.topbar'), extra('#grid-scroll'), extra('#entry-panel'),extra('.toolbar')];
    });
    if ([1440,1024,390].includes(width)) {
      await trigger.click();
      assert(await popupFits());
      await inside(p.locator('#more .pop'));
      await inside(status);
      await key('Escape');
    }
    console.log('EN',width,sizes);
    assert.equal(sizes[0],0);
    if (width >= 1024) assert.deepEqual(sizes.slice(1),[0,0,0]);
  }
  await p.setViewportSize({width:1920,height:920});
  await p.emulateMedia({reducedMotion:'reduce'});
  await trigger.click();
  assert.equal(await p.locator('.language-switch').evaluate(el =>
    getComputedStyle(el,'::before').transitionDuration),'0s');
  await key('Escape');
  await cell(1,0).click();
  await right(cell(1,0));
  assert.equal(await menu.evaluate(el => getComputedStyle(el).transitionDuration),'0s');
  await key('Escape');
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.click('[data-remark-day="8"]');
  await p.fill('.remark-editor','工作');
  await key('Enter');
  await key('Escape');
  await ready();
  await chooseLanguage('zh-CN');
  assert.equal(await p.textContent('[data-remark-day="8"]'),'工作');
  await chooseLanguage('en');
  assert.equal(await p.textContent('[data-remark-day="8"]'),'工作');
  await chooseLanguage('zh-CN');
  await p.reload();
  await ready();
  await checkLanguage('zh-CN');
  console.log('PASS menu placement, clipboard guards, bilingual entry, review, dialogs and persistence');
};
