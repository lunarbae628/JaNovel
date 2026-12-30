import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const {PI,sin,cos}=Math, tan='#ffc873', cream='#fffafd', navy='#172951', blue='#316bf4', ink='#131930', sky='#96d2ff';
const materials=new Map(), sphere=new T.SphereGeometry(1,44,28);
function paint(c,shine=.62){
  if(typeof c!=='string')return c;
  const key=c+shine;
  if(!materials.has(key))materials.set(key,new T.MeshStandardMaterial({color:c,roughness:shine}));
  return materials.get(key);
}
function child(p,o,x=0,y=0,z=0){
  p.add(o);o.position.set(x,y,z);return o;
}
const group=(p,...xyz)=>child(p,new T.Group(),...xyz);
function mesh(p,geo,c,...xyz){
  const m=new T.Mesh(geo,paint(c));m.castShadow=m.receiveShadow=true;
  return child(p,m,...xyz);
}
function ball(p,c,x,y,z,w,h=w,d=h){
  const m=mesh(p,sphere,c,x,y,z);m.scale.set(w,h,d);return m;
}
function box(p,c,x,y,z,w,h,d,r=.04){
  return mesh(p,new RoundedBoxGeometry(w,h,d,3,r),c,x,y,z);
}
function cyl(p,c,x,y,z,r,h,r2=r){
  return mesh(p,new T.CylinderGeometry(r,r2,h,48),c,x,y,z);
}
function tube(p,c,r,points){
  const path=new T.CatmullRomCurve3(points.map(pt=>new T.Vector3(...pt)));
  return mesh(p,new T.TubeGeometry(path,32,r,10,false),c);
}
function torus(p,c,x,y,z,r,w,arc=2*PI){
  return mesh(p,new T.TorusGeometry(r,w,12,60,arc),c,x,y,z);
}
// 소품 그림자는 캐릭터의 움직임과 분리한다.
const shadeTexture=(()=>{
  const cv=document.createElement('canvas');cv.width=cv.height=160;
  const ctx=cv.getContext('2d'),g=ctx.createRadialGradient(80,80,0,80,80,80);
  for(const [at,alpha] of [[0,.8],[.35,.54],[.6,.23],[.86,.04],[1,0]])g.addColorStop(at,'rgba(0,0,0,'+alpha+')');
  ctx.fillStyle=g;ctx.fillRect(0,0,160,160);return new T.CanvasTexture(cv);
})();
function shade(p,x,y,z,w,d,opacity=.4){
  const m=child(p,new T.Mesh(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({color:'#15295b',alphaMap:null,map:shadeTexture,transparent:true,depthWrite:false,opacity})),x,y,z);
  m.rotation.x=-PI/2;return m;
}
function mic(p,x,y,z){
  const stand=group(p,x,y,z);
  shade(stand,0,.012,0,1.4,1.02,.42);
  cyl(stand,navy,0,.052,0,.32,.078,.35);
  cyl(stand,'#6aa5ff',0,.1,0,.25,.045,.31);
  cyl(stand,navy,0,.35,0,.056,.53);
  const m=group(stand,0,.98,0);m.rotation.z=-.24;
  tube(m,navy,.041,[[-.327,.04,0],[-.322,-.27,0],[-.21,-.416,0],[0,-.455,0],[.21,-.416,0],[.322,-.27,0],[.327,.04,0]]);
  for(const s of [-1,1])cyl(m,sky,.306*s,-.1,0,.076,.105).rotation.z=PI/2;
  mesh(m,new T.CapsuleGeometry(.237,.36,10,32),paint(blue,.3),0,0,0);
  cyl(m,'#7fc9ff',0,-.14,0,.241,.045);
  for(let i=0;i<4;i++)box(m,'#153578',0,.27-i*.088,.21-(i===0?.02:0),.247,.038,.057,.02);
  ball(m,'#bbe3ff',0,-.245,.224,.033,.033,.014);
  return m;
}
function character(root){
  const body=group(root,0,0,0);
  ball(body,cream,0,.705,0,.946,.77,.84);
  const head=group(body,0,1.65,0);
  const geo=new T.SphereGeometry(1,72,48),pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++){
    const y=pos.getY(i),f=1-.14*y+.084*Math.exp(-((y+.32)**2)/.13);
    pos.setXYZ(i,pos.getX(i)*1.235*f,y*1.055,pos.getZ(i)*f);
  }
  geo.computeVertexNormals();
  mesh(head,geo,'#fffafa',0,0,0);
  const eyes=[];
  for(const s of [-1,1]){
    const ear=group(head,.909*s,.688,-.035);ear.rotation.z=-s*.62;ear.rotation.y=s*.22;
    ball(ear,cream,0,0,0,.311,.353,.233);
    ball(ear,'#ffaaa2',0,.03,.088,.224,.251,.174);
    const side=group(head,.375*s,.035,.965);side.rotation.y=s*.225;
    eyes.push(side);
    ball(side,paint(ink,.2),0,0,0,.085,.107,.055);
    ball(side,'#ffffff',-.023,.035,.048,.023);
    const blush=ball(head,'#ff9c9f',s*.702,-.18,.907,.178,.086,.038);
    blush.rotation.y=s*.455;
    ball(body,cream,s*.598,.175,.65,.347,.176,.299);
  }
  const smile=group(head,0,-.085,1.092);
  tube(smile,ink,.026,[[-.138,.021,0],[-.095,-.047,0],[-.049,-.054,.001],[0,.004,.002],[.05,-.054,.001],[.095,-.047,0],[.138,.021,0]]);
  const open=ball(smile,ink,0,-.048,.016,.084,.066,.022);
  const tongue=ball(smile,'#ff9089',0,-.082,.038,.052,.029,.013);
  const hat=group(head,-.416,.94,-.043);
  hat.rotation.z=.29;hat.rotation.x=-.089;
  ball(hat,'#121f42',0,-.038,0,.707,.175,.658);
  const band=torus(hat,blue,0,-.034,0,.651,.067);band.rotation.x=PI/2;
  ball(hat,paint('#1c2e5c',.83),-.058,.129,-.032,.894,.307,.792);
  tube(hat,navy,.05,[[0,.366,0],[-.025,.5,.09],[-.114,.55,.128]]);
  ball(hat,navy,-.112,.55,.128,.05);
  return {body,head,hat,eyes,open,tongue};
}
function notebook(root){
  const book=group(root,0,.64,1.35);
  // 책장을 넘길 때 책등은 고정하고 바깥쪽 모서리로 갈수록 휘게 한다.
  for(const s of [-1,1]){
    const half=group(book);half.rotation.y=s*.34;
    box(half,blue,s*.504,0,.028,1.045,1.06,.108,.05);
    box(half,'#bcd2ff',s*.499,.018,-.038,.986,.997,.08,.037);
    box(half,cream,s*.5,.063,-.082,.971,1.025,.043,.018);
    box(half,'#b0caee',s*.51,.571,-.045,.89,.032,.074,.012);
    if(s===1){
      box(half,tan,.71,.507,.087,.165,.20,.049,.013);
      box(half,'#f7fcff',.438,.19,.095,.416,.066,.021,.009);
      box(half,'#b6dafe',.385,.043,.095,.31,.037,.021,.009);
    }
    const hand=group(half,s*.961,-.071,.115);hand.rotation.z=s*.24;
    ball(hand,cream,0,0,0,.236,.20,.212);
  }
  mesh(book,new T.CapsuleGeometry(.087,.956,6,16),'#2454ce',0,0,.04);
  const geom=new T.PlaneGeometry(.95,.954,14,14),a=geom.attributes.position;
  const leaf=mesh(book,geom,new T.MeshStandardMaterial({color:'#d6e7ff',side:T.DoubleSide,roughness:.6}));
  const base=a.array.slice();
  function flip(phase){
    leaf.visible=phase>0&&phase<1;if(!leaf.visible)return;
    for(let i=0;i<a.count;i++){
      const u=base[3*i]+.475,v=base[i*3+1],t=.33+(PI-.66)*phase+.49*sin(PI*phase)*(u-.5+v*.3);
      a.setXYZ(i,u*cos(t),v+.065+sin(PI*phase)*u*.58,-.103-u*sin(t)*.204+sin(PI*phase)*.1);
    }
    a.needsUpdate=true;geom.computeVertexNormals();
  }
  return {book,flip};
}

