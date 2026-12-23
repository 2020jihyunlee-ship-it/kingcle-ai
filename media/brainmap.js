'use strict';
/* =====================================================================
   제2의 뇌 · 지식 그래프  (킹클 AI 익스텐션 탑재 / WebView 렌더 레이어)
   ---------------------------------------------------------------------
   웹 버전과 동일한 렌더 엔진. 차이점:
   - 비밀코드 게이트 없음 (익스텐션이 이미 접근 잠금)
   - graph.json fetch 대신 익스텐션에서 postMessage 로 데이터 수신
       extension → webview : { type:'load', graph:<graph.json|null> }
       graph 가 null/형식오류면 샘플로 폴백 (= 빈 상태 안내 표시)

   graph.json 스키마 (매니저 G가 생성):
   { source, topics:[{name,side:'L'|'R',hue}], nodes:[{title,topic}], edges:[{a,b}] }
   ===================================================================== */

const vscode = (typeof acquireVsCodeApi === 'function') ? acquireVsCodeApi() : null;

// ---------- 기본 토픽 (샘플 + 빈 상태용) ----------
const DEFAULT_TOPICS = [
  { name:'글쓰기', side:'L', hue:190 },
  { name:'철학',   side:'L', hue:202 },
  { name:'언어',   side:'L', hue:214 },
  { name:'심리학', side:'L', hue:226 },
  { name:'역사',   side:'L', hue:240 },
  { name:'음악',   side:'L', hue:254 },
  { name:'명상',   side:'L', hue:268 },
  { name:'코드',   side:'R', hue:184 },
  { name:'과학',   side:'R', hue:198 },
  { name:'수학',   side:'R', hue:210 },
  { name:'디자인', side:'R', hue:230 },
  { name:'예술',   side:'R', hue:250 },
  { name:'경제',   side:'R', hue:266 },
  { name:'생산성', side:'R', hue:284 },
];
const SAMPLE_NODE_COUNT = 1200;
const K_NEIGHBORS = 3;
const NEI_DIST = 0.085;
const BRIDGE_COUNT = 34;
const CLUSTER_DUR = 3.4;
const THOUGHT_PERIOD = 2.6;

// ---------- 뇌 반구 형태 (정규화 좌표, 디스크 합집합) ----------
const DISKS_R = [
  [0.46, 0.00, 0.40],
  [0.30, 0.24, 0.30],
  [0.58, 0.26, 0.27],
  [0.30,-0.24, 0.30],
  [0.60,-0.20, 0.26],
  [0.74, 0.04, 0.23],
  [0.18, 0.00, 0.24],
];
const FISSURE = 0.035;

function insideHemi(x, y){
  if (Math.abs(x) < FISSURE) return false;
  const ax = Math.abs(x);
  for (let i=0;i<DISKS_R.length;i++){
    const d = DISKS_R[i], dx = ax-d[0], dy = y-d[1];
    if (dx*dx + dy*dy < d[2]*d[2]) return true;
  }
  return false;
}

// ---------- util ----------
const clamp = (v,a,b)=> v<a?a:(v>b?b:v);
const lerp  = (a,b,t)=> a+(b-a)*t;
const easeOutCubic = t => 1-Math.pow(1-t,3);
function gaussian(){
  let u=0,v=0; while(u===0)u=Math.random(); while(v===0)v=Math.random();
  return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);
}

// =====================================================================
//  데이터
// =====================================================================
function normalizeGraph(g){
  if(g && g.topics && g.nodes){
    g.source = g.source || '연동 지식';
    g.edges = g.edges || [];
    return { data:g, isSample:false };
  }
  return { data: buildSample(), isSample:true };
}

