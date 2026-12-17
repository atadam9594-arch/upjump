import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('public/index.html','utf8');
const body=html.split('function firstLandingGuide(g) {')[1].split('\nfunction drawLandingGuide')[0];
const guide=vm.runInNewContext('(function firstLandingGuide(g) {'+body+')',{MODES:{PLAY:'play'}});
test('opening guide persists during steering, then stops after landing or timeout',()=>{
 const target={openingMarker:true,y:474},other={};
 const g={mode:'play',openingGuide:true,frame:26,highestBounce:640,movedOnce:true,platforms:[other,target]};
 assert.equal(guide(g),target);target.visited=true;assert.equal(guide(g),null);target.visited=false;
 for(const state of [{highestBounce:392},{frame:361},{boss:true},{openingGuide:false},{rescued:true},{mode:'over'},{checkpoint:1}])assert.equal(guide({...g,...state}),null);
 assert.match(html,/openingGuide:totalRuns<=3.*selectedMode==='expedition'/);
});
