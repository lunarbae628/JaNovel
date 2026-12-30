import * as T from 'three';
import {ball,box,cyl,group,torus,tube} from './interview-reader.js';

const {PI,cos,sin}=Math;
const pearl='#fff7e9', ink='#391f28', navy='#1a2a4a';
const bell=(x,width)=>Math.exp(-((x/width)**2));
const finish=(color,roughness=.68,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});

// 빛이 닿기 어려운 귀 안쪽과 접촉부의 색을 정점에 칠한다.
function tint(geo,paint){
  const p=geo.attributes.position,colors=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++)paint(p.getX(i),p.getY(i),p.getZ(i),i).toArray(colors,3*i);
  geo.setAttribute('color',new T.BufferAttribute(colors,3));
  return geo;
}
function sculpt(parent,geo,roughness=.78){
  const part=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness}));
  parent.add(part);
  return part;
}

// 머리의 가로 단면을 따라 광대·볼주머니·주둥이를 한 표면으로 잇는다.
function faceGeometry(){
  const profile=new T.CatmullRomCurve3([
    [0,1.235,0],[.54,1.169,.45],[1.02,.941,.828],[1.326,.537,1.033],
    [1.427,.108,1.12],[1.546,-.305,1.116],[1.452,-.66,1.018],
    [1.168,-.924,.861],[.709,-1.128,.576],[0,-1.219,0]
  ].map(p=>new T.Vector3(...p)));
  const geo=new T.SphereGeometry(1,96,64);
  const {uv,position}=geo.attributes;
  const rings=profile.getPoints(64);
  for(let i=0;i<position.count;i++){
    const a=2*PI*uv.getX(i), r=rings[Math.round((1-uv.getY(i))*64)];
    const x=-r.x*cos(a),y=r.y,d=Math.abs(x);
    let z=r.z*sin(a);
    if(z>0){
      z+=sin(a)*(.193*bell(d-.143,.374)*bell(y+.243,.31)
        +.13*bell(d-.82,.386)*bell(y+.434,.286)
        -.023*bell(d-.59,.245)*bell(y-.03,.25));
    }
    position.setXYZ(i,x,y,z);
  }
  geo.computeVertexNormals();
  const blush=new T.Color('#ff847e'),milk=new T.Color(pearl),warm=new T.Color('#edc695');
  return tint(geo,(x,y,z)=>{
    const d=Math.abs(x);
    const color=milk.clone().lerp(warm,.34*bell(d-1.15,.54)*bell(y-.8,.78));
    if(z>0){
      const eye=bell(d-.58,.235)*bell(y,.23);
      color.lerp(blush,.78*bell(d-.94,.275)*bell(y+.327,.175));
      color.multiplyScalar(1-.244*eye-.11*bell(d,.26)*bell(y+.27,.16));
    }
    return color.lerp(milk,.093*bell(y+.886,.26));
  });
}
const face=faceGeometry();

const earProfile=[
  [0,-.24,pearl],[.33,-.18,pearl],[.438,-.06,pearl],[.466,.06,pearl],
  [.447,.15,pearl],[.393,.206,'#fff6e6'],[.34,.215,'#ffe2cd'],[.293,.181,'#fda490'],
  [.264,.117,'#eb827c'],[.222,.056,'#e8897c'],[.118,.022,'#ffb09b'],[0,.015,'#ffbcad'],
];
const earShape=tint(new T.LatheGeometry(earProfile.map(([r,y])=>new T.Vector2(r,y)),48).rotateX(PI/2),
  (x,y,z,i)=>new T.Color(earProfile[i%earProfile.length][2]).multiplyScalar(.88+.24*y));

