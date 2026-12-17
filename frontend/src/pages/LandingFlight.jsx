import React, {useLayoutEffect, useRef} from 'react';

// 비행 경로와 뒤에 그려지는 선은 plane.svg가 놓인 영역을 원점으로 공유한다.
function fly(flight, intro) {
  const plane = flight.querySelector('.land-plane');
  const trail = flight.querySelector('.land-trail');
  const logo = intro.querySelector('i');
  const trace = intro.querySelector('path');
  const box = flight.getBoundingClientRect();
  const start = logo.getBoundingClientRect();
  const x = start.left + start.width / 2 - box.left;
  const y = start.top + start.height / 2 - box.top;
  const scale = box.width / 568;
  const point = (u,v) => `${u * scale} ${(v - 226) * scale}`;
  const orbit = `M${x-24} ${y-36} c-79 37 -61 90 30 58 s86 -103 12 -78`;
  trace.setAttribute('d', orbit);
  const turn = trace.getTotalLength();

  // 점선의 왼쪽 고리가 화면 밖이면 크게 돌지 않고 비행기 자리로 바로 올라간다.
  const narrow = box.left + 218 * scale < 60 || innerWidth <= 1000;
  const bend = Math.min(150, box.left + 515 * scale - 30);
  const loopX = Math.max(218, (104 - box.left) / scale);
  const path = orbit + (narrow
    ? ` C${x-100} ${y-17} ${515*scale-bend} ${119*scale+bend*20/22} ${point(515,345)}`
    : ` C${x-103} ${y-15} ${point(loopX-46,241)} ${point(loopX,377)} C${point(loopX+23,445)} ${point(428,450)} ${point(493,365)} L${point(515,345)}`);
  trace.setAttribute('d', path);
  trace.setAttribute('transform', `translate(${box.left} ${box.top})`);
  const length = trace.getTotalLength();
  const peak = Math.min(narrow ? 1.5 : 2.1, innerWidth / 330);
  // 시간 비율, 경로 위의 거리, 비행기 크기. 마지막 프레임은 정지 그림과 일치한다.
  const frames = [
    [0,0,.13], [.08,40,.39], [.21,132,.52], [.39,turn-30,.56], [.47,turn+12,.76],
    [.53,turn+(length-turn)*.13,peak*.7], [.64,turn+(length-turn)*.56,peak],
    [.72,length-(length-turn)*.25,peak*.68], [.84,length-87*scale,scale*1.19],
    [.94,length-12*scale,scale*1.025], [1,length,scale],
  ];
  const timing = {duration:1720,fill:'both'};
  return [
    plane.animate(frames.map(([offset,distance,size])=>({
      offset, left:0, top:0, zIndex:11, offsetPath:`path("${path}")`, offsetDistance:distance+'px',
      offsetRotate:'auto 42.27deg', transform:`scale(${size/scale})`, opacity:offset===0?0:1,
    })), timing),
    trace.animate(frames.map(([offset,distance])=>({
      offset, strokeDasharray:`${Math.max(0,Math.min(285,distance-8))} ${length}`,
      strokeDashoffset:-Math.max(0,distance-293), opacity:offset===0||offset>.72?0:.8,
    })), timing),
    logo.animate([{transform:'scale(1)'},{transform:'scale(.94)',opacity:1,offset:.25},
      {transform:'scale(1.04)',opacity:1,offset:.68},{transform:'scale(.82)',opacity:0}],{duration:990,fill:'both'}),
    intro.querySelector('strong').animate({opacity:[1,0]},{duration:340,delay:500,fill:'both'}),
    intro.animate({opacity:[1,0],pointerEvents:['auto','none']},
      {duration:narrow?400:620,delay:narrow?1240:950,fill:'both',easing:'ease-in-out'}),
    trail.animate({opacity:[0,1]},{duration:310,delay:1280,fill:'both'}),
  ];
}

export function canFly() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
    && CSS.supports('offset-path','path("M0 0 L1 1")') && !location.hash;
}

export default function LandingFlight({flying,setFlying}) {
  const flight = useRef(null);
  const intro = useRef(null);
  useLayoutEffect(()=>{
    if (!flying) return;
    const animations = fly(flight.current, intro.current);
    const finish = () => setFlying(false);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const events = ['pointerdown','keydown','scroll','resize'];
    animations[0].onfinish = finish;
    motion.addEventListener('change', finish);
    events.forEach(event=>window.addEventListener(event, finish));
    return ()=>{
      animations.forEach(animation=>animation.cancel());
      motion.removeEventListener('change', finish);
      events.forEach(event=>window.removeEventListener(event, finish));
    };
  },[flying,setFlying]);
  return <span ref={flight} className="land-flight" aria-hidden="true">
    <span className="land-trail"/>
    <span className="land-plane"/>
    {flying && <span ref={intro} className="land-intro">
      <i/><strong>JaNovel<span>.</span></strong>
      <svg><path/></svg>
    </span>}
  </span>;
}
