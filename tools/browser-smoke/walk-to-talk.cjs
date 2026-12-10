// Real movement into a College NPC, without Interact, clicking or a service shortcut.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(path.resolve(process.env.PW));
const ui = require('./gpu-ui.cjs');
const {startNewGame} = require('./menu-journey.cjs');
const {launchOwnedBrowser} = require('./browser-lifecycle.cjs');
const output = path.resolve(process.env.OUT);
const density = Number(process.env.DPR || 2);
const position = page => page.evaluate(() => Array.from(window.wasmBindings.wizard_state()));

async function walk(page, x, y, radius = 12) {
  const held = new Set();
  const deadline = Date.now() + 30000;
  try {
    while (Date.now() < deadline) {
      const [atX, atY] = await position(page);
      const dx = x - atX, dy = y - atY;
      if (Math.hypot(dx, dy) < radius) return;
      const desired = new Set();
      if (Math.abs(dx) > Math.abs(dy) * 0.45) desired.add(dx > 0 ? 'KeyD' : 'KeyA');
      if (Math.abs(dy) > Math.abs(dx) * 0.45) desired.add(dy > 0 ? 'KeyS' : 'KeyW');
      for (const key of held) if (!desired.has(key)) {await page.keyboard.up(key); held.delete(key);}
      for (const key of desired) if (!held.has(key)) {await page.keyboard.down(key); held.add(key);}
      await page.waitForTimeout(30);
    }
    throw new Error(`walk to ${x},${y} stalled at ${await position(page)}`);
  } finally {
    for (const key of held) await page.keyboard.up(key);
  }
}

(async () => {
  await fs.mkdir(output, {recursive:true});
  const owned = await launchOwnedBrowser(chromium, {headless:true,
    executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--use-angle=metal','--ignore-gpu-blocklist']});
  const receipt = {passed:false, density, errors:[]};
  let page;
  try {
    page = await owned.browser.newPage({viewport:{width:1600,height:900},deviceScaleFactor:density});
    await page.addInitScript(() => {
      window.conversationFonts = [];
      const fill = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(...args) {
        if (this.font.includes('Alegreya')) window.conversationFonts.push(this.font);
        return Reflect.apply(fill,this,args);
      };
    });
    const observed = ui.watchErrors(page, {errors:receipt.errors});
    await observed.ready;
    await page.goto(process.env.URL || 'http://127.0.0.1:4181/');
    await ui.ready(page);
    await startNewGame(page);
    for (const [x,y] of [[1040,194],[1100,194],[1130,234],[1160,344],[1170,514],[1110,530]]) {
      await walk(page,x,y);
    }
    await walk(page,895.5,455.5,42);
    assert.equal(ui.findWidget(await ui.readUi(page),'panel:dialogue'),undefined,
      'standing near a wizard does not start talking');
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyA');
    try {
      await ui.widget(page,'panel:dialogue',{timeout:4000});
    } finally {
      await page.keyboard.up('KeyW');
      await page.keyboard.up('KeyA');
    }
    assert.equal((await ui.widget(page,'panel:dialogue')).label,'Provokatus');
    await page.waitForTimeout(1200);
    await page.screenshot({path:path.join(output,'walk-dialogue.png')});
    receipt.fonts = await page.evaluate(() => [...new Set(window.conversationFonts)]);
    assert.ok(receipt.fonts.some(font => font.includes(`${24*density}px`)),
      'conversation text uses outline glyphs rasterized at the display density');
    await ui.click(page,'panel:dialogue-next');
    await ui.widget(page,'panel:dialogue-choice:0');
    await page.screenshot({path:path.join(output,'dialogue-choices.png')});
    await ui.click(page,'panel:dialogue-choice:0');
    await ui.widget(page,'panel:dialogue-selector:0');
    for (const viewport of [{width:960,height:540},{width:1920,height:1080}]) {
      await page.setViewportSize(viewport);
      await ui.nextFrame(page);
      await page.waitForTimeout(200);
      await page.screenshot({path:path.join(output,`selector-${viewport.width}.png`)});
    }
    await page.setViewportSize({width:1600,height:900});
    await page.keyboard.press('Escape');
    await ui.widget(page,'panel:dialogue-choice:0');
    await page.keyboard.press('Escape');
    await ui.noWidget(page,'panel:dialogue');
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyA');
    try {
      await page.waitForTimeout(150);
      assert.equal(ui.findWidget(await ui.readUi(page),'panel:dialogue'),undefined,
        'continuing to walk into the NPC after closing dialogue leaves it closed');
    } finally {await page.keyboard.up('KeyW');await page.keyboard.up('KeyA');}
    await walk(page,985,530);
    await walk(page,895.5,455.5,42);
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyA');
    try {await ui.widget(page,'panel:dialogue',{timeout:4000});}
    finally {await page.keyboard.up('KeyW');await page.keyboard.up('KeyA');}
    assert.equal((await ui.widget(page,'panel:dialogue')).label,'Provokatus',
      'leaving and walking into the wizard again rearms the conversation');
    await ui.settleErrors(page);
    assert.deepEqual(receipt.errors,[]);
    receipt.passed = true;
  } catch (error) {
    receipt.failure = error.stack;
    if (page) {
      receipt.position = await position(page);
      receipt.ui = await ui.readUi(page);
      await page.screenshot({path:path.join(output,'failure.png')});
    }
    throw error;
  } finally {
    receipt.cleanup = await owned.close();
    await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2));
  }
})().catch(error => {console.error(error); process.exitCode=1;});
