import * as T from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {portrait} from './interview-portraits.js';

// 환경광은 장면을 열 때 한 번만 계산한다. 작은 금속 장식과 눈은 같은 조명을 반사한다.
function studio(scene,renderer){
  const room=new RoomEnvironment(),bake=new T.PMREMGenerator(renderer);
  const light=bake.fromScene(room,.13,.1,100,{size:64});
  room.dispose();
  bake.dispose();
  scene.environment=light.texture;
  scene.environmentIntensity=.212;
  const key=new T.DirectionalLight(0xfff1e6,.88);
  key.position.set(-15,13,18);
  const rim=new T.DirectionalLight(0xfff4ed,2.44);
  rim.position.set(5,3,-4);
  scene.add(key,rim,new T.HemisphereLight(0xfcf8f2,0xece6fd,1.274));
  return light;
}

// 네 카드는 한 장면에 그린다. 줄이 바뀌어도 각 정지 그림의 자리와 크기를 그대로 쓴다.
export function mountInterviewers(host) {
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,stencil:true});
  if(!context || !(context.getExtension('EXT_color_buffer_float') || context.getExtension('EXT_color_buffer_half_float')))return;
  const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true,stencil:true});
  renderer.setPixelRatio(Math.min(2,Math.max(1.5,devicePixelRatio)));
  const scene=new T.Scene(),camera=new T.OrthographicCamera();
  camera.position.z=20;
  camera.near=0;
  camera.far=40;
  const light=studio(scene,renderer);
  // 서로 마주 보는 표면의 깊이를 양방향으로 비교해 안경 아래와 손 틈에만 부드러운 접촉 그림자를 만든다.
  const depth=new T.DepthTexture(1,1,T.UnsignedInt248Type);
  depth.format=T.DepthStencilFormat;
  const surface=new T.WebGLRenderTarget(1,1,{depthTexture:depth,stencilBuffer:true,samples:4});
  const extent=new T.Vector2();
  const pass=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms:{image:{value:surface.texture},depth:{value:depth},extent:{value:extent},range:{value:camera.far-camera.near}},
    vertexShader:`varying vec2 st;
      void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`varying vec2 st;
      uniform sampler2D image,depth;
      uniform vec2 extent;
      uniform float range;
      void main(){
        vec4 color=texture2D(image,st);
        if(color.a==0.)discard;
        color.rgb/=color.a;
        float z=texture2D(depth,st).r;
        float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        float occlusion=0.;
        float a=noise*6.2831853;
        vec2 dir=vec2(cos(a),sin(a));
        for(int i=0;i<16;i++){
          dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
          float r=.017+.019*float(i);
          vec2 offset=r*dir/extent;
          float f=(z-texture2D(depth,st+offset).r)*range;
          float g=(z-texture2D(depth,st-offset).r)*range;
          float bend=max(0.,f+g-.08*r);
          occlusion+=min(1.,bend/r)*(1.-smoothstep(.24,.89,max(abs(f),abs(g))));
        }
        color.rgb*=1.-vec3(.50,.62,.70)*occlusion/16.;
        gl_FragColor=color;
        #include <colorspace_fragment>
        gl_FragColor.rgb=(gl_FragColor.rgb+(noise-.5)*.017)*color.a;
      }`
  }));
  function render(){
    renderer.setRenderTarget(surface);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    renderer.render(pass,camera);
  }
  const actors=Array.from(host.querySelectorAll('input'),input=>portrait(scene,input));
  let last=0,ticket=0,pointer,hovered,until=0;
  function pose(now,weight,bounds) {
    for(const actor of actors){
      const dx=pointer ? .72*Math.atan((pointer.x-bounds.left-actor.cx)/Math.max(135,innerWidth*.12)) : 0;
      const dy=pointer ? .72*Math.atan((pointer.y-bounds.top-actor.cy)/Math.max(115,innerHeight*.17)) : 0;
      actor.pose(dx,dy,actor===hovered,Math.min(1.6,(now-actor.entered)/1000),weight);
    }
    render();
  }
  function draw(now) {
    const weight=1-Math.exp(-Math.min(.045,(now-last)/1000)/.085);
    last=now;
    pose(now,weight,host.getBoundingClientRect());
    ticket=now<until ? requestAnimationFrame(draw) : 0;
  }
  function resize() {
    const rect=host.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    renderer.setSize(rect.width,rect.height,false);
    const units=4/host.querySelector('img').getBoundingClientRect().width;
    const w=rect.width*units/2,h=rect.height*units/2;
    Object.assign(camera,{left:-w,right:w,top:h,bottom:-h});
    camera.updateProjectionMatrix();
    extent.set(2*w,2*h);
    surface.setSize(canvas.width,canvas.height);
    for(const actor of actors){
      const img=actor.input.parentElement.querySelector('img').getBoundingClientRect();
      actor.cx=img.left-rect.left+img.width/2;
      actor.cy=img.top-rect.top+img.height/2;
      actor.root.position.set(actor.cx*units-w,h-actor.cy*units,0);
    }
    pose(performance.now(),1,rect);
  }
  function react(input) {
    const now=performance.now();
    const current=actors.find(actor=>actor.input===input);
    if(current && current!==hovered)current.entered=now;
    hovered=current;
    until=Math.max(now+520,current ? current.entered+1600 : 0);
    if(!ticket)ticket=requestAnimationFrame(draw);
  }
  function track(e) {
    if(e.pointerType==='touch')return;
    pointer={x:e.clientX,y:e.clientY};
    react(e.target);
  }
  function reset(){pointer=null;react(null);}
  const events=new AbortController(),options={signal:events.signal,passive:true};
  window.addEventListener('pointermove',track,options);
  // 창을 다시 넓혀 커서가 카드 위로 돌아와도 pointermove는 발생하지 않는다.
  window.addEventListener('pointerover',track,options);
  window.addEventListener('resize',()=>{
    if(pointer)react(document.elementFromPoint(pointer.x,pointer.y));
  },options);
  window.addEventListener('blur',reset,options);
  window.addEventListener('pointercancel',reset,options);
  document.documentElement.addEventListener('pointerleave',reset,options);
  host.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'){pointer=null;react(e.target);}},options);
  host.addEventListener('focusin',e=>{
    if(!e.target.matches(':focus-visible'))return;
    pointer=null;
    react(e.target);
  },options);
  host.addEventListener('change',e=>react(e.target),options);
  host.addEventListener('focusout',reset,options);
  canvas.addEventListener('webglcontextlost',()=>dispose(),options);
  const resizeObserver=new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();
  host.append(canvas);
  function dispose(){
    if(events.signal.aborted)return;
    events.abort();
    resizeObserver.disconnect();
    cancelAnimationFrame(ticket);
    scene.traverse(node=>{
      node.geometry?.dispose();
      node.material?.dispose();
    });
    pass.geometry.dispose();
    pass.material.dispose();
    surface.dispose();
    light.dispose();
    renderer.dispose();
    canvas.remove();
  }
  return dispose;
}