function buildSample(){
  const topics = DEFAULT_TOPICS.map(t=>({...t}));
  const nodes = [];
  const per = Math.ceil(SAMPLE_NODE_COUNT / topics.length);
  const centers = computeTopicCenters(topics);
  topics.forEach((t,ti)=>{
    const [cx,cy] = centers[ti];
    let made=0, guard=0;
    while(made<per && guard<per*250){
      guard++;
      const x = cx + gaussian()*0.125;
      const y = cy + gaussian()*0.10;
      if(!insideHemi(x,y)) continue;
      if((t.side==='L') !== (x<0)) continue;
      nodes.push({ x, y, topic:ti, title:`${t.name} 노트 ${made+1}` });
      made++;
    }
  });
  nodes.length = Math.min(nodes.length, SAMPLE_NODE_COUNT);
  const edges = buildKNN(nodes);
  buildBridges(nodes, edges);
  return { source:'샘플 데이터', topics, nodes, edges, _placed:true };
}

function computeTopicCenters(topics){
  const sideCenters = { L:[], R:[] };
  ['L','R'].forEach(side=>{
    const cnt = topics.filter(t=>t.side===side).length;
    if(!cnt) return;
    const pool=[];
    let guard=0;
    while(pool.length < cnt*120 && guard<60000){
      guard++;
      const x = (Math.random()*1.9-0.95);
      const y = (Math.random()*1.4-0.7);
      if(!insideHemi(x,y)) continue;
      if((side==='L') !== (x<0)) continue;
      pool.push([x,y]);
    }
    const picked=[ pool[Math.floor(Math.random()*pool.length)] || [side==='L'?-0.4:0.4,0] ];
    while(picked.length<cnt){
      let best=null,bestD=-1;
      for(const p of pool){
        let md=1e9;
        for(const q of picked){ const dx=p[0]-q[0],dy=p[1]-q[1]; const d=dx*dx+dy*dy; if(d<md)md=d; }
        if(md>bestD){bestD=md;best=p;}
      }
      picked.push(best||[side==='L'?-0.4:0.4,0]);
    }
    sideCenters[side]=picked;
  });
  const idx={L:0,R:0};
  return topics.map(t=> sideCenters[t.side][idx[t.side]++] );
}

function placeNodes(topics, nodes){
  const centers = computeTopicCenters(topics);
  nodes.forEach(n=>{
    const ti = clamp(n.topic|0, 0, topics.length-1);
    const t = topics[ti];
    const [cx,cy] = centers[ti];
    let x,y,guard=0;
    do{
      x = cx + gaussian()*0.125;
      y = cy + gaussian()*0.10;
      guard++;
    } while(guard<200 && (!insideHemi(x,y) || ((t.side==='L')!==(x<0))));
    n.x=x; n.y=y; n.topic=ti;
  });
}

function buildKNN(nodes){
  const cell=NEI_DIST, grid=new Map();
  const key=(gx,gy)=>gx+','+gy;
  nodes.forEach((n,i)=>{
    const gx=Math.floor(n.x/cell), gy=Math.floor(n.y/cell), k=key(gx,gy);
    let a=grid.get(k); if(!a){a=[];grid.set(k,a);} a.push(i);
  });
  const edges=[], seen=new Set();
  const add=(a,b)=>{ if(a===b)return; const k=a<b?a+'_'+b:b+'_'+a;
    if(seen.has(k))return; seen.add(k); edges.push({a,b}); };
  nodes.forEach((n,i)=>{
    const gx=Math.floor(n.x/cell), gy=Math.floor(n.y/cell), cand=[];
    for(let ox=-1;ox<=1;ox++)for(let oy=-1;oy<=1;oy++){
      const a=grid.get(key(gx+ox,gy+oy)); if(!a)continue;
      for(const j of a){ if(j===i)continue;
        const dx=nodes[j].x-n.x, dy=nodes[j].y-n.y, d2=dx*dx+dy*dy;
        if(d2<NEI_DIST*NEI_DIST) cand.push([d2,j]);
      }
    }
    cand.sort((p,q)=>p[0]-q[0]);
    for(let c=0;c<Math.min(K_NEIGHBORS,cand.length);c++) add(i,cand[c][1]);
  });
  return edges;
}

