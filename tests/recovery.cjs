const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Run only against the disposable LOCALAPPDATA created by frontend.cjs.
module.exports = async function recovery(browser, base, temp) {
  const page = await browser.newPage({ viewport:{width:1093,height:614} });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const ready = () => page.waitForSelector('#btn-export:enabled');
  const saved = () => page.waitForFunction(() => document.querySelector('#draft-status').textContent.startsWith('已保存 '));
  const confirm = text => page.once('dialog',d => d.accept(text));
  const menu = async id => {
    await page.click('#more summary');
    await page.click('#btn-' + id);
  };
  const rename = async text => {
    await page.click('.vessel summary');
    await page.fill('#ship-name',text);
    await page.keyboard.press('Control+s');
    await page.click('#ship-done');
  };
  const row = text => page.locator('.recovery-row').filter({hasText:text}).first();
  await page.goto(base);
  await page.waitForSelector('#empty-month:visible,#btn-export:enabled');
  if (await page.isVisible('#empty-month')) {
    await page.click('#empty-add');
    await page.fill('#f-name','TEST CREW');
    await page.click('#crew-form [type=submit]');
    await saved();
  }
  await ready();
  const attempts = [];
  let denyCheckpoint = false;
  await page.route('**/api/draft',async route => {
    const body = route.request().postDataJSON();
    if (denyCheckpoint && body.action === 'snapshot') {
      return route.fulfill({status:500,json:{error:'checkpoint test'}});
    }
    if (body.action === 'save') {
      attempts.push(body);
      if (attempts.length === 1) {
        await route.fetch();
        return route.abort();
      }
    }
    return route.continue();
  });
  await rename('FIRST VERSION');
  await page.waitForSelector('#draft-status.is-error');
  await saved();
  assert.deepEqual(attempts[0],attempts[1]);
  const first = page.locator('td.cell').first();
  await first.click();
  await page.keyboard.press('x');
  await saved();
  denyCheckpoint = true;
  const warning = new Promise(resolve => {
    page.once('dialog', async yes => {
      page.once('dialog', async alert => { await alert.accept(); resolve(alert.message()); });
      await yes.accept();
    });
  });
  await menu('clear');
  assert.match(await warning,/操作已取消/);
  assert.equal(await first.textContent(),'X');
  denyCheckpoint = false;
  confirm();
  await menu('clear');
  await page.waitForFunction(() => document.querySelector('td.cell').textContent === '');
  await saved();
  await menu('history');
  await row('清空工时前').locator('button').click();
  await page.waitForSelector('#recovery-preview:visible');
  confirm();
  await page.click('#recovery-preview .btn-primary');
  await page.waitForSelector('#recovery-dialog',{state:'hidden'});
  await ready();
  assert.equal(await first.textContent(),'X');
  await menu('history');
  confirm('First manual');
  await page.click('#recovery-create');
  await row('First manual').waitFor();
  await page.keyboard.press('Escape');
  await rename('SECOND VERSION');
  await saved();
  await menu('history');
  await row('First manual').locator('button').click();
  await page.waitForSelector('#recovery-preview:visible');
  assert.match(await page.textContent('#recovery-preview'),/SECOND VERSION.*FIRST VERSION/);
  const download = page.waitForEvent('download');
  await page.click('#recovery-preview button:last-child');
  assert.equal(await (await download).failure(),null);
  await page.waitForSelector('#recovery-dialog:not([aria-busy])');
  confirm();
  await page.click('#recovery-preview .btn-primary');
  await page.waitForSelector('#recovery-dialog',{state:'hidden'});
  await ready();
  assert.equal(await page.textContent('#ship-label'),'FIRST VERSION');
  await menu('history');
  await row('恢复前').waitFor();
  await page.keyboard.press('Escape');
  await menu('backups');
  await page.waitForSelector('#recovery-dialog:not([aria-busy])');
  await page.click('#recovery-create');
  await row('手动创建').waitFor();
  await page.keyboard.press('Escape');
  await rename('AFTER BACKUP');
  await saved();
  await menu('backups');
  confirm();
  await Promise.all([page.waitForNavigation(),row('手动创建').locator('button').first().click()]);
  await ready();
  assert.equal(await page.textContent('#ship-label'),'FIRST VERSION');
  await page.goto('about:blank');
  const file = path.join(temp,'OM35-WorkRest','drafts.sqlite3');
  fs.writeFileSync(file, 'damaged temporary test database'.repeat(8));
  await page.goto(base);
  await page.click('#fatal-backups');
  confirm();
  await Promise.all([page.waitForNavigation(),row('手动创建').locator('button').first().click()]);
  await ready();
  assert.equal(await page.textContent('#ship-label'),'FIRST VERSION');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS lost reply retry, Ctrl+S, named versions, Excel preview, monthly and full restores, damaged startup');
};
