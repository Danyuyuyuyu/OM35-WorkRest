const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async function fleet(browser, base, temp) {
  const p = await browser.newPage({viewport:{width:1093,height:614}});
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on('pageerror',e => errors.push(e.message));
  const ready = () => p.waitForSelector('#btn-export:enabled');
  const menu = async id => {
    await p.click('#more summary');
    await p.click('#btn-' + id);
  };
  const fleet = async () => {
    await menu('fleet');
    await p.waitForSelector('#fleet-add:enabled');
  };
  const count = () => p.locator('#fleet-list .recovery-row').count();
  const current = () => p.evaluate(async () => {
    const {state} = await import('/js/core/store.js');
    return [state.vesselId,state.data.year,state.data.month,state.data.ship.name,state.data.crew.length];
  });
  await p.goto(base);
  await ready();
  const original = await current();
  await fleet();
  assert.equal(await count(),1);
  await p.click('#fleet-add');
  await p.fill('#new-ship','VESSEL B');
  await p.fill('#new-person','PERSON B');
  await p.click('#fleet-submit');
  await p.waitForSelector('#fleet-dialog',{state:'hidden'});
  await ready();
  const second = await current();
  assert.notEqual(second[0],original[0]);
  assert.deepEqual(second.slice(1),[original[1],original[2],'VESSEL B',1]);
  assert.equal(await p.locator('td.cell').first().textContent(),'');
  await menu('history');
  await p.waitForSelector('#recovery-dialog:not([aria-busy])');
  assert.equal(await p.locator('#recovery-list .recovery-row').count(),0);
  await p.keyboard.press('Escape');
  await fleet();
  assert.equal(await count(),2);
  await p.locator('#fleet-list .recovery-row').filter({hasText:original[3]}).locator('button').click();
  await p.waitForSelector('#fleet-dialog',{state:'hidden'});
  assert.deepEqual(await current(),original);
  await menu('backups');
  const file = path.join(temp,'transfer.om35bak');
  const download = p.waitForEvent('download');
  await p.click('#transfer-export');
  await (await download).saveAs(file);
  await p.waitForSelector('#recovery-dialog:not([aria-busy])');
  await p.setInputFiles('#transfer-file',file);
  await p.waitForSelector('#recovery-preview:visible');
  assert.match(await p.textContent('#recovery-preview'),/2 艘船/);
  p.once('dialog', d => d.accept());
  await Promise.all([p.waitForNavigation(),p.click('#recovery-preview .btn-primary')]);
  await ready();
  await fleet();
  assert.equal(await count(),4);
  await p.keyboard.press('Escape');
  await menu('backups');
  await p.waitForSelector('#transfer-import:visible');
  await p.setInputFiles('#transfer-file',file);
  await p.waitForSelector('#recovery-preview:visible');
  p.once('dialog', d => d.accept());
  await Promise.all([p.waitForNavigation(),p.click('#recovery-preview .btn-outline-danger')]);
  await ready();
  await fleet();
  assert.equal(await count(),2);
  await p.keyboard.press('Escape');
  assert.deepEqual(await current(),second);

  const probe = () => p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.route('**/api/health',r => r.abort());
  await probe();
  await p.waitForSelector('#offline-dialog[open]');
  await p.click('#offline-dismiss');
  await Promise.all([p.waitForEvent('requestfailed',r=>r.url().endsWith('/api/health')),probe()]);
  await p.waitForTimeout(100);
  assert(!(await p.isVisible('#offline-dialog')));
  await p.unroute('**/api/health');
  await probe();
  await p.waitForSelector('#service-status[data-state=online]');
  await p.route('**/api/health',r => r.abort(),{times:1});
  await probe();
  await p.click('#offline-retry');
  await p.waitForSelector('#offline-dialog',{state:'hidden'});
  assert.deepEqual(await current(),second);
  // Convert only the test server's disposable file into an old two-month fixture.
  await p.goto('about:blank');
  const dbFile = path.join(temp,'OM35-WorkRest','drafts.sqlite3');
  const args = ['-B','-c',`
import json, sqlite3, sys
from pathlib import Path
path = Path(sys.argv[1])
with sqlite3.connect(path) as old:
    sample = json.loads(old.execute('SELECT payload FROM drafts LIMIT 1').fetchone()[0])
old.close()
path.rename(path.with_suffix('.test-original'))
with sqlite3.connect(path) as db:
    db.execute('CREATE TABLE drafts(period INTEGER PRIMARY KEY, revision INTEGER, saved TEXT, selected INTEGER, payload TEXT)')
    for i,month in enumerate([11,12],1):
        sample.update(month=month,year=2026)
        sample['ship']['name']='LEGACY '+str(i)
        db.execute('INSERT INTO drafts VALUES (?,?,?,?,?)',(202600+month,i,'2026-12-24T01:00:00+08:00',0,json.dumps(sample)))
`,dbFile];
  require('node:child_process').execFileSync(process.env.PYTHON || 'python3',args);
  await p.goto(base);
  await p.waitForSelector('#fleet-dialog[open]');
  assert.equal(await p.locator('#fleet-list select').count(),2);
  await p.click('#fleet-submit');
  await ready();
  await fleet();
  assert.equal(await count(),2);
  await p.keyboard.press('Escape');
  await menu('backups');
  await p.locator('#recovery-list .recovery-row').filter({hasText:'升级前'}).first().waitFor();
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('PASS vessel isolation, portable backup append/replace, offline notice and reconnection');
};