function buildBridges(nodes, edges){
  const L=[], R=[];
  nodes.forEach((n,i)=>{
    if(n.x<0 && n.x>-0.24) L.push(i);
    else if(n.x>0 && n.x<0.24) R.push(i);
  });
  for(let s=L.length-1;s>0;s--){const j=Math.floor(Math.random()*(s+1));[L[s],L[j]]=[L[j],L[s]];}
  const usedR=new Set(); let made=0;
  for(const li of L){
    if(made>=BRIDGE_COUNT) break;
    let best=-1,bd=1e9;
    for(const ri of R){ if(usedR.has(ri))continue;
      const dy=Math.abs(nodes[ri].y-nodes[li].y); if(dy<bd){bd=dy;best=ri;} }
    if(best>=0 && bd<0.05){ usedR.add(best); edges.push({a:li,b:best,bridge:true}); made++; }
  }
}

// =====================================================================
//  앱
// =====================================================================
const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d', { alpha:false });

let TOPICS=[], NODES=[], EDGES=[];
let nodeEdges=[], glowSprites=[];
let bgCanvas=document.createElement('canvas');
let dpr=1, W=0, H=0, baseScale=1;
let zoom=1, panX=0, panY=0, breath=0;
let time=0, clusterStart=0, last=0;
let thoughtTimer=0, activeTopic=0;
let started=false;
const pulses=[];
let hoverNode=-1, hiNodes=new Set(), hiEdges=new Set();
let queryNodes=new Set();   // 검색·정리 결과 강조 노드
let dragging=false, dragMoved=false, lastMX=0, lastMY=0, mouseX=-999, mouseY=-999;

function setupData(graph){
  TOPICS = graph.topics;
  NODES  = graph.nodes;
  EDGES  = graph.edges || [];
  if(!graph._placed) placeNodes(TOPICS, NODES);
  EDGES.forEach(e=>{
    if(e.bridge===undefined){
      const xa=NODES[e.a]?.x, xb=NODES[e.b]?.x;
      e.bridge = (xa!==undefined && xb!==undefined && (xa<0)!==(xb<0));
    }
    e.len = Math.hypot((NODES[e.a].x-NODES[e.b].x),(NODES[e.a].y-NODES[e.b].y))||0.001;
  });
  NODES.forEach(n=>{ n.deg=0;
    n.sx0=(Math.random()*2-1)*1.15; n.sy0=(Math.random()*2-1)*0.75;
    n.tw=Math.random()*6.28; n.tws=0.6+Math.random()*1.0;
    n.px=n.sx0; n.py=n.sy0; n.sx=0; n.sy=0;
  });
  nodeEdges = NODES.map(()=>[]);
  EDGES.forEach((e,ei)=>{
    if(!NODES[e.a]||!NODES[e.b]) return;
    NODES[e.a].deg++; NODES[e.b].deg++;
    nodeEdges[e.a].push(ei); nodeEdges[e.b].push(ei);
  });
  NODES.forEach(n=>{ n.delay = Math.hypot(n.x,n.y)*0.6 + Math.random()*0.5; });
  glowSprites = TOPICS.map(t=>makeGlow(t.hue));
}

function makeGlow(hue){
  const s=64, c=document.createElement('canvas'); c.width=c.height=s;
  const g=c.getContext('2d');
  const grd=g.createRadialGradient(s/2,s/2,0,s/2,s/2,s/2);
  grd.addColorStop(0,   `hsla(${hue},95%,74%,1)`);
  grd.addColorStop(0.28,`hsla(${hue},92%,62%,0.5)`);
  grd.addColorStop(1,   `hsla(${hue},92%,55%,0)`);
  g.fillStyle=grd; g.fillRect(0,0,s,s);
  return c;
}

