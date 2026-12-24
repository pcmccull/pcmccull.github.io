const E=require('../engine.js'),a=require('assert');
// rules
let p={marks:[[],[],[],[]],boots:0,stumbles:0},no=[false,false,false,false];
a.deepEqual(E.callMoves(p,no,[3,3,1,1,1,1]).map(m=>[m.k,m.i]),[[0,0],[0,8],[1,2],[2,4],[3,5]]); // summit 6 on Fern barred
p.marks[0]=[0];a(!E.callMoves(p,no,[3,3,1,1,1,1]).some(m=>m.k==0&&m.i==0));
p.marks[1]=[0,1,2,3,4];a(E.callMoves(p,no,[3,3,1,1,1,1]).some(m=>m.k==1&&m.i==11));
a(!E.callMoves(p,[false,true,false,false],[3,3,1,1,1,1]).some(m=>m.k==1));
let r=E.play(p,no,[3,3,1,1,1,1],{c:[0,0],e:[]},true);a.equal(r.p.stumbles,1); // illegal = pass = stumble
a.equal(E.play(p,no,[3,3,1,1,1,1],{c:[]},false).p.stumbles,0);
let b={marks:[[],[],[],[]],boots:1,stumbles:0};let q=E.play(b,no,[3,4,1,1,1,1],{c:[0,0]},false);a.equal(q.p.boots,0);
a.equal(E.score({marks:[[0,4],[0],[0],[0]],stumbles:1}).total,3+3+1-4);
// sims by size
for(const n of [2,6,8,10]){let T=0,S=0,mx=0,st=0,hi=0,lo=1e9,N=400;for(let g=0;g<N;g++){
 const ids=[...Array(n)].map((_,i)=>'b'+i);const s=E.replay({order:ids,bots:ids.map(id=>({id})),seed:'s'+g},{});
 a.equal(s.phase,'over');T+=s.t;mx=Math.max(mx,s.t);const sc=ids.map(i=>E.score(s.P[i]).total);S+=sc.reduce((x,y)=>x+y)/n;hi=Math.max(hi,...sc);lo=Math.min(lo,...sc);if(s.closed.filter(Boolean).length<2)st++}
 console.log(n,'players: turns',(T/N).toFixed(1),'max',mx,'avg score',(S/N).toFixed(1),'range',lo,hi,'ended by stumbles',st/N)}
// human + substitution
let g={order:['h','b'],bots:[{id:'b'}],seed:'x'},s={h:{rolls:{},log:{}}};
a.equal(E.replay(g,s).phase,'roll');s.h.rolls[0]=[1,2,3,4,5,6];a.equal(E.replay(g,s).phase,'move');
s.h.log[0]={c:[],e:[]};let z=E.replay(g,s);a.equal(z.t,1);a.equal(z.P.h.stumbles,1);
g.sub={h:{1:1}};a.equal(E.replay(g,s).phase,'over');g.sub.h[3]=0;a.equal(E.replay(g,s).t,3);
s.h.log[1]='junk';s.h.rolls[2]='x';E.replay(g,s);console.log('ok')
