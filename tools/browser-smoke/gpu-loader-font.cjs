// Exercise the shipped loader's text rasterization at actual display densities.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(path.resolve(process.env.PW));
const {launchOwnedBrowser} = require('./browser-lifecycle.cjs');
const ui = require('./gpu-ui.cjs');
const output = path.resolve(process.env.OUT);

(async () => {
  await fs.mkdir(output,{recursive:true});
  const owned = await launchOwnedBrowser(chromium,{headless:true,
    executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--use-angle=metal','--ignore-gpu-blocklist']});
  const receipt = {passed:false,cases:[]};
  try {
    for (const density of [1,2]) {
      const context = await owned.browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:density});
      const page = await context.newPage();
      const observed = ui.watchErrors(page);
      await observed.ready;
      await page.addInitScript(() => {
        window.loaderTextPaints = [];
        const fill = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function(text,...args) {
          if (document.querySelector('canvas[data-gpu-loader]')) {
            window.loaderTextPaints.push({text,font:this.font,width:this.canvas.width,height:this.canvas.height});
          }
          return Reflect.apply(fill,this,[text,...args]);
        };
      });
      let release;
      const held = new Promise(resolve => {release=resolve;});
      await page.route(/\/solomon[-_](?:web|client)(?:-[a-z0-9]+)?(?:_bg)?\.wasm(?:\?.*)?$/,
        async route => {await held; await route.continue();});
      try {
        await page.goto(process.env.URL || 'http://127.0.0.1:4181/',{waitUntil:'domcontentloaded'});
        await ui.waitForUi(page,state => state.loading?.stage === 'Loading game code','main WASM held behind the loading status');
        const status = await ui.widget(page,'loader:status');
        await page.screenshot({path:path.join(output,`loader-${density}x.png`)});
        const paints = await page.evaluate(() => window.loaderTextPaints);
        const statusPaint = paints.findLast(paint => paint.text.startsWith('Loading game code'));
        assert.ok(statusPaint,'loading text is rasterized from an outline font before main WASM loads');
        assert.equal(parseFloat(statusPaint.font),16*density,'status rasterization uses physical display pixels');
        const canvas = await page.locator('canvas[data-gpu-loader]').evaluate(canvas => ({width:canvas.width,height:canvas.height}));
        assert.deepEqual(canvas,{width:1600*density,height:900*density});
        assert.ok(status.rect[2]>100 && status.rect[3]>12,'the status has visible painted geometry');
        for (const value of status.rect.slice(0,2)) assert.ok(Math.abs(value*density-Math.round(value*density))<0.001,
          'text pixels align to the physical display grid');
        const beforeResize = paints.length;
        await page.setViewportSize({width:960,height:540});
        await page.waitForFunction(count => window.loaderTextPaints.length > count,beforeResize);
        const resized = await ui.widget(page,'loader:status');
        const resizedPaints = await page.evaluate(() => window.loaderTextPaints);
        const smaller = resizedPaints.findLast(paint => paint.text.startsWith('Loading game code'));
        assert.ok(Math.abs(parseFloat(smaller.font)-11.52*density)<0.001,'resize rerasterizes at the new physical font size');
        await page.screenshot({path:path.join(output,`loader-${density}x-small.png`)});
        receipt.cases.push({density,status,statusPaint,canvas,resized,smaller});
      } finally {release();}
      await ui.ready(page);
      await ui.settleErrors(page);
      assert.deepEqual(observed.errors,[]);
      await context.close();
    }
    receipt.passed=true;
  } catch(error) {receipt.failure=error.stack;throw error;}
  finally {
    receipt.cleanup=await owned.close();
    await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2));
  }
})().catch(error => {console.error(error);process.exitCode=1;});
