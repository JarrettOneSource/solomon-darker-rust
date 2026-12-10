// Process-start acceptance from Website fa08 renderer/loader-render-contract.ts and
// pages/Game.tsx. No timer-driven progress and no Title before required readiness.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(path.resolve(process.env.PW));
const ui = require('./gpu-ui.cjs');
const {launchOwnedBrowser}=require('./browser-lifecycle.cjs');
// The delayed-font case deliberately keeps document.fonts.ready pending.
// The pinned Playwright screenshotter must capture that loading state as-is.
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1';
const url = process.env.URL || 'http://127.0.0.1:4181/';
const output = process.env.OUT || '/tmp/solomon-gpu-startup';
const allCases=['cold','warm','delayedTitle','delayedFont','delayedWasm','delayedResidentMusic','failedRequiredTitle'];
const selectedCases=process.env.CASES?process.env.CASES.split(',').map(value=>value.trim()):allCases;
assert.ok(selectedCases.length>0&&selectedCases.every(value=>allCases.includes(value)),
  `CASES must name existing startup cases: ${allCases.join(',')}`);
const selected=name=>selectedCases.includes(name);
const source = path.resolve(__dirname, '../../web/assets/stock/loader-logo.png');
const fontCount=[...fs.readFileSync(path.resolve(__dirname,
  '../../crates/client/src/gpu_ui/fonts.rs'),'utf8').matchAll(/"[^"]+\.woff2"/g)].length;
const interfaceImageCount=fs.readFileSync(path.resolve(__dirname,
  '../../crates/client/src/gpu_ui/stock-images.txt'),'utf8').split(/\r?\n/).filter(Boolean).length;
const audioCount=new Set([...fs.readFileSync(path.resolve(__dirname,
  '../../crates/sim/src/audio/catalog.rs'),'utf8').matchAll(/path: "([^"]+)"/g)]
  .map(match=>match[1])).size;
const expected = {
  'loader:logo': [41,13,388,227],
  'loader:url': [119,251,244,18],
  'loader:frame': [125,263,230,54],
};
fs.mkdirSync(output, {recursive:true});

function loaderGeometry(snapshot) {
  const scale = Math.min(snapshot.canvas.width / 1600, snapshot.canvas.height / 900);
  const x = (snapshot.canvas.width - 480 * scale) / 2;
  const y = (snapshot.canvas.height - 320 * scale) / 2;
  for (const [id, reference] of Object.entries(expected)) {
    const actual = ui.findWidget(snapshot, id);
    assert.ok(actual, `native Loader actually paints ${id}`);
    const rect = [x + reference[0] * scale, y + reference[1] * scale,
      reference[2] * scale, reference[3] * scale];
    actual.rect.forEach((value,index) => assert.ok(Math.abs(value-rect[index]) < 0.02,
      `${id}[${index}] matches the recovered native geometry: ${value} vs ${rect[index]}`));
  }
  const fill = ui.findWidget(snapshot, 'loader:fill');
  const width = 192 * snapshot.loading.progress * scale;
  if(width===0&&!fill)return;
  assert.ok(fill, 'native clipped fill is painted');
  assert.ok(Math.abs(fill.rect[0] - (x+144*scale)) < 0.02
    && Math.abs(fill.rect[1] - (y+282*scale)) < 0.02
    && Math.abs(fill.rect[2] - width) < 0.02
    && Math.abs(fill.rect[3] - 18*scale) < 0.02, 'fill geometry reports the actual work-bound clip');
}

function pending(snapshot) {
  assert.equal(snapshot.surface, 'loading');
  assert.equal(snapshot.ready, false);
  assert.ok(snapshot.loading, 'loading owns a truthful readiness report');
  const load = snapshot.loading;
  assert.ok(Number.isInteger(load.completed) && Number.isInteger(load.total)
    && load.total >= 0 && load.completed >= 0 && load.completed <= load.total,
  'readiness counts concrete completed work');
  const progress=load.total===0?0:load.completed/load.total;
  assert.ok(Math.abs(load.progress-progress) < 1e-7,
    'progress is completed work divided by the complete manifest');
  assert.ok(load.stage.length > 0, 'current loading stage is visible');
  if (load.completed < load.total) {
    assert.ok(load.currentItem, 'a real pending item identifies incomplete work');
    assert.ok(load.progress < 1, 'incomplete work never claims completion');
  }
  assert.ok(!snapshot.widgets.some(widget => widget.id === 'play'
    || widget.id.startsWith('hud:')), 'no partial title or HUD is exposed while loading');
  if(ui.findWidget(snapshot,'loader:logo'))loaderGeometry(snapshot);
}

async function visual(page, name) {
  const screenshot = await page.screenshot({path:path.join(output,`${name}.png`)});
  const result = await page.evaluate(async ({screen,logo}) => {
    const bitmap = async value => createImageBitmap(new Blob([
      Uint8Array.from(atob(value), character => character.charCodeAt(0)),
    ], {type:'image/png'}));
    const actualImage = await bitmap(screen);
    const sourceImage = await bitmap(logo);
    const actual = new OffscreenCanvas(actualImage.width,actualImage.height).getContext('2d');
    actual.drawImage(actualImage,0,0);
    const reference = new OffscreenCanvas(388,227).getContext('2d');
    reference.fillStyle = '#000054';
    reference.fillRect(0,0,388,227);
    reference.drawImage(sourceImage,0,0,388,227);
    const x = (actualImage.width-480)/2+41;
    const y = (actualImage.height-320)/2+13;
    const painted = actual.getImageData(x,y,388,227).data;
    const wanted = reference.getImageData(0,0,388,227).data;
    let maximum=0,differing=0;
    for(let index=0;index<painted.length;index+=4) {
      let different=false;
      for(let channel=0;channel<4;channel++) {
        const difference=Math.abs(painted[index+channel]-wanted[index+channel]);
        maximum=Math.max(maximum,difference);
        different ||= difference>0;
      }
      if(different)differing++;
    }
    return {corner:Array.from(actual.getImageData(0,0,1,1).data),maximum,differing,
      pixels:388*227,width:actualImage.width,height:actualImage.height};
  },{screen:screenshot.toString('base64'),logo:fs.readFileSync(source).toString('base64')});
  assert.deepEqual(result.corner,[0,0,84,255],'the native blue fills the loading viewport');
  // Canvas2D reference and premultiplied WebGL may round a channel by one byte.
  assert.ok(result.maximum<=1,`native Loader logo pixels match source: ${JSON.stringify(result)}`);
  const draws=await ui.gpuDraws(page);
  assert.ok(draws.canvasCalls['[data-gpu-loader]']>0,'the actual Rust loader canvas submitted GPU draws');
  return {...result,draws};
}

async function finishedLoader(page) {
  await page.waitForFunction(()=>!document.querySelector('canvas[data-gpu-loader]'));
  const before=(await ui.gpuDraws(page)).canvasCalls['[data-gpu-loader]']||0;
  await ui.nextFrame(page);
  const after=(await ui.gpuDraws(page)).canvasCalls['[data-gpu-loader]']||0;
  assert.equal(after,before,'the retired loader stops submitting GPU frames');
  return {removed:true,drawsBefore:before,drawsAfter:after};
}

async function collect(page, name, navigate, observed=ui.watchErrors(page)) {
  const errorStart=observed.errors.length;
  const warningStart=observed.warnings.length;
  await observed.ready;
  const samples=[];
  await navigate();
  const deadline=Date.now()+240000;
  let previous=0;
  let previousProgress=0;
  let lastLoading;
  while(Date.now()<deadline) {
    const snapshot=await ui.readUi(page);
    if(snapshot?.error)throw new Error(snapshot.error);
    if(snapshot?.loading) {
      pending(snapshot);
      assert.ok(snapshot.loading.completed>=previous,'startup never regresses across batches');
      assert.ok(snapshot.loading.progress+1e-7>=previousProgress,
        'the overall fill never regresses when the stage or pending item changes');
      previous=snapshot.loading.completed;
      previousProgress=snapshot.loading.progress;
      lastLoading=snapshot;
      samples.push(snapshot);
    }
    if(snapshot?.ready) {
      assert.equal(snapshot.loading,null);
      assert.equal(snapshot.surface,'title');
      assert.ok(snapshot.draw.triangles>0&&snapshot.draw.textures>0,'ready includes actual GPU painting');
      const handoff=await finishedLoader(page);
      await ui.assertGpuOnly(page);
      await page.screenshot({path:path.join(output,`${name}-title.png`)});
      await ui.settleErrors(page);
      const errors=observed.errors.slice(errorStart);
      const warnings=observed.warnings.slice(warningStart);
      assert.deepEqual(errors,[],'ordinary startup has no runtime or required asset errors');
      return {samples,lastLoading,ready:snapshot,handoff,errors,warnings,
        submissions:await ui.gpuDraws(page)};
    }
    await page.waitForTimeout(50);
  }
  throw new Error(`${name} did not complete: ${JSON.stringify(samples.at(-1))}`);
}

async function heldAsset(browser, name, pattern, {wasm=false, fallback=false, keyboardDuringHold=false}={}) {
  const context=await browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:1});
  const page=await context.newPage();
  await ui.observeGpu(page);
  await ui.observeAnnouncements(page,{forceFallback:fallback});
  const observed=ui.watchErrors(page);
  await observed.ready;
  if(keyboardDuringHold)await page.addInitScript(()=>{
    const observation={keys:[],main:[],contexts:[]};
    Object.defineProperty(window,'__solomonBootAdmission',{value:observation});
    for(const name of ['AudioContext','webkitAudioContext']){
      const Native=window[name];
      if(typeof Native!=='function')continue;
      window[name]=new Proxy(Native,{construct(target,args,newTarget){
        const context=Reflect.construct(target,args,newTarget);
        observation.contexts.push(context);
        return context;
      }});
    }
    window.addEventListener('keydown',event=>observation.keys.push({code:event.code,
      trusted:event.isTrusted,loaderActive:Boolean(document.querySelector('canvas[data-gpu-loader]'))}),true);
    const sample=()=>{
      const read=window.wasmBindings?.gpu_ui_state;
      if(read&&!document.querySelector('canvas[data-gpu-loader]')){
        const snapshot=JSON.parse(read());
        if(snapshot?.ready&&snapshot.loading===null&&observation.main.at(-1)?.frame!==snapshot.frame)
          observation.main.push({frame:snapshot.frame,surface:snapshot.surface,
            inputScope:snapshot.inputScope,acceptedSelection:snapshot.acceptedSelection,
            widgets:snapshot.widgets.map(widget=>widget.id)});
      }
      if(observation.main.length<8)requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  let release;
  const held=new Promise(resolve=>{release=resolve});
  let arrived;
  const requested=new Promise(resolve=>{arrived=resolve});
  let requestUrl;
  await page.route(pattern,async route=>{
    requestUrl=route.request().url();arrived();await held;await route.continue();
  });
  try {
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await Promise.race([requested,page.waitForTimeout(45000).then(()=>{
      throw new Error(`${name} never requested the expected required asset`);
    })]);
    let before;
    if(!wasm) {
      before=await ui.waitForUi(page,snapshot=>snapshot.loading
        && ui.findWidget(snapshot,'loader:logo'),`${name} native loader`,{timeout:45000});
      pending(before);
    }
    await page.waitForFunction(()=>window.__solomonGpuDraws?.canvasCalls['[data-gpu-loader]']>0,
      null,{timeout:45000});
    const heldName=new URL(requestUrl).pathname.split('/').at(-1);
    const expectedCompleted=heldName.endsWith('.woff2')?fontCount-1
      :heldName==='Title.png'?fontCount+interfaceImageCount-1
      :heldName==='solomondarktheme.mp3'?fontCount+interfaceImageCount+audioCount-1
      :wasm?0:null;
    const waiting=await ui.waitForUi(page,snapshot=>snapshot.loading
      &&new URL(snapshot.loading.currentItem,url).pathname.split('/').at(-1)===heldName
      &&(expectedCompleted===null||snapshot.loading.completed===expectedCompleted),
    `${name} reports unfinished ${heldName} after ${expectedCompleted??'all other phase'} real completions`,
    {timeout:45000});
    pending(waiting);
    const first=await visual(page,`${name}-held`);
    await page.waitForTimeout(500);
    const still=await ui.readUi(page);
    if(still) {
      pending(still);
      if(before)assert.ok(still.loading.completed>=before.loading.completed,
        'parallel completions cannot regress while another required item remains held');
      if(still.loading.total>0)assert.ok(still.loading.completed<still.loading.total,
        'a held required item prevents completion regardless of elapsed time');
      else assert.equal(still.loading.progress,0,'unknown code loading invents no percentage');
    }
    const second=await visual(page,`${name}-still-held`);
    let bootAdmission;
    if(keyboardDuringHold){
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      const heldAfterInput=await ui.readUi(page);
      pending(heldAfterInput);
      bootAdmission=await page.evaluate(()=>({keys:window.__solomonBootAdmission.keys,
        audioStates:window.__solomonBootAdmission.contexts.map(context=>context.state)}));
      assert.deepEqual(bootAdmission.keys.map(event=>event.code),['Tab','Enter']);
      assert.ok(bootAdmission.keys.every(event=>event.trusted&&event.loaderActive),
        'actual trusted keyboard input occurs while only the Rust splash is admitted');
    }
    let heldAnnouncements;
    if(fallback) {
      await page.waitForFunction(()=>window.__solomonAnnouncementOwnership
        .some(row=>row.owners>=2&&row.loaders===1&&row.count===1));
      heldAnnouncements=await page.evaluate(()=>({
        events:window.__solomonAnnouncements,
        owners:window.__solomonAnnouncementOwnership,
      }));
      assert.ok(heldAnnouncements.events.length>0,'the actual loader stage is announced');
      assert.ok(heldAnnouncements.owners.every(row=>row.count<=1),
        'the tiny loader and main share exactly one nonvisual fallback');
      assert.ok(heldAnnouncements.events.every(event=>event.loaderActive
        &&!/(?:, button|, textbox|, tab|, checkbox)/i.test(event.text)),
      'only visible loader work is announced before the actual handoff');
    }
    const resizes=[];
    if(wasm) {
      for(const viewport of [{width:1920,height:1080},{width:390,height:844}]) {
        await page.setViewportSize(viewport);
        const resized=await ui.waitForUi(page,snapshot=>snapshot.loading
          &&snapshot.canvas.width===viewport.width&&snapshot.canvas.height===viewport.height,
        'the actual loader canvas resize');
        pending(resized);
        await page.screenshot({path:path.join(output,
          `${name}-${viewport.width}x${viewport.height}.png`)});
        resizes.push(resized);
      }
      await page.setViewportSize({width:1600,height:900});
      await ui.waitForUi(page,snapshot=>snapshot.canvas.width===1600&&snapshot.canvas.height===900,
        'the restored loading viewport');
    }
    release();
    await ui.ready(page);
    if(keyboardDuringHold){
      await page.waitForFunction(()=>window.__solomonBootAdmission.main.length>=8,null,{timeout:10000});
      bootAdmission.main=await page.evaluate(()=>window.__solomonBootAdmission.main);
      assert.ok(bootAdmission.main.every(snapshot=>snapshot.surface==='title'
        &&snapshot.acceptedSelection===null
        &&snapshot.widgets.includes('prompt-primary')&&snapshot.widgets.includes('prompt-secondary')),
      'loading keyboard input never activates or dismisses the fresh main Title prompt');
    }
    await ui.surface(page,'title');
    const handoff=await finishedLoader(page);
    let announcementHandoff;
    if(fallback) {
      await page.waitForFunction(()=>{
        const shared=document[Symbol.for('solomon.graphics.announcements')];
        return shared?.owners===1&&shared.loaders===0
          &&document.querySelectorAll('[data-gpu-announcer]').length===1;
      });
      const beforeTab=await ui.readUi(page);
      const previousControl=beforeTab.widgets.find(widget=>widget.focused);
      const afterIndex=(await ui.announcements(page)).length;
      await page.keyboard.press('Tab');
      const focused=await ui.waitForUi(page,snapshot=>snapshot.frame>beforeTab.frame
        &&snapshot.widgets.some(widget=>widget.focused&&widget.id!==previousControl?.id),
        'the actual first focused GPU control after loading');
      const control=focused.widgets.find(widget=>widget.focused);
      await ui.announced(page,control.label,{afterIndex});
      announcementHandoff=await page.evaluate(()=>({
        events:window.__solomonAnnouncements,
        owners:window.__solomonAnnouncementOwnership,
      }));
      announcementHandoff.previousControl=previousControl;
      announcementHandoff.control=control;
      assert.ok(announcementHandoff.owners.every(row=>row.count<=1));
      assert.ok(announcementHandoff.events.slice(afterIndex).some(event=>!event.loaderActive
        &&event.text.toLowerCase().includes(control.label.toLowerCase())),
      'the retained main owner announces real control focus after loader retirement');
      if(keyboardDuringHold){
        await page.waitForFunction(()=>{
          const title=document.querySelector('audio[data-audio-cue="solomondarktheme"]');
          return window.__solomonBootAdmission.contexts.some(context=>context.state==='running')
            &&title&&!title.paused&&title.currentTime>0;
        },null,{timeout:10000});
        bootAdmission.audioAfter=await page.evaluate(()=>({
          states:window.__solomonBootAdmission.contexts.map(context=>context.state),
          tracks:[...document.querySelectorAll('audio')]
            .map(track=>({cue:track.dataset.audioCue,paused:track.paused,time:track.currentTime})),
        }));
      }
    }
    await ui.assertGpuOnly(page);
    await page.screenshot({path:path.join(output,`${name}-title.png`)});
    await ui.settleErrors(page);
    assert.deepEqual(observed.errors,[],'delayed successful work has no runtime/asset errors');
    return {...observed,requestUrl,expectedCompleted,before,waiting,still,first,second,resizes,handoff,heldAnnouncements,announcementHandoff,
      bootAdmission,ready:await ui.readUi(page)};
  } catch(error) {
    await ui.settleErrors(page);
    const failure={requestUrl,failure:error.stack,...observed};
    try {failure.snapshot=await ui.readUi(page)}
    catch(observationError) {failure.observationError=observationError.stack}
    failure.announcements=await page.evaluate(()=>({events:window.__solomonAnnouncements,
      owners:window.__solomonAnnouncementOwnership,
      fallback:[...document.querySelectorAll('[data-gpu-announcer]')].map(node=>node.textContent),
    })).catch(error=>({observationError:error.message}));
    if(keyboardDuringHold)failure.bootAdmission=await page.evaluate(()=>({
      keys:window.__solomonBootAdmission.keys,main:window.__solomonBootAdmission.main,
      audioStates:window.__solomonBootAdmission.contexts.map(context=>context.state),
    }));
    try {await page.screenshot({path:path.join(output,`${name}-failure.png`)})}
    catch(screenshotError) {failure.screenshotError=screenshotError.stack}
    fs.writeFileSync(path.join(output,`${name}-failure.json`),JSON.stringify(failure,null,2));
    throw error;
  } finally {release();await context.close()}
}

async function failedAsset(browser) {
  const context=await browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:1});
  const page=await context.newPage();
  await ui.observeGpu(page);
  const observed=ui.watchErrors(page);
  await observed.ready;
  let failedUrl;
  await page.route('**/assets/stock/Title.png',route=>{
    failedUrl=route.request().url();
    return route.fulfill({status:503,body:'Required-title availability acceptance fixture'});
  });
  try {
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>{
      const read=window.wasmBindings?.gpu_ui_state;
      return read&&JSON.parse(read()).error;
    },null,{timeout:90000});
    const snapshot=await ui.readUi(page);
    assert.equal(snapshot.ready,false);
    assert.equal(snapshot.surface,'loading');
    assert.ok(snapshot.error.includes('Title.png'),'the real failed asset owns the error');
    assert.ok(!snapshot.widgets.some(widget=>widget.id==='play'||widget.id.startsWith('hud:')),
      'a required asset failure never exposes partial menus or a playable game');
    const display=ui.findWidget(snapshot,'loader:error');
    assert.ok(display&&display.label.includes('Title.png'),'the GPU paints the actionable failure');
    await ui.assertGpuOnly(page);
    await page.screenshot({path:path.join(output,'failed-required-title.png')});
    await ui.settleErrors(page);
    const unexpected=observed.errors.filter(error=>{
      if(error.type==='response')return !(error.url===failedUrl&&error.status===503);
      if(error.type==='console')return !(error.location.url===failedUrl
        ||error.message.includes('assets/stock/Title.png'));
      return true;
    });
    assert.ok(observed.errors.some(error=>error.type==='response'
      &&error.url===failedUrl&&error.status===503),'the deliberately failed request is retained');
    assert.deepEqual(unexpected,[],'all errors outside the deliberately failed resource remain fatal');
    return {failedUrl,snapshot,errors:observed.errors,warnings:observed.warnings,
      ownership:'This case deliberately returns HTTP503 only for the required Title.png request; its exact response/console failure is expected. No other error or cancellation is suppressed.'};
  } finally {await context.close()}
}

