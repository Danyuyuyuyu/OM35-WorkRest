const assert = require('node:assert/strict');

module.exports = async function testSchedule({p,base,ready,more,shot,row}) {
  await p.setViewportSize({width:1440,height:920});
  await p.goto(base + '/?demo=1');
  await ready();
  const before = await row(1);
  const open = () => more('#btn-page1');
  const input = (r,col='sea') => p.locator('.p1-input[data-row="'+r+'"][data-col="'+col+'"]');
  const key = k => p.keyboard.press(k);
  const paste = (cell,text) => cell.evaluate((el,value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },text);
  const answer = yes => p.once('dialog', d => yes ? d.accept() : d.dismiss());

  await open();
  assert.equal(await p.innerText('#page1-title'),'排班设置');
  assert.equal(await p.locator('.p1-input').count(),40);
  await shot('schedule');
  assert(await p.locator('#page1-table-wrap').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  // Full HD at 100%, including space used by the browser and Windows taskbar.
  for (const height of [1080, 965, 920, 900]) {
    await p.setViewportSize({width:1920, height});
    assert(await p.evaluate(() => {
      const wrap = document.querySelector('#page1-table-wrap');
      const last = document.querySelector('#page1-rows tr:last-child').getBoundingClientRect();
      const save = document.querySelector('#page1-save').getBoundingClientRect();
      return devicePixelRatio === 1 && visualViewport.scale === 1 &&
        wrap.scrollWidth === wrap.clientWidth && wrap.scrollHeight <= wrap.clientHeight + 1 &&
        last.bottom <= save.top && save.bottom <= innerHeight &&
        [...document.querySelectorAll('.p1-input')].every(el =>
          el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).fontSize) >= 14);
    }), 'Full HD schedule must fit at height ' + height);
    if (height === 1080 || height === 920) await shot('schedule-1920x' + height);
  }
  await p.setViewportSize({width:1920, height:920});
  await p.click('#page1-help');
  assert(await p.isVisible('#page1-tips'));
  await key('Escape');
  assert(!await p.isVisible('#page1-tips'));
  assert(await p.isVisible('#page1-dialog'));
  await input(0).click();
  await p.keyboard.type('8-12 13-17');
  await key('Enter');
  assert.equal(await input(0).inputValue(),'0800-1200 1300-1700');
  assert(await input(1).evaluate(el => document.activeElement === el && el.selectionEnd === el.value.length));
  await key('Control+d');
  assert.equal(await input(1).inputValue(),await input(0).inputValue());
  await key('Shift+Enter');
  await key('Tab');
  assert(await input(0,'port').evaluate(el => document.activeElement === el));
  await p.keyboard.type('22-6');
  await key('Enter');
  assert.equal(await input(0,'port').inputValue(),'2200-0600');
  await input(1,'port').fill('0815-17');
  assert(!await p.isVisible('#page1-error'));
  await key('Enter');
  assert(await p.isVisible('#page1-error'));
  await p.click('#page1-save');
  assert(await input(1,'port').evaluate(el => document.activeElement === el));
  await input(1,'port').fill('08001200');
  await key('Enter');
  assert.equal(await input(1,'port').inputValue(),'0800-1200');
  assert(!await p.isVisible('#page1-error'));

  await input(0).click();
  await paste(input(0),'830-1130\t8-14\r\n22-6\t09001500\r\n');
  assert.equal(await input(0).inputValue(),'0830-1130');
  assert.equal(await input(1,'port').inputValue(),'0900-1500');
  assert.equal(await p.locator('#page1-rows tr').first().locator('.p1-hours').first().innerText(),'3 / 21');
  await paste(input(0),'1-5\t8-12\n6-7\t9-26');
  assert.equal(await input(0).inputValue(),'0830-1130');
  assert.match(await p.innerText('#page1-error'),/未粘贴/);
  await paste(input(19),'1-5\n6-7');
  assert.match(await p.innerText('#page1-error'),/超出/);
  await p.click('[data-copy-row="0"]');
  assert.equal(await input(0,'port').inputValue(),'0830-1130');
  answer(false);
  await p.click('[data-copy-col=sea]');
  assert.equal(await input(1,'port').inputValue(),'0900-1500');
  answer(true);
  await p.click('[data-copy-col=port]');
  assert.equal(await input(1).inputValue(),'0900-1500');
  await p.click('#page1-fill');
  await p.click('#page1-prefill label:has([value=port])');
  await p.click('#page1-prefill label:has([value=all])');
  assert.match(await p.innerText('#page1-target'), /匹配/);
  await shot('schedule-fill');
  answer(false);
  await p.click('#page1-confirm-fill');
  assert(await p.isVisible('#page1-prefill'));
  await p.click('#page1-cancel-fill');
  await p.click('#page1-save');
  await ready();
  assert.equal(await row(1),before);
  await open();
  assert.equal(await input(0).inputValue(),'0830-1130');
  await p.click('#page1-reset');
  assert.equal(await input(0).inputValue(),'0800-1200 1300-1700');
  answer(true);
  await key('Escape');
  await open();
  assert.equal(await input(0).inputValue(),'0830-1130');
  await key('Escape');
  await more('#btn-night');
  await p.setViewportSize({width:1093,height:614});
  await open();
  await shot('schedule-night');
  await p.setViewportSize({width:390,height:844});
  await p.click('#page1-fill');
  await shot('schedule-mobile');
  await key('Escape');
  await key('Escape');
  await more('#btn-night');
  await p.evaluate(() => localStorage.removeItem('om35-night'));
  await p.setViewportSize({width:1440,height:1000});
  console.log('PASS schedule keyboard, formatting, clipboard, copy, save, prefill controls and reset');
};