function hamster(body,type){
  const head=group(body,0,.205,0);
  sculpt(head,face);
  const eyes=[];
  for(const s of [-1,1]){
    const ear=group(head,s*1.078,.839,-.193);
    ear.rotation.z=-s*.48;
    ear.rotation.y=s*.28;
    sculpt(ear,earShape).scale.y=1.095;
    const eye=group(head,.575*s,.001,1.044);
    eye.rotation.y=s*.319;
    eyes.push(eye);
    if(type!=='인성'){
      ball(eye,finish('#1a1524',.24),0,0,.018,.138,.161,.084);
      ball(eye,'#ffffff',-.044,.058,.096,.037);
      ball(eye,'#f7daaf',.047,-.049,.093,.015);
    }
  }
  const muzzle=group(head,0,-.158,1.314);
  ball(muzzle,finish('#7d3d36',.31),0,0,0,.093,.066,.057);
  tube(muzzle,ink,.022,[[0,-.013,0],[0,-.055,0],[0,-.092,.003]]);
  tube(muzzle,ink,.029,[[-.164,-.094,-.015],[-.108,-.139,-.008],[0,-.089,0],[.108,-.139,-.008],[.164,-.094,-.015]]);
  const coat=tint(new T.SphereGeometry(1,48,32),(x,y)=>new T.Color(pearl).multiplyScalar(1-.69*bell(1-y,.54)));
  const chest=sculpt(body,coat);
  chest.scale.set(1.35,1.238,1.014);chest.position.set(0,-1.894,-.265);
  return {head,body,eyes,chest};
}

const brass=finish('#f6b64d',.38,.36);
const enamel=finish('#162640',.31);
const red=finish('#d93759',.64);
const jade=finish('#178b8a',.48);

// 접힌 천, 재킷 깃, 배지처럼 외곽선이 중요한 부분에 두께와 둥근 모서리를 준다.
function panel(parent,color,points,depth=.045,bevel=.02){
  const outline=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
  const shape=new T.ExtrudeGeometry(outline,{depth,bevelSize:bevel,bevelThickness:bevel,bevelSegments:3});
  const piece=new T.Mesh(shape,typeof color==='string'?finish(color):color);
  parent.add(piece);
  return piece;
}

function grip(parent,x,y,z){
  const paw=group(parent,x,y,z);
  const side=Math.sign(x);
  paw.rotation.z=side*.33;
  ball(paw,pearl,side*.065,-.028,-.09,.213,.238,.225);
  for(let i=-1;i<=1;i++)ball(paw,pearl,-.045+side*(i===0?-.046:0),i*.114,0,.164,.104,.125);
  ball(paw,pearl,-.035*side,.143,-.082,.128,.135,.142);
  return paw;
}