function buildBg(){
  bgCanvas.width=canvas.width; bgCanvas.height=canvas.height;
  const g=bgCanvas.getContext('2d'), w=canvas.width, h=canvas.height;
  const grd=g.createRadialGradient(w*0.5,h*0.45,0, w*0.5,h*0.45, Math.max(w,h)*0.78);
  grd.addColorStop(0,'#0a1124'); grd.addColorStop(1,'#03040c');
  g.fillStyle=grd; g.fillRect(0,0,w,h);
  const n=Math.round(w*h/6500);
  for(let i=0;i<n;i++){
    const x=Math.random()*w, y=Math.random()*h, r=Math.random()*1.1+0.2;
    g.globalAlpha=Math.random()*0.5+0.08;
    g.fillStyle=Math.random()<0.5?'#9fe9ff':'#c4b6ff';
    g.beginPath(); g.arc(x,y,r,0,6.2832); g.fill();
  }
  g.globalAlpha=1;
}

function w2s(wx,wy){
  const c=Math.cos(breath), s=Math.sin(breath);
  const rx=wx*c-wy*s, ry=wx*s+wy*c;
  return [ (W/2+panX+rx*baseScale*zoom)*dpr, (H/2+panY+ry*baseScale*zoom)*dpr ];
}
function s2w(mx,my){
  const x=(mx-W/2-panX)/(baseScale*zoom), y=(my-H/2-panY)/(baseScale*zoom);
  const c=Math.cos(-breath), s=Math.sin(-breath);
  return [x*c-y*s, x*s+y*c];
}

function resize(){
  dpr=Math.min(window.devicePixelRatio||1, 2);
  W=window.innerWidth; H=window.innerHeight;
  canvas.width=Math.round(W*dpr); canvas.height=Math.round(H*dpr);
  canvas.style.width=W+'px'; canvas.style.height=H+'px';
  baseScale=Math.min(W,H)*0.62;
  buildBg();
}

function spawnPulse(){
  if(pulses.length>60) return;
  const ni=Math.floor(Math.random()*NODES.length);
  const es=nodeEdges[ni]; if(!es||!es.length) return;
  const ei=es[Math.floor(Math.random()*es.length)];
  const e=EDGES[ei];
  const from=ni, to=(e.a===ni)?e.b:e.a;
  pulses.push({ ei, from, to, t:0, hops:3+Math.floor(Math.random()*4) });
}
function stepPulse(p,dt){
  p.t += dt*(0.34/EDGES[p.ei].len);
  if(p.t>=1){
    p.hops--;
    if(p.hops<=0){ p.dead=true; return; }
    const node=p.to, es=nodeEdges[node].filter(x=>x!==p.ei);
    if(!es.length){ p.dead=true; return; }
    const nei=es[Math.floor(Math.random()*es.length)], e=EDGES[nei];
    p.ei=nei; p.from=node; p.to=(e.a===node)?e.b:e.a; p.t-=1;
  }
}

function setHover(idx){
  if(idx===hoverNode) return;
  hoverNode=idx; hiNodes.clear(); hiEdges.clear();
  if(idx>=0){
    hiNodes.add(idx);
    for(const ei of nodeEdges[idx]){ hiEdges.add(ei);
      const e=EDGES[ei]; hiNodes.add(e.a===idx?e.b:e.a); }
  }
  updateTip();
}

function update(dt){
  time+=dt;
  breath = 0.1*Math.sin(time*0.5);
  for(const n of NODES){
    const p=clamp((time-clusterStart-n.delay)/CLUSTER_DUR,0,1);
    const e=easeOutCubic(p);
    n.px=lerp(n.sx0,n.x,e); n.py=lerp(n.sy0,n.y,e);
    n._settle=p;
  }
  thoughtTimer+=dt;
  if(thoughtTimer>=THOUGHT_PERIOD){ thoughtTimer-=THOUGHT_PERIOD; activeTopic=(activeTopic+1)%TOPICS.length; }
  if(time-clusterStart>2.6 && Math.random()<dt/0.1) spawnPulse();
  for(const p of pulses) stepPulse(p,dt);
  for(let i=pulses.length-1;i>=0;i--) if(pulses[i].dead) pulses.splice(i,1);
}