async function main() {
  const owned=await launchOwnedBrowser(chromium,{headless:true,
    executablePath:process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const {browser}=owned;
  const receipt={source:'Website fa08ae24 loader-render-contract.ts, loader-renderer.ts, pages/Game.tsx; native ledger041',
    url,cases:selectedCases,scope:process.env.CASES?'focused startup cases':'complete startup matrix'};
  try {
    if(selected('cold')||selected('warm')) {
    const context=await browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:1});
    const page=await context.newPage();
    await ui.observeGpu(page);
    await ui.observeAnnouncements(page);
    const observed=ui.watchErrors(page);
    if(selected('cold'))receipt.cold=await collect(page,'cold',()=>page.goto(url,{waitUntil:'domcontentloaded'}),observed);
    if(selected('warm')) {
      if(!selected('cold'))receipt.warmPrimer=await collect(page,'warm-primer',()=>page.goto(url,{waitUntil:'domcontentloaded'}),observed);
      receipt.warm=await collect(page,'warm',()=>ui.observeDocumentReplacement(page,
        ()=>page.reload({waitUntil:'domcontentloaded'})),observed);
    }
    receipt.announcements=await page.evaluate(()=>({platform:window.__solomonAnnouncementPlatform,
      ownership:window.__solomonAnnouncementOwnership,events:window.__solomonAnnouncements}));
    if(receipt.announcements.platform.nativeAvailable) {
      assert.ok(receipt.announcements.ownership.every(row=>row.count===0),
        'a supported native ariaNotify path mounts no fallback text node');
      assert.ok(receipt.announcements.events.some(event=>event.source==='ariaNotify'),
        'ordinary loader progress uses the actual browser native announcement capability');
    }
    await context.close();
    }
    if(selected('delayedTitle'))receipt.delayedTitle=await heldAsset(browser,'delayed-title','**/assets/stock/Title.png');
    if(selected('delayedFont'))receipt.delayedFont=await heldAsset(browser,'delayed-font','**/assets/stock/fonts/cinzel-latin-500-normal.woff2');
    if(selected('delayedWasm'))receipt.delayedWasm=await heldAsset(browser,'delayed-wasm',
      /\/solomon[-_](?:web|client)(?:-[a-z0-9]+)?(?:_bg)?\.wasm(?:\?.*)?$/,{wasm:true});
    if(selected('delayedResidentMusic'))receipt.delayedResidentMusic=await heldAsset(browser,'delayed-resident-music',
      '**/assets/stock/audio/music/solomondarktheme.mp3',{fallback:true,keyboardDuringHold:true});
    if(selected('failedRequiredTitle'))receipt.failedRequiredTitle=await failedAsset(browser);
    receipt.passed=true;
  } catch(error) {receipt.passed=false;receipt.failure=error.stack;throw error}
  finally {
    try {receipt.cleanup=await owned.close();}
    catch(error){receipt.passed=false;receipt.cleanup=error.cleanup||{error:error.stack};throw error;}
    finally{fs.writeFileSync(path.join(output,'startup-receipt.json'),JSON.stringify(receipt,null,2));}
  }
  console.log(JSON.stringify({passed:receipt.passed,output}));
}
module.exports={loaderGeometry,pending,visual,finishedLoader,collect,heldAsset,failedAsset};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