function job({head,body}){
  head.position.y=.036;
  const cap=group(head,-.428,1.084,-.016);
  cap.rotation.set(-.14,0,.294);
  const band=torus(cap,'#2754ad',0,-.038,0,.821,.09);
  band.rotation.x=PI/2;
  const cloth=tint(new T.SphereGeometry(1,60,32),(x,y)=>new T.Color('#203865').multiplyScalar(.68+.39*y));
  const p=cloth.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    p.setXYZ(i,x*1.014-.096*y,.11+.366*y-.09*x+.041*z,z*.933);
  }
  cloth.computeVertexNormals();
  sculpt(cap,cloth,.94);
  tube(cap,navy,.044,[[0,.411,0],[0,.528,0],[-.067,.575,.03]]);
  ball(cap,navy,-.067,.575,.03,.044);
  const badge=group(cap,-.333,.161,.936);
  badge.rotation.set(-.18,-.31,-.134);
  panel(badge,brass,[[-.127,.012],[.132,.122],[.038,-.106],[-.006,-.027],[.067,.068],[-.036,-.007]],.021,.005);

  const specs=group(head,0,.015,1.271);
  for(const s of [-1,1]){
    const rim=group(specs,.597*s,0,0);
    rim.rotation.y=s*.126;
    torus(rim,enamel,0,0,0,.392,.043).scale.y=.952;
    tube(rim,enamel,.037,[[s*.397,.066,0],[s*.62,.11,-.112],[s*.871,.19,-.627],[s*.866,.153,-1.15]]);
    ball(rim,brass,s*.397,.078,.02,.048,.045,.036);
    tube(rim,'#b1cfed',.012,[[-.334,.167,.037],[-.292,.229,.04],[-.244,.272,.04]]);
  }
  tube(specs,enamel,.041,[[-.204,.025,.041],[0,.087,.079],[.204,.025,.041]]);
  const pad=group(body,-.312,-1.632,1.146);
  pad.rotation.z=.13;
  box(pad,'#2056bf',0,0,0,1.281,1.354,.172,.085);
  box(pad,'#fffaf1',0,0,.1,1.116,1.18,.08,.037);
  box(pad,brass,0,.608,.145,.51,.172,.092);
  box(pad,navy,0,.725,.161,.261,.128,.084);
  for(let i=0;i<2;i++){
    const y=.266-i*.26;
    tube(pad,'#158984',.026,[[-.412,y,.156],[-.369,y-.043,.156],[-.291,y+.048,.156]]);
    box(pad,'#7799bc',.095,y,.148,i ? .442 : .585,.052,.018);
  }
  grip(pad,-.604,-.021,.2);
  const pencil=group(body,.786,-1.452,1.017);
  ball(pencil,pearl,.092,-.342,-.38,.28,.502,.36).rotation.z=.4;
  box(pencil,'#ffab25',0,.21,0,.18,1.53,.18,.075);
  box(pencil,'#fa8272',0,.991,0,.179,.221,.179,.065);
  box(pencil,enamel,0,.844,0,.203,.159,.203,.063);
  box(pencil,brass,0,.777,0,.202,.043,.202,.019);
  cyl(pencil,'#f4c189',0,-.581,0,.09,.184,.027);
  cyl(pencil,ink,0,-.707,0,.027,.073,.002);
  grip(pencil,.061,.01,.078);
  return (u,t)=>{
    const raise=u*(.65+.35*sin(PI*Math.min(1,t/.85)));
    pencil.rotation.z=-.48+.26*raise;
    pencil.position.set(.786+.19*raise,-1.452+.465*raise,1.114);
    pad.rotation.z=.13-.086*u;
    specs.position.y=.023+.031*raise;
  };
}

function culture({head,body,eyes,chest}){
  for(const eye of eyes){
    const curve=[[-.179,-.016,.019],[-.09,.073,.032],[0,.104,.033],[.09,.073,.032],[.179,-.016,.019]];
    tube(eye,ink,.042,curve);
    for(const s of [-1,1])ball(eye,ink,s*.179,-.016,.019,.042);
  }
  ball(head,ink,0,-.348,1.269,.133,.131,.067);
  ball(head,'#ff7264',0,-.418,1.327,.082,.052,.013);
  const bow=group(head,-.886,.902,.68);
  bow.rotation.set(-.125,-.424,.446);
  for(const s of [-1,1]){
    const loop=new T.SphereGeometry(1,40,28),p=loop.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const width=.231+.119*x;
      p.setXYZ(i,.317+x*.334,y*width,.157*z-.078*bell(y,.25)*bell(x+.34,.664)+.031*x);
    }
    loop.computeVertexNormals();
    const ribbon=new T.Mesh(loop,red);
    ribbon.scale.x=s;
    bow.add(ribbon);
  }
  box(bow,'#f95d74',0,0,.055,.26,.337,.32,.114);
  const paw=group(body,.704,-1.253,.98);
  ball(paw,'#ed737d',0,.282,0,.285,.572,.293);
  torus(paw,'#cf5269',0,.59,.063,.225,.062).rotation.x=PI/2;
  ball(paw,pearl,0,.774,.14,.389,.384,.272);
  ball(paw,'#f68b83',0,.733,.409,.169,.132,.051);
  for(const s of [-1,0,1]){
    const toe=group(paw,s*.211,1.018-.078*Math.abs(s),.196);
    toe.rotation.z=-s*.441;
    ball(toe,pearl,0,0,0,.148,.18,.16);
    ball(toe,'#ff9792',0,0,.151,.07,.084,.027);
  }
  chest.material.color.set('#ef8b91');
  const collar=torus(body,'#bc3755',0,-1.071,-.149,.935,.137);
  collar.rotation.x=1.798;
  const tag=group(body,-.071,-1.536,.8);
  panel(tag,brass,[[-.13,.005],[-.13,.066],[-.055,.085],[0,.05],[.054,.085],[.124,.067],[.134,.008],[0,-.131]],.035,.017);
  ball(body,pearl,-.738,-1.702,.649,.247,.412,.243).rotation.z=-.58;
  return (u,t)=>{
    const wave=sin(t*13)*sin(PI*Math.min(t/1.54,1));
    paw.rotation.z=-.838+u*(.342+.303*wave);
    paw.position.y=-1.343+u*.185;
    bow.rotation.z=.446+.078*u*wave;
  };
}