function draw(){
  ctx.globalCompositeOperation='source-over';
  ctx.drawImage(bgCanvas,0,0);
  for(const n of NODES){ const s=w2s(n.px,n.py); n.sx=s[0]; n.sy=s[1]; }
  const settle = clamp((time-clusterStart-1.2)/2.0, 0, 1);
  const edgeA = settle*0.5;
  ctx.globalCompositeOperation='lighter';
  if(edgeA>0.01){
    ctx.lineWidth=Math.max(0.6,dpr*0.7);
    ctx.strokeStyle=`rgba(110,175,255,${edgeA*0.16})`;
    ctx.beginPath();
    for(let i=0;i<EDGES.length;i++){
      const e=EDGES[i]; if(e.bridge||hiEdges.has(i)) continue;
      const a=NODES[e.a], b=NODES[e.b];
      ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy);
    }
    ctx.stroke();
    ctx.lineWidth=Math.max(0.8,dpr*1.0);
    ctx.strokeStyle=`rgba(190,150,255,${edgeA*0.4})`;
    ctx.beginPath();
    for(let i=0;i<EDGES.length;i++){
      const e=EDGES[i]; if(!e.bridge||hiEdges.has(i)) continue;
      const a=NODES[e.a], b=NODES[e.b];
      ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy);
    }
    ctx.stroke();
  }
  if(hiEdges.size){
    ctx.lineWidth=Math.max(1.1,dpr*1.4);
    ctx.strokeStyle='rgba(150,210,255,0.75)';
    ctx.beginPath();
    for(const ei of hiEdges){ const e=EDGES[ei], a=NODES[e.a], b=NODES[e.b];
      ctx.moveTo(a.sx,a.sy); ctx.lineTo(b.sx,b.sy); }
    ctx.stroke();
  }
  for(const p of pulses){
    const a=NODES[p.from], b=NODES[p.to];
    const x=lerp(a.sx,b.sx,p.t), y=lerp(a.sy,b.sy,p.t);
    const t=TOPICS[NODES[p.from].topic];
    const r=8*dpr;
    ctx.globalAlpha=0.9;
    drawSprite(NODES[p.from].topic, x, y, r);
    ctx.globalAlpha=1;
    ctx.strokeStyle=`hsla(${t.hue},95%,72%,0.85)`;
    ctx.lineWidth=dpr*1.3;
    const tt=clamp(p.t-0.10,0,1);
    ctx.beginPath(); ctx.moveTo(lerp(a.sx,b.sx,tt),lerp(a.sy,b.sy,tt)); ctx.lineTo(x,y); ctx.stroke();
  }
  const thoughtEnv=Math.sin(Math.PI*thoughtTimer/THOUGHT_PERIOD);
  for(let i=0;i<NODES.length;i++){
    const n=NODES[i];
    if(n._settle<=0) continue;
    const tw=0.82+0.18*Math.sin(time*n.tws+n.tw);
    let r=(3.2+Math.min(n.deg,9)*0.62)*dpr*tw;
    if(n.topic===activeTopic) r*= (1+thoughtEnv*0.9);
    if(hiNodes.has(i)) r*=1.55;
    if(queryNodes.has(i)) r*=1.85;
    drawSprite(n.topic, n.sx, n.sy, r*n._settle);
  }
  // 검색 결과 링
  if(queryNodes.size){
    const ring=0.5+0.5*Math.sin(time*3.2);
    for(const i of queryNodes){
      const n=NODES[i]; if(!n||n._settle<0.4) continue;
      const t=TOPICS[n.topic];
      ctx.strokeStyle=`hsla(${t.hue},100%,80%,${0.35+ring*0.5})`;
      ctx.lineWidth=dpr*1.6;
      ctx.beginPath(); ctx.arc(n.sx,n.sy,(7+ring*3)*dpr,0,6.2832); ctx.stroke();
    }
  }
  for(let i=0;i<NODES.length;i++){
    const n=NODES[i]; if(n._settle<0.6) continue;
    const t=TOPICS[n.topic];
    ctx.fillStyle=`hsla(${t.hue},100%,${hiNodes.has(i)?92:84}%,${0.9*n._settle})`;
    const cr=(hiNodes.has(i)?2.1:1.25)*dpr;
    ctx.beginPath(); ctx.arc(n.sx,n.sy,cr,0,6.2832); ctx.fill();
  }
  ctx.globalCompositeOperation='source-over';
  ctx.textAlign='center'; ctx.textBaseline='middle';
  const labA=clamp((time-clusterStart-2.2)/1.5,0,1);
  if(labA>0.02){
    for(let ti=0;ti<TOPICS.length;ti++){
      const t=TOPICS[ti];
      let mx=0,my=0,c=0;
      for(const n of NODES){ if(n.topic===ti){mx+=n.x;my+=n.y;c++;} }
      if(!c) continue;
      const s=w2s(mx/c,my/c);
      const on=(ti===activeTopic);
      ctx.font=`${on?700:500} ${(on?14:12.5)*dpr}px 'Noto Sans KR', sans-serif`;
      ctx.fillStyle=`hsla(${t.hue},80%,${on?86:74}%,${labA*(on?0.95:0.5)})`;
      ctx.shadowColor=`hsla(${t.hue},90%,60%,${labA*0.9})`;
      ctx.shadowBlur=(on?16:8)*dpr;
      ctx.fillText(t.name, s[0], s[1]);
      ctx.shadowBlur=0;
    }
  }
}

