import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

// Portal compliance checks
assert.ok(!/X-Frame-Options:\s*(DENY|SAMEORIGIN)/i.test(headers), 'public/_headers must allow portal iframe embedding');
assert.ok(!/fonts\.googleapis\.com/i.test(html), 'External Google Fonts CDN should not block offline/portal ZIP packaging');

const artKeys=JSON.parse(html.match(/const ASSET_KEYS=(\[[^;]+\]);/)[1]);
for(const key of artKeys){const bytes=readFileSync(new URL('../public/assets/kenney/'+key+'.png',import.meta.url));assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a','PNG signature '+key);}
const originalKeys=JSON.parse(html.match(/const ORIGINAL_KEYS=(\[[^;]+\]);/)[1]);
for(const key of originalKeys){const content=readFileSync(new URL('../public/assets/original/'+key+'.svg',import.meta.url),'utf8');assert.ok(content.startsWith('<svg')&&content.endsWith('</svg>'),'SVG asset '+key);}
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(match, 'Missing inline game script');
for (const id of ['gameCanvas', 'novaBtn', 'mobileLeftBtn', 'mobileRightBtn', 'soundBtn', 'overlayMenuBtn', 'pauseBtn', 'langEnBtn', 'langTrBtn', 'fullscreenBtn']) {
  assert.ok(html.includes('id="' + id + '"'), 'Missing element: ' + id);
}

const listeners = new Map();
const elements = new Map();
let spriteDraws=0;
const context = new Proxy({}, {
  get(obj, name) {
    if(name==='drawImage')return ()=>{spriteDraws++};
    if (name === 'createLinearGradient' || name === 'createRadialGradient')
      return () => ({ addColorStop() {} });
    return obj[name] ?? (() => {});
  },
  set(obj, name, value) { obj[name] = value; return true; },
});

function element(id) {
  if (!elements.has(id)) elements.set(id, {
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    attrs: {},
    width: id === 'gameCanvas' ? 400 : 0,
    height: id === 'gameCanvas' ? 640 : 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, handler) { listeners.set(id + ':' + type, handler); },
    getContext() { return context; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 640 }; },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() { return true; },
    requestFullscreen() {},
    click() { listeners.get(id + ':click')?.({ preventDefault() {}, stopPropagation() {} }); },
  });
  return elements.get(id);
}

const pageEvents = new Map();
const winEvents = new Map();
const document = {
  hidden: false,
  fullscreenElement: null,
  fullscreenEnabled: true,
  documentElement: { lang: 'tr' },
  getElementById: element,
  addEventListener(type, handler) { pageEvents.set(type, handler); },
  exitFullscreen() {},
};
// Drive both pointer types without requiring a browser for the smoke test.
let coarsePointer = false;
const window = {
  matchMedia: query => ({ matches: query === '(pointer: coarse)' && coarsePointer }),
  Image:class{constructor(){this.complete=true;this.naturalWidth=128;this.naturalHeight=128;}},
  innerWidth: 390,
  innerHeight: 720,
  devicePixelRatio: 2,
  addEventListener(type, handler) { winEvents.set(type, handler); },
};
const records = new Map();
const storage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
};

const source = match[1] + '\nwindow.__test = { loop, frame:()=>game.frame, energy:v=>game.energy=v, player:()=>game.player, game:()=>game, biome:getBiomeState, records:()=>({bestScore,bestAlt}), fit, setAlt:v=>{game.dist=v;totalScore(game)}, target:nextTarget, reload:()=>reloadProgress(),cloud:v=>{cloudStorage=v;reloadProgress()}, beginBoss:()=>beginBoss(game), bossHit:()=>bossHit(game), bossDamage:()=>bossDamage(game), setWallet:v=>wallet=v, bank:()=>bankRun(game), rescue:()=>rescueExpedition(game), win:()=>winExpedition(game) }';
let resultClock = Date.now();
class TestDate extends Date { static now() { return resultClock; } }
new Function('window', 'document', 'localStorage', 'requestAnimationFrame', 'Math', 'performance', 'cancelAnimationFrame', 'Date', source)(
  window, document, storage, () => 1, Math, { now: () => 1000 }, () => {}, TestDate
);