function executive({head,body,eyes,chest}){
  chest.visible=false;
  for(const eye of eyes){
    const s=Math.sign(eye.position.x);
    const brow=group(head,.589*s,.29,1.023);
    brow.rotation.y=s*.35;
    brow.rotation.z=s*.152;
    tube(brow,ink,.029,[[-.138,0,0],[0,.025,0],[.138,0,0]]);
    for(const end of [-1,1])ball(brow,ink,end*.138,0,0,.029);
  }
  const jacket=group(body,0,-2.074,-.292);
  const fabric=finish('#243657',.93);
  ball(jacket,fabric,0,0,-.176,1.48,1.256,1.087);
  const shirt=group(jacket,0,0,.97);
  panel(shirt,'#dce1ee',[[-.561,1.034],[0,-.246],[.561,1.034]]);
  panel(shirt,'#a31d38',[[-.107,.615],[-.163,.09],[0,-.176],[.163,.09],[.107,.615]]).position.z=.093;
  for(const s of [-1,1]){
    const side=group(shirt);
    side.scale.x=s;
    panel(side,'#ffffff',[[.009,1.004],[.307,.655],[.494,1.059],[.394,1.076]],.062).position.z=.09;
    panel(side,'#33496f',[[.478,1.088],[.924,.767],[.75,.672],[.914,.499],[.035,.04]],.065).position.z=.079;
  }
  panel(shirt,'#dc3c43',[[-.152,.875],[.152,.875],[.07,.644],[-.07,.644]],.126,.042).position.z=.139;
  ball(shirt,brass,.667,.773,.192,.083,.083,.033);

  return (u,t)=>{
    const nod=u*sin(PI*Math.min(1,t/.94))**2;
    head.rotation.x+=.296*nod;
    body.rotation.x+=.072*nod;
    for(const eye of eyes)eye.scale.y=1-.91*nod;
  };
}