function drawSprite(topic, x, y, r){
  const sp=glowSprites[topic]; if(!sp) return;
  ctx.drawImage(sp, x-r, y-r, r*2, r*2);
}

function frame(now){
  if(!last) last=now;
  const dt=Math.min((now-last)/1000, 0.05); last=now;
  update(dt); draw();
  requestAnimationFrame(frame);
}

function hitTest(){
  if(dragging){ return; }
  const mxD=mouseX*dpr, myD=mouseY*dpr, th=(16*dpr)*(16*dpr);
  let best=-1, bd=th;
  for(let i=0;i<NODES.length;i++){
    const n=NODES[i]; const dx=n.sx-mxD, dy=n.sy-myD, d=dx*dx+dy*dy;
    if(d<bd){bd=d;best=i;}
  }
  setHover(best);
}

const tip=document.getElementById('tip');
function updateTip(){
  if(hoverNode<0){ tip.classList.remove('show'); return; }
  const n=NODES[hoverNode], t=TOPICS[n.topic];
  tip.querySelector('.dot').style.color=`hsl(${t.hue},90%,65%)`;
  tip.querySelector('.t-topic-name').textContent=t.name;
  tip.querySelector('.t-title').textContent=n.title||'(제목 없음)';
  tip.querySelector('.t-deg-n').textContent=n.deg;
  tip.classList.add('show');
  const x=Math.min(mouseX+16, W-250), y=Math.min(mouseY+16, H-90);
  tip.style.left=x+'px'; tip.style.top=y+'px';
}

canvas.addEventListener('mousemove', e=>{
  mouseX=e.clientX; mouseY=e.clientY;
  if(dragging){
    panX+=e.clientX-lastMX; panY+=e.clientY-lastMY;
    lastMX=e.clientX; lastMY=e.clientY; dragMoved=true;
  } else { hitTest(); if(hoverNode>=0) updateTip(); }
});
canvas.addEventListener('mousedown', e=>{
  dragging=true; dragMoved=false; lastMX=e.clientX; lastMY=e.clientY;
  canvas.classList.add('dragging'); setHover(-1);
});
window.addEventListener('mouseup', ()=>{ dragging=false; canvas.classList.remove('dragging'); });
canvas.addEventListener('mouseleave', ()=>{ mouseX=-999;mouseY=-999; setHover(-1); });

