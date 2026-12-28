import { _electron } from 'playwright-core';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const executablePath = resolve(process.argv[2] || 'dist/Pipeline Tools-darwin-arm64/Pipeline Tools.app/Contents/MacOS/pipeline-tools');
const desktop = await _electron.launch({executablePath, timeout:20000});
try {
  const page = await desktop.firstWindow({timeout:20000});
  page.setDefaultTimeout(15000);
  await page.waitForFunction(()=>typeof app !== 'undefined' && app.tools.text?.length);
  await page.click('[data-tab=text]');
  await page.fill('#textInput','Mac test');
  await page.click('#addStepBtn');
  await page.fill('#catalogSearch','uppercase');
  await page.click('[data-id="text/uppercase"]');
  await page.click('#executeBtn');
  await page.waitForSelector('#outputArea pre');
  assert.equal(await page.innerText('#outputArea pre'),'MAC TEST');
  console.log('Packaged Mac editor transformed text');
} finally {
  await desktop.close();
}