const state = () => JSON.parse(window.render_game_to_text());

// 1. Menu & High-DPI check
assert.equal(state().mode, 'menu');
assert.equal(state().art.ready,29);assert.equal(state().art.originalReady,41);
assert.ok(spriteDraws>0,'PNG render path must draw assets');
assert.equal(element('gameCanvas').width, 800, 'High-DPI backing width should scale with devicePixelRatio');
assert.equal(element('gameCanvas').height, 1280, 'High-DPI backing height should scale with devicePixelRatio');

// 2. Language switcher check
element('langEnBtn').click();
assert.equal(records.get('upjump-lang'), 'en');
assert.equal(state().lang, 'en');
element('langTrBtn').click();
assert.equal(records.get('upjump-lang'), 'tr');

// 3. Play, mobile controls, and Nova Dash check
element('playBtn').click();
assert.equal(state().mode, 'playing');
assert.equal(element('mobileMoveControls').hidden, false);
assert.equal(element('novaBtn').disabled, true);
window.__test.energy(100);
window.advanceTime(17);
assert.equal(element('novaBtn').disabled, false);
listeners.get('novaBtn:pointerdown')({ preventDefault() {}, stopPropagation() {} });
window.advanceTime(17);
assert.ok(state().player.boost > 0, 'Nova Dash not activated');

// 4. WASD movement check
pageEvents.get('keydown')({ key: 'd', repeat: false, preventDefault() {} });
window.advanceTime(50);
assert.ok(state().player.vx > 0, 'D key steering should move player right');
pageEvents.get('keyup')({ key: 'd' });

// 5. Sound mute persistence check
element('soundBtn').click();
assert.equal(records.get('upjump-sound'), '0');

// 6. Pause & return to menu check
element('pauseBtn').click();
assert.equal(state().mode, 'paused');
assert.equal(element('overlayMenuBtn').hidden, false);
assert.match(element('overlayLead').textContent, /Space/);
assert.match(element('controlsHint').textContent, /A\/D/);
coarsePointer = true;
element('langTrBtn').click();
assert.match(element('overlayLead').textContent, /NOVA düğmesine dokun/);
assert.match(element('controlsHint').textContent, /sürükle/);
assert.doesNotMatch(element('overlayLead').textContent + element('controlsHint').textContent, /Space|A\/D/);
element('langEnBtn').click();
assert.match(element('overlayLead').textContent, /Tap NOVA/);
assert.match(element('controlsHint').textContent, /Drag or tap/);
coarsePointer = false;
element('langTrBtn').click();
element('overlayMenuBtn').click();
assert.equal(state().mode, 'menu');

// 7. Visibility auto-pause & Escape resume
window.startGame();
document.hidden = true;
pageEvents.get('visibilitychange')();
assert.equal(state().mode, 'paused');
document.hidden = false;
pageEvents.get('keydown')({ key: 'Escape', repeat: false, preventDefault() {} });
assert.equal(state().mode, 'playing');

winEvents.get('pagehide')();assert.equal(state().mode,'paused');
winEvents.get('pageshow')();assert.equal(state().mode,'paused','History navigation must not resume the game automatically');
pageEvents.get('keydown')({key:'Escape',repeat:false,preventDefault(){}});assert.equal(state().mode,'playing');

// 8. Portal SDK ad-break pause/resume bridge
assert.ok(window.UpJumpPortal, 'Missing UpJumpPortal SDK bridge');
window.UpJumpPortal.pauseForAd();
assert.equal(state().mode, 'paused', 'pauseForAd should pause active gameplay');
window.UpJumpPortal.resumeAfterAd();
assert.equal(state().mode, 'playing', 'resumeAfterAd should resume gameplay paused by ad');

// 9. Low-FPS fixed-timestep simulation check
window.startGame();
window.__test.loop(100);
const ticks = window.__test.frame();
window.__test.loop(167);
assert.ok(window.__test.frame() - ticks >= 3, 'Low-FPS fixed timestep regressed');