function props(root){
  const deck=group(root,1.625,.009,.46);deck.rotation.y=-.33;
  shade(deck,0,0,0,2.1,2.3);
  for(let i=0;i<3;i++){
    const b=group(deck,0,.116+i*.205,0);b.rotation.y=[.056,-.094,.025][i];
    const c=['#4063be','#ffb64a','#649aff'][i];
    box(b,c,0,0,0,1.02,.21,1.33,.075);
    box(b,'#f5f9ff',-.04,0,.044,.913,.124,1.29,.032);
    box(b,c,.098,-.003,.71,.14,.128,.02,.01);
  }
  const pen=group(deck,0,.728,.25);pen.rotation.z=-1.571;pen.rotation.x=.085;pen.rotation.y=.53;
  mesh(pen,new T.CapsuleGeometry(.076,1.013,8,20),tan,0,0,0);
  cyl(pen,navy,0,-.475,0,.078,.064);
  cyl(pen,'#fee5bc',0,-.599,0,.076,.186,.021);
  cyl(pen,ink,0,-.724,0,.029,.073,.006);

}
export {group,ball,box,cyl,tube,torus};

function makeScene(){
  const scene=new T.Scene(),root=group(scene),cam=new T.OrthographicCamera(-3.08,3.08,2.19,-2.19,.1,30);
  cam.position.set(0,4.04,11);cam.lookAt(0,1.53,0);
  const hemi=new T.HemisphereLight(0xfffcf4,0xc2d5fe,1.27);scene.add(hemi);
  const key=child(scene,new T.DirectionalLight(0xfff3ed,1.94),-3.8,7,5);
  key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.normalBias=.018;key.shadow.bias=-.00026;
  Object.assign(key.shadow.camera,{left:-3.4,right:3.4,top:3.7,bottom:-3.3,near:1,far:17});key.shadow.camera.updateProjectionMatrix();
  child(scene,new T.DirectionalLight(0xd2e2ff,2.43),4,3,-4);
  child(scene,new T.DirectionalLight(0xd9e9ff,.45),3.5,.55,3);

  const actors=group(root,0,.17,0);
  const base=cyl(root,'#2d53a8',0,.063,0,2.76,.126,2.77);base.scale.z=.765;
  cyl(root,'#93bdf8',0,.14,0,2.765,.062).scale.z=.767;
  cyl(root,'#c3daff',0,.182,0,2.739,.05).scale.z=.75;
  const {body,head,eyes,open,tongue,hat}=character(actors);
  const record=notebook(actors);
  const micHead=mic(actors,-1.799,0,.653);
  shade(actors,0,.055,.4,3.55,3.15,.67);
  props(actors);
  const bubble=group(actors,1.776,2.862,.247);
  const mat=paint('#d4e8ff',.48);
  ball(bubble,mat,0,0,0,.457,.414,.2);
  ball(bubble,mat,-.244,-.289,.018,.126,.112,.091);
  ball(bubble,mat,-.407,-.426,0,.061);
  tube(bubble,blue,.05,[[-.125,.116,.195],[-.087,.207,.181],[.049,.228,.18],[.13,.141,.197],[.10,.057,.21],[-.004,-.034,.221],[-.004,-.088,.216]]);
  ball(bubble,blue,-.004,-.206,.178,.056);
  const clamp=n=>Math.min(1,Math.max(0,n));
  const ease=t=>.5-.5*cos(PI*clamp(t));
  function frame(t,lookX,lookY,isBusy,attention){
    const phase=t%5.6/5.6,w=phase*2*PI;
    const peek=sin(PI*clamp((phase-.49)/.42))**2;
    const blink=Math.max(Math.exp(-(((phase-.215)/.016)**2)),Math.exp(-(((phase-.748)/.015)**2)));
    for(const eye of eyes)eye.scale.y=1-blink*.92;
    body.position.y=.041*sin(2*w-.7)+.075*peek;
    body.scale.y=1+.032*sin(2*w-.78);
    hat.rotation.z=.264+.046*sin(w*2-.54);
    const idle=1-attention*(isBusy?.68:.83);
    head.rotation.set(.012+idle*(.155*cos(w*2)-.155*peek)+.25*lookY,
      idle*(.32*sin(w-.87)+.13*peek)+lookX*.54,.088*sin(2*w-.62));
    root.rotation.y=idle*(-.095+.103*sin(w+.38));
    micHead.rotation.z=-.26+.074*sin(w*2);
    bubble.position.y=2.808+.105*sin(2*w+.224)+.096*peek;
    bubble.rotation.set(.164,-.139,.149*sin(w*1.5));
    bubble.scale.setScalar(.92+.174*peek);
    const turn=ease((phase-.244)/.26);
    record.flip(turn);
    record.book.position.y=.62+.06*sin(2*w+.14)-.037*peek;
    record.book.rotation.set(.085-.072*cos(w*2),-.078+.166*sin(w-.376),-.078-.095*sin(w*2));
    open.visible=tongue.visible=peek>.79;

  }
  return {scene,cam,frame};
}