canvas.addEventListener('wheel', e=>{
  e.preventDefault();
  const mx=e.clientX, my=e.clientY;
  const wx=(mx-W/2-panX)/(baseScale*zoom), wy=(my-H/2-panY)/(baseScale*zoom);
  const nz=clamp(zoom*Math.exp(-e.deltaY*0.0015), 0.4, 6);
  panX=mx-W/2-wx*baseScale*nz; panY=my-H/2-wy*baseScale*nz; zoom=nz;
},{passive:false});

let touchId=null;
canvas.addEventListener('touchstart', e=>{
  if(e.touches.length===1){ touchId=e.touches[0].identifier;
    lastMX=e.touches[0].clientX; lastMY=e.touches[0].clientY; dragging=true; }
},{passive:true});
canvas.addEventListener('touchmove', e=>{
  if(!dragging) return;
  const t=[...e.touches].find(t=>t.identifier===touchId); if(!t) return;
  panX+=t.clientX-lastMX; panY+=t.clientY-lastMY; lastMX=t.clientX; lastMY=t.clientY;
},{passive:true});
canvas.addEventListener('touchend', ()=>{ dragging=false; });

document.getElementById('replay').addEventListener('click', ()=>{
  clusterStart=time; pulses.length=0;
  for(const n of NODES){ n.sx0=(Math.random()*2-1)*1.15; n.sy0=(Math.random()*2-1)*0.75; }
});

// ---------- 토픽 교정 (우클릭 → 학습) ----------
const topicMenu=document.getElementById('topicMenu');
function pickNodeAt(cx,cy){
  const mxD=cx*dpr,myD=cy*dpr,th=(18*dpr)*(18*dpr); let best=-1,bd=th;
  for(let i=0;i<NODES.length;i++){ const n=NODES[i]; const dx=n.sx-mxD,dy=n.sy-myD,d=dx*dx+dy*dy; if(d<bd){bd=d;best=i;} }
  return best;
}
function openTopicMenu(ni,x,y){
  const n=NODES[ni]; if(!n) return;
  topicMenu.innerHTML='';
  const head=document.createElement('div'); head.className='tm-head';
  head.textContent=`"${(n.title||'노드').slice(0,24)}" 토픽 변경 — 매니저 G가 학습합니다`;
  topicMenu.appendChild(head);
  TOPICS.forEach((t,ti)=>{
    const it=document.createElement('div'); it.className='tm-item';
    const dot=document.createElement('span'); dot.className='dot'; dot.style.color=`hsl(${t.hue},90%,63%)`;
    it.appendChild(dot); it.appendChild(document.createTextNode(t.name + (ti===n.topic?' ✓':'')));
    it.addEventListener('click', ()=>{ reassign(ni,ti); closeTopicMenu(); });
    topicMenu.appendChild(it);
  });
  topicMenu.style.left=Math.min(x,W-190)+'px';
  topicMenu.style.top=Math.min(y,H-280)+'px';
  topicMenu.classList.add('show');
}
function closeTopicMenu(){ topicMenu.classList.remove('show'); }
function reassign(ni,ti){
  const n=NODES[ni]; if(!n) return;
  n.topic=ti; // 즉시 재색칠
  if(vscode) vscode.postMessage({ type:'correct', nodeIndex:ni, title:n.title, topic:ti });
}
canvas.addEventListener('contextmenu', e=>{
  e.preventDefault();
  const ni=pickNodeAt(e.clientX,e.clientY);
  if(ni>=0) openTopicMenu(ni,e.clientX,e.clientY); else closeTopicMenu();
});
window.addEventListener('mousedown', e=>{ if(!topicMenu.contains(e.target)) closeTopicMenu(); });

window.addEventListener('resize', resize);