// Nova Ascension regression suite
assert.equal(window.__test.biome(1400).idx,4,'Deep Nova must be reachable');
assert.equal(window.__test.target(0),80);
assert.equal(window.__test.target(1400),1500);
window.startGame();
window.advanceTime(1000);
assert.ok(state().progression.stars>=1,'Starter route should collect a star without movement');
const g=window.__test.game();
const pad=g.platforms.find(p=>p.type==='normal'&&!p.broken&&p.y<400);
g.stars=[];g.drones=[];g.hitStop=0;g.highestBounce=640;
const bounce=()=>{g.player.x=pad.x+pad.w/2-g.player.w/2;g.player.y=pad.y-g.player.h-1;g.player.vx=0;g.player.vy=2;window.advanceTime(17);};
bounce();
const energy=g.energy, bonus=g.bonus;
bounce();
assert.equal(g.energy,energy,'Repeat bounce must not farm energy');
assert.equal(g.bonus,bonus,'Repeat bounce must not farm points');
window.__test.setAlt(220);
element('pauseBtn').click();element('overlayMenuBtn').click();
assert.equal(state().progression.unlocked,3);
element('suitBtn').click();
assert.equal(state().progression.suit,1);
assert.equal(records.get('upjump-suit'),'1');
window.innerWidth=907;window.innerHeight=510;window.__test.fit();
assert.ok(parseInt(element('gameWrapper').style.height)<=510);
window.innerWidth=3840;window.innerHeight=2160;document.fullscreenElement=element('gameWrapper');window.__test.fit();
assert.equal(parseInt(element('gameWrapper').style.height),2160,'Fullscreen must use all available height on 4K displays');
assert.equal(parseInt(element('gameWrapper').style.width),1350,'Fullscreen must preserve aspect ratio');
document.fullscreenElement=null;window.innerWidth=390;window.innerHeight=720;window.__test.fit();
// Sky Frontiers modes and rescue regression checks
element('expeditionBtn').click();window.startGame();
assert.equal(state().course.mode,'expedition');
assert.equal(window.__test.rescue(),false);
window.__test.game().checkpoint=80;
assert.equal(window.__test.rescue(),true);
assert.equal(window.__test.rescue(),false);
assert.equal(state().course.rescued,true);
window.__test.setAlt(220);window.advanceTime(17);
assert.equal(state().course.won,true);
assert.equal(state().mode,'game_over');
assert.equal(records.get('upjump-expedition-wins'),'1');
window.__test.win();assert.equal(records.get('upjump-expedition-wins'),'1');
element('overlayMenuBtn').click();element('endlessBtn').click();window.startGame();
window.__test.setAlt(220);window.advanceTime(17);
assert.equal(state().mode,'playing');assert.equal(state().course.mode,'endless');
assert.ok(window.__test.game().platforms.some(p=>p.risk),'Risk route must be generated');
// Campaign progression and deterministic first route
element('overlayMenuBtn').click();element('expeditionBtn').click();element('stageNext').click();window.startGame();
assert.equal(state().course.stage,1);assert.equal(state().course.goal,250);
const route=JSON.stringify(window.__test.game().platforms.map(p=>[p.x,p.y,p.type]));
window.startGame();assert.equal(JSON.stringify(window.__test.game().platforms.map(p=>[p.x,p.y,p.type])),route,'Campaign route must be replayable');
window.__test.game().starsCollected=100;window.__test.game().perfectLandings=100;
window.__test.setAlt(250);window.advanceTime(17);
assert.equal(state().course.medal,3);assert.equal(state().course.unlocked,2);
assert.equal(JSON.parse(records.get('upjump-campaign-medals'))[1],3);
element('playBtn').click();
assert.equal(state().mode,'game_over','A rapid tap after victory must keep the result on screen');
assert.equal(state().course.stage,1);
resultClock += 349;
element('playBtn').click();assert.equal(state().mode,'game_over','The full 350 ms guard must elapse');
resultClock += 1;
element('playBtn').click();assert.equal(state().course.stage,2);assert.equal(state().course.goal,280);
// Workshop purchases and one-time reward banking
element('overlayMenuBtn').click();window.__test.setWallet(100);
element('shopToggle').click();element('shopBuy').click();
assert.equal(state().economy.upgrades.magnet,1);assert.equal(state().economy.wallet,55);
element('shopBuy').click();assert.equal(state().economy.wallet,55,'Insufficient funds must not charge');
window.startGame();window.__test.game().starsCollected=10;window.__test.bank();
const banked=state().economy.wallet;window.__test.bank();assert.equal(state().economy.wallet,banked);
window.__test.game().stageIndex=4;window.__test.beginBoss();assert.equal(state().boss.hp,3);
assert.equal(window.__test.bossHit(),false,'Normal touch cannot hit boss');
for(let i=0;i<3;i++){window.__test.game().boss.cooldown=0;window.__test.game().boss.attackUsed=false;window.__test.player().boost=20;assert.equal(window.__test.bossHit(),true);}
assert.equal(state().course.won,true);assert.equal(state().boss.hp,0);
window.startGame();window.__test.game().stageIndex=9;window.__test.beginBoss();assert.equal(state().boss.maxHp,5);
for(let i=0;i<3;i++){window.__test.game().boss.invuln=0;window.__test.player().shield=0;window.__test.bossDamage();}
assert.equal(state().mode,'game_over');
// Simulate a physical Nova collision and projectile collision.
window.startGame();window.__test.game().stageIndex=4;window.__test.beginBoss();
let boss=window.__test.game().boss,p=window.__test.player(),cam=window.__test.game().camY;
p.x=200-p.w/2;p.y=cam+boss.y+15;p.boost=20;p.vy=-13;window.advanceTime(17);
assert.equal(state().boss.hp,2,'Nova contact must damage guardian');
p.shield=0;boss.invuln=0;p.boost=0;
boss.shots.push({x:p.x+p.w/2,y:p.y-cam+p.h/2,vx:0,vy:0});
window.advanceTime(17);assert.equal(state().boss.hearts,2,'Projectile collision must remove a heart');
window.__test.bossDamage();assert.equal(state().boss.hearts,2,'Invulnerability prevents double damage');
// Daily fixed course, once-per-day reward and persistent achievements.
element('overlayMenuBtn').click();element('dailyBtn').click();window.startGame();
assert.equal(state().course.mode,'daily');const dailyRoute=JSON.stringify(window.__test.game().platforms.map(p=>[p.x,p.y,p.type]));
window.startGame();assert.equal(JSON.stringify(window.__test.game().platforms.map(p=>[p.x,p.y,p.type])),dailyRoute);
window.__test.setAlt(state().daily.goal);window.advanceTime(17);
assert.equal(state().course.won,true);assert.equal(state().daily.reward,50);assert.ok(state().badges.includes('daily'));
resultClock += 350;
element('playBtn').click();assert.equal(state().course.mode,'daily');
assert.equal(state().mode,'playing','The daily replay must enter a new run');
window.__test.setAlt(state().daily.goal);window.advanceTime(17);assert.equal(state().daily.reward,0);
assert.equal(Object.keys(JSON.parse(records.get('upjump-daily-history'))).length,1);
// R10 stage map and music preferences.
element('overlayMenuBtn').click();element('expeditionBtn').click();element('mapToggle').click();
assert.equal(element('campaignMap').hidden,false);assert.equal(element('levelNode9').disabled,true);
element('levelNode9').click();assert.ok(state().course.stage<9,'Locked stage must remain inaccessible');
element('levelNode0').click();assert.equal(state().course.stage,0);
element('mapToggle').click();assert.equal(element('campaignMap').hidden,true);
assert.equal(state().music.tracks,3);element('musicBtn').click();assert.equal(state().music.enabled,false);assert.equal(records.get('upjump-music'),'0');
element('musicBtn').click();assert.equal(state().music.enabled,true);
// R11 wardrobe and physical hazard tests.
element('wardrobeToggle').click();window.__test.setWallet(1000);
const currentSuit=state().progression.suit;
for(let i=0;i<(5-currentSuit+7)%7;i++)element('wardrobeNext').click();
element('wardrobeBuy').click();assert.equal(state().progression.suit,5);assert.equal(state().economy.wallet,740);assert.ok(state().economy.ownedSuits.includes(5));
element('wardrobeBuy').click();assert.equal(state().economy.wallet,740);
assert.ok(JSON.parse(records.get('upjump-owned-suits')).includes(5));
element('wardrobeNext').click();element('wardrobeBuy').click();assert.equal(state().progression.suit,6);assert.equal(state().economy.wallet,360);
window.startGame();let wgame=window.__test.game();wgame.drones=[];wgame.stars=[];wgame.winds=[{x:wgame.player.x-10,y:wgame.player.y-60,w:100,h:160,dir:1,phase:0}];
window.advanceTime(17);assert.ok(state().hazardCounts.windHits>0,'Wind must affect player');
const hunter={x:wgame.player.x-100,y:wgame.player.y,w:36,h:22,vx:0,phase:0,kind:'hunter',dead:false};wgame.drones=[hunter];window.advanceTime(17);assert.ok(hunter.vx>0,'Hunter must steer toward player');
const orbit={x:30,y:wgame.player.y,w:36,h:22,vx:0,phase:0,homeY:wgame.player.y,kind:'orbit',dead:false};wgame.drones=[orbit];window.advanceTime(17);assert.ok(orbit.y!==orbit.homeY,'Orbiter must change altitude');
wgame.winds=[];wgame.drones=[];const treasure={x:170,y:400,w:60,h:15,type:'normal',vx:0,broken:false,alpha:1,phase:0,visible:1,recoil:0,springAnim:0,risk:true,treasure:true};wgame.platforms=[treasure];wgame.highestBounce=640;wgame.player.x=200-wgame.player.w/2;wgame.player.y=treasure.y-wgame.player.h-1;wgame.player.vx=0;wgame.player.vy=2;window.advanceTime(17);assert.equal(state().economy.bonusRoutes,1);
// R12 viewport and HUD regressions.
window.innerWidth=1100;window.innerHeight=1000;window.__test.fit();
assert.ok(parseInt(element('gameWrapper').style.width)+2*(176+24)<=1100,'Sidebars must not overflow desktop viewport');
window.innerWidth=320;window.innerHeight=420;window.__test.fit();
assert.ok(parseInt(element('gameWrapper').style.height)<=420);assert.ok(parseInt(element('gameWrapper').style.width)<=320);
assert.equal(state().portalPending,false);
assert.ok(html.indexOf('id="playBtn"')<html.indexOf('id="wardrobeToggle"'),'Primary play action precedes optional customization');
// R13 bonus route, quality and cloud save adapter.
element('overlayMenuBtn').click();element('bonusBtn').click();window.startGame();
assert.equal(state().course.mode,'bonus');assert.equal(state().course.goal,120);assert.equal(window.__test.game().drones.length,0);
window.__test.game().starsCollected=31;window.__test.setAlt(120);window.advanceTime(17);assert.equal(state().course.won,true);assert.equal(state().bonusBest,31);
element('overlayMenuBtn').click();element('qualityBtn').click();assert.equal(state().quality,'low');assert.ok(element('gameCanvas').width<=500);
element('qualityBtn').click();assert.equal(state().quality,'auto');
const cloudRecords=new Map([['upjump-wallet','500'],['upjump-best-alt','520'],['upjump-campaign-medals','[3,2,1]']]);
window.__test.cloud({getItem:k=>cloudRecords.get(k)??null,setItem:(k,v)=>cloudRecords.set(k,v)});
assert.equal(state().save.cloud,true);assert.equal(state().economy.wallet,500);assert.equal(state().course.unlocked,3);
element('langEnBtn').click();assert.equal(cloudRecords.get('upjump-lang'),'en');assert.equal(records.get('upjump-lang'),'tr','Cloud must not overwrite standalone save');
console.info('UpJump smoke test: portal compliance, DPR, i18n, WASD, Nova, audio, pause, ad hooks, and fixed-step physics passed');