export function mountReader(host) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', {alpha:true, antialias:true});
  if (!context) return;
  const renderer = new T.WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.setSize(844,600,false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const {scene,cam,frame} = makeScene();
  let pointer, ticket, last = 0, clock = .56, x = 0, y = 0, attention = 0;
  const track = e => {
    if (e.pointerType !== 'touch') pointer = {x:e.clientX, y:e.clientY};
  };
  const release = () => { pointer = null; };
  function draw(ms) {
    ticket = requestAnimationFrame(draw);
    const dt = Math.min(.064, (ms - last) / 1000);
    if (dt < .014) return;
    last = ms;
    const busy = host.dataset.busy === 'true';
    clock += dt * (busy ? 1.58 : 1);
    let targetX = 0, targetY = 0;
    if (pointer) {
      const rect = host.getBoundingClientRect();
      // 얼굴 근처에서는 민감하게, 패널과 화면 끝에서는 완만하게 반응한다.
      targetX = .72 * Math.atan((pointer.x - rect.left - rect.width * .5) / Math.max(innerWidth * .17, rect.width * .5));
      targetY = .72 * Math.atan((pointer.y - rect.top - rect.height * .46) / Math.max(innerHeight * .18, rect.height * .52));
    }
    const weight = 1 - Math.exp(-dt / (pointer ? .09 : .23));
    x += (targetX - x) * weight;
    y += (targetY - y) * weight;
    attention += ((pointer ? 1 : 0) - attention) * weight;
    frame(clock,x,y,busy,attention);
    renderer.render(scene,cam);
  }
  const events = new AbortController();
  const options = {signal:events.signal, passive:true};
  window.addEventListener('pointermove',track,options);
  window.addEventListener('blur',release,options);
  window.addEventListener('pointercancel',release,options);
  document.documentElement.addEventListener('pointerleave',release,options);
  const observer = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(ticket);
    if (entry.isIntersecting) ticket = requestAnimationFrame(draw);
  });
  observer.observe(host);
  host.append(canvas);
  return () => {
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(ticket);
    scene.traverse(node => {
      node.geometry?.dispose();
      node.material?.dispose();
      node.shadow?.dispose();
    });
    shadeTexture.dispose();
    renderer.dispose();
    canvas.remove();
  };
}
