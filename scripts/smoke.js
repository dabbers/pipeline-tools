import { chromium } from 'playwright-core';
import express from 'express';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.PORT = '0';
const { server } = await import('../server/index.js');
const mobile = express().use(express.static('www')).listen(0, '127.0.0.1');
let browser;
try {
  if (!mobile.listening) await once(mobile,'listening');
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium' });
  for (const host of [server, mobile]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', err => console.error(err));
    await page.goto('http://127.0.0.1:' + host.address().port);
    await page.waitForFunction(() => Object.keys(app.tools).length > 0);
    console.log(host === mobile ? 'offline' : 'website', await page.evaluate(() => Object.values(app.tools).flat().length));
    if (host === mobile) assert.equal(await page.evaluate(() => !!window.localTools), true);
    await page.click('[data-tab=text]');
    await page.fill('#textInput','a,b\n1,2');
    await page.click('#addStepBtn');
    await page.fill('#toolSearch','csv-json');
    await page.click('[data-tool="developer/csv-json"]');
    await page.click('#executeBtn');
    await page.waitForSelector('#outputArea pre');
    assert.deepEqual(JSON.parse(await page.innerText('#outputArea pre')), [{ a:'1', b:'2' }]);
    console.log('Overflow px', await page.evaluate(() => document.body.scrollWidth - innerWidth));
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  mobile.close();
}
