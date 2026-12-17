import { throwAt, chooseTarget } from '../js/bot.js';
import { val, label } from '../js/board.js';
import { checkouts } from '../js/checkout.js';
import { newMatch, replay, addVisit, visitFromDarts, visitFromTotal, undo, avg } from '../js/game.js';
import assert from 'node:assert';
// checkout sanity
const show = r => checkouts(r,3,'double',1)[0]?.text;
for (const r of [170,167,164,161,160,158,141,121,100,99,82,81,61,50,41,40,32,3,2]) console.log(r, show(r));
assert.equal(show(170),'T20 T20 Bull'); assert.equal(show(40),'D20'); assert.equal(checkouts(169).length,0);
assert.equal(checkouts(1).length,0);
// game engine
const m = newMatch({start:101, legs:2, players:[{name:'A'},{name:'B'}]});
let s = replay(m);
s = addVisit(m, visitFromTotal(s, 60)); // A 41
s = addVisit(m, visitFromTotal(s, 100)); // B 1 -> bust
assert.equal(s.players[1].rest, 101);
s = addVisit(m, visitFromDarts(s, [{m:1,n:9},{m:2,n:16}]));
assert.equal(s.players[0].legs, 1); assert.equal(m.legs.length, 2); assert.equal(s.current, 1);
undo(m); s = replay(m); assert.equal(s.players[0].legs,0); assert.equal(s.players[0].rest,41);
const bad = visitFromTotal(s, 179); assert(bad.error);
console.log('engine ok');
// calibrate bot sigma
function playLeg(sigma){ let rest=501, darts=0, pts=0;
  while(rest>0 && darts<300){ let r=rest; const start=rest; let bust=false;
    for(let d=0; d<3; d++){ const t=chooseTarget(r,3-d); const h=throwAt(t,sigma).throw; darts++; const nr=r-val(h);
      if(nr<0||nr===1||(nr===0&&h.m!==2)){bust=true;break;} r=nr; if(r===0)break; }
    if(!bust) rest=r; }
  return {darts, pts:501}; }
for (const sg of process.argv.slice(2).map(Number)) { let D=0,P=0; for(let i=0;i<3000;i++){const l=playLeg(sg);D+=l.darts;P+=l.pts;} console.log('sigma',sg,'avg',(P/D*3).toFixed(1),'darts/leg',(D/3000).toFixed(1)); }