function buildLegend(){
  const L=document.getElementById('legendL'), R=document.getElementById('legendR');
  L.querySelectorAll('.row').forEach(e=>e.remove());
  R.querySelectorAll('.row').forEach(e=>e.remove());
  TOPICS.forEach(t=>{
    const row=document.createElement('div'); row.className='row';
    row.innerHTML=`<span class="dot" style="color:hsl(${t.hue},90%,63%)"></span>${t.name}`;
    (t.side==='L'?L:R).appendChild(row);
  });
}

// =====================================================================
//  데이터 수신 → 시작
// =====================================================================
function startApp(graph, isSample){
  setupData(graph);
  buildLegend();
  document.getElementById('srcCount').textContent = `노드 ${NODES.length} · 연결 ${EDGES.length}`;
  document.getElementById('srcLabel').textContent =
    isSample ? '샘플 데이터 (아직 연동된 지식 없음)' : (graph.source || '연동 지식');
  document.getElementById('empty').classList.toggle('show', !!isSample);
  clusterStart=0; time=0; last=0;
  document.getElementById('boot').classList.add('gone');
  if(!started){ started=true; requestAnimationFrame(frame); }
}

function loadFrom(graphJson){
  const { data, isSample } = normalizeGraph(graphJson);
  startApp(data, isSample);
}

// ---------- 검색·정리 UI ----------
const askInput=document.getElementById('askInput');
const askBtn=document.getElementById('askBtn');
const answerBox=document.getElementById('answer');
const answerQ=answerBox.querySelector('.a-q');
const answerBody=answerBox.querySelector('.a-body');
answerBox.querySelector('.a-x').addEventListener('click', ()=>{
  answerBox.classList.remove('show'); queryNodes.clear();
});
function ask(){
  const q=(askInput.value||'').trim(); if(!q || !vscode) return;
  askBtn.disabled=true;
  answerQ.textContent='Q · '+q;
  answerBody.innerHTML='<span class="a-loading">매니저 G가 지식을 정리하는 중…</span>';
  answerBox.classList.add('show');
  vscode.postMessage({ type:'query', q });
}
askBtn.addEventListener('click', ask);
askInput.addEventListener('keydown', e=>{ if(e.key==='Enter') ask(); });

window.addEventListener('message', e=>{
  const m=e.data||{};
  if(m.type==='load'){ loadFrom(m.graph); return; }
  if(m.type==='answer'){
    askBtn.disabled=false;
    answerQ.textContent='Q · '+(m.q||'');
    answerBody.textContent=m.text||'';
    answerBox.classList.add('show');
    queryNodes = new Set(Array.isArray(m.nodeIndices)?m.nodeIndices:[]);
    if(queryNodes.size) focusNodes(queryNodes);
  }
});

// 검색 결과 노드들이 화면에 들어오도록 줌/팬 맞춤
function focusNodes(set){
  let minx=1e9,miny=1e9,maxx=-1e9,maxy=-1e9,c=0;
  for(const i of set){ const n=NODES[i]; if(!n)continue;
    minx=Math.min(minx,n.x);miny=Math.min(miny,n.y);maxx=Math.max(maxx,n.x);maxy=Math.max(maxy,n.y);c++; }
  if(!c) return;
  const cx=(minx+maxx)/2, cy=(miny+maxy)/2;
  const spanX=Math.max(maxx-minx,0.25), spanY=Math.max(maxy-miny,0.25);
  const want=clamp(0.8/Math.max(spanX,spanY), 0.6, 3);
  zoom=want; panX=-cx*baseScale*zoom; panY=-cy*baseScale*zoom;
}

(function init(){
  resize();
  if(vscode){
    vscode.postMessage({ type:'ready' });
    // 익스텐션이 2초 내 응답 없으면 샘플로 폴백
    setTimeout(()=>{ if(!started) loadFrom(null); }, 2000);
  } else {
    loadFrom(null);
  }
})();
