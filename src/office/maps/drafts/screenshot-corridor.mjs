import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
await page.goto('http://localhost:1433');
await page.waitForLoadState('networkidle');

// Simulate office setup
await page.evaluate(() => {
  window.__walk = { setMap: () => {} };
  window.office_map_id = 'corridor';
});

// Wait for Office to load and set corridor map
await page.waitForFunction(() => (window as any).__walk, null, { timeout: 10_000 });
await page.evaluate(() => (window as any).__walk.setMap('corridor'));
await page.waitForTimeout(3000);

const out = '/private/tmp/claude-501/-Users-ikeha-Documents-AI-ikeTerm/f291346c-af77-459b-8ffb-a36ef594d22a/scratchpad/d-current.png';
await page.screenshot({ path: out });
await browser.close();
console.log(`Screenshot saved to ${out}`);