function combined({head,body}){
  const band=(r,y)=>Array.from({length:19},(_,i)=>[r*cos(i*PI/18),y*sin(i*PI/18),-.705+.765*cos(i*PI/18)**6]);
  tube(head,navy,.143,band(1.587,1.457));
  tube(head,jade,.085,band(1.663,1.53));
  for(const s of [-1,1]){
    const cup=group(head,s*1.511,-.079,.175);
    cup.rotation.z=s*.083;
    cup.rotation.y=-s*.499;
    ball(cup,navy,0,0,0,.217,.534,.539);
    ball(cup,jade,s*.134,.016,0,.214,.455,.454);
    const rim=torus(cup,brass,s*.294,.016,0,.278,.023);
    rim.rotation.y=PI/2;
    ball(cup,'#4bdac2',s*.323,.016,0,.072,.252,.252);
  }
  tube(head,navy,.049,[[1.571,-.211,.57],[1.428,-.455,.919],[1.18,-.546,1.173],[.802,-.55,1.261]]);
  box(head,navy,.707,-.545,1.263,.474,.235,.246,.117).rotation.z=-.06;
  ball(head,'#77eed3',.731,-.542,1.389,.061,.023,.011);
  const book=group(body,0,-1.508,1.291);
  const halves=[];
  for(const s of [-1,1]){
    const half=group(book);
    halves.push(half);
    half.scale.x=s;
    box(half,'#e5cda7',.51,.031,-.092,.967,.951,.158,.065);
    box(half,'#fff6e2',.51,.055,-.081,.956,.954,.148,.054);
    box(half,jade,.535,-.044,.035,1.047,.979,.112,.062);
    box(half,'#196f74',.125,-.034,.086,.042,.948,.036);
    if(s===1){
      panel(half,brass,[[.61,.474],[.61,.071],[.694,.149],[.781,.071],[.781,.474]],.019,.01).position.z=.108;
      box(half,'#8ad0c3',.413,.175,.091,.286,.048,.017);
      box(half,'#8ad0c3',.367,.049,.091,.197,.045,.017);
    }
    grip(half,.992,-.013,.114);
  }
  box(book,'#17636a',0,-.036,.032,.14,1,.146,.063);
  return (u,t)=>{
    const lift=sin(PI*Math.min(1,t/1.21));
    book.position.y=-1.508+(.102+.105*lift)*u;
    book.rotation.z=-.064+u*(.118+.056*lift);
    halves[1].rotation.y=.425-.252*u*lift;
    halves[0].rotation.y=-halves[1].rotation.y;
    head.rotation.z-=.161*u;
  };
}

// 정면에서 머리 각도와 기울기를 조금씩 달리해 작은 카드에서도 자세가 구분되게 한다.
const roles={
  '직무':[job,'#dbeaff',.125,.04],
  '인성':[culture,'#ffe0e2',-.121,.108],
  '임원':[executive,'#e7e4fc',-.077,0],
  '직무·인성':[combined,'#ccf4ea',-.104,-.051],
};

export function portrait(scene,input){
  const type=input.value;
  const root=group(scene),body=group(root);
  const [dress,color,turn,tilt]=roles[type];
  const bg=new T.Color(color);
  const plane=tint(new T.CircleGeometry(2,96),(a,b)=>bg.clone().multiplyScalar(.97-.046*a+.055*b));
  const disc=new T.Mesh(plane,new T.MeshBasicMaterial({
    vertexColors:true,stencilWrite:true,stencilRef:1,stencilZPass:T.ReplaceStencilOp
  }));
  disc.position.z=-3;
  disc.renderOrder=-1;
  root.add(disc);
  const actor=hamster(body,type);
  const {head,eyes}=actor;
  const gesture=dress(actor);
  // 독서 장면과 공유하는 재질에 카드의 원형 마스크를 남기지 않는다.
  const masked=new Map();
  body.traverse(node=>{
    if(!node.isMesh)return;
    const material=node.material;
    if(!masked.has(material))masked.set(material,Object.assign(material.clone(),{
      stencilWrite:true,stencilRef:1,stencilFunc:T.EqualStencilFunc
    }));
    node.material=masked.get(material);
  });
  let x=0,y=0,u=0;
  function pose(dx,dy,active,t,weight){
    x+=(dx-x)*weight;y+=(dy-y)*weight;
    u+=(Number(active)-u)*weight;
    const bounce=sin(PI*Math.min(1,t/.59))*u;
    head.rotation.set(.006+.17*y,turn+.345*x,tilt-.069*x);
    body.position.y=type==='임원' ? 0 : .059*bounce;
    for(const eye of eyes){
      const s=Math.sign(eye.position.x);
      eye.position.x=s*.575+.051*x;
      eye.position.y=.001-.048*y;
      eye.position.z=1.044-.019*x*s;
      eye.scale.y=type==='인성' ? 1 : 1-.91*u*bell(t-.193,.055);
    }
    body.rotation.set(0,.08*x,0);
    gesture(u,t);
  }
  return {root,input,pose,entered:0};
}
