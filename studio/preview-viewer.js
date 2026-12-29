import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { createSoftReflectionTexture } from "./reflection-environments.js";
const $=id=>document.getElementById(id);
const status=$("status"),progress=$("progress");
const MAX_BYTES=320*1024*1024,CHUNK_BYTES=20*1024*1024,PORTABLE_CHUNK_BYTES=15*1024*1024;
const scene=new THREE.Scene();
let renderer,camera,orbit,manifest,model,mode="orbit";
const keys=new Set();
const look=new THREE.Euler(0,0,0,"YXZ");
const direction=new THREE.Vector3(),right=new THREE.Vector3(),movement=new THREE.Vector3();
const finiteVec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
function fail(error){
  console.error(error);
  $("loading").hidden=false;
  $("loading").querySelector("strong").textContent="3D 프리뷰를 열 수 없습니다";
  status.textContent=(error?.message||String(error))+" · 링크와 인터넷 연결을 확인해 주세요.";
  progress.hidden=true;
}
function validate(m){
  if(m?.schema!=="axoo-preview-v1"||typeof m.title!=="string"||
    !finiteVec(m.camera?.position)||!finiteVec(m.camera?.target)||
    !Number.isFinite(m.camera?.fov)||m.camera.fov<5||m.camera.fov>150||
    !finiteVec(m.bounds?.center)||!Number.isFinite(m.bounds?.radius)||m.bounds.radius<=0||
    !Number.isFinite(m.bounds?.groundY)||!m.render||!Array.isArray(m.lights)||m.lights.length>1000)
    throw Error("지원하지 않는 프리뷰 설정입니다");
}
function verifyParts(files,total,chunkBytes,prefix,suffix,maxBytes){
  if(!Number.isInteger(total)||total<1||total>maxBytes||
    !Array.isArray(files)||files.length!==Math.ceil(total/chunkBytes)||
    files.some((f,i)=>f.path!==prefix+"-"+String(i+1).padStart(3,"0")+suffix||
      f.bytes!==Math.min(chunkBytes,total-i*chunkBytes)))
    throw Error("모델 또는 환경 파일 목록이 유효하지 않습니다");
}
function readScriptChunk(path,expected){
  return new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    delete globalThis.__AXOO_PREVIEW_CHUNK__;
    const done=()=>{script.remove();delete globalThis.__AXOO_PREVIEW_CHUNK__;};
    script.onload=()=>{
      try{
        const encoded=globalThis.__AXOO_PREVIEW_CHUNK__;
        if(typeof encoded!=="string"||encoded.length!==Math.ceil(expected/3)*4)
          throw Error("모델 파일 내용이 올바르지 않습니다: "+path);
        let out;
        if(typeof Uint8Array.fromBase64==="function")out=Uint8Array.fromBase64(encoded);
        else{
          const raw=atob(encoded);out=new Uint8Array(raw.length);
          for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
        }
        if(out.byteLength!==expected)throw Error("모델 파일 손상: "+path);
        done();resolve(out);
      }catch(error){done();reject(error);}
    };
    script.onerror=()=>{done();reject(Error("모델 파일 누락: "+path+" · ZIP의 모든 파일을 한 폴더에 압축 해제해 주세요"))};
    script.src="./"+path;document.head.appendChild(script);
  });
}
async function readPortable(files,total,label,progressStart,progressEnd){
  const bytes=new Uint8Array(total);let offset=0;
  for(const f of files){
    status.textContent=label+" · "+Math.round(offset/1048576)+" / "+Math.round(total/1048576)+" MB";
    bytes.set(await readScriptChunk(f.path,f.bytes),offset);offset+=f.bytes;
    progress.value=progressStart+(progressEnd-progressStart)*offset/total;
  }
  return bytes;
}
async function loadPublished(){
  status.textContent="공개 프로젝트 정보를 확인하는 중…";
  let m;
  const embedded=$("preview-manifest");
  if(embedded)m=JSON.parse(embedded.textContent);
  else{
    if(location.protocol==="file:")throw Error("이 ZIP은 이전 버전에서 저장되었습니다. 스튜디오 v4.3.1에서 새 ZIP을 저장해 주세요");
    const res=await fetch("./manifest.json");
    if(!res.ok)throw Error("공개 manifest.json 파일이 없습니다");
    m=await res.json();
  }
  validate(m);
  if(m.transport==="script-base64"){
    if(m.chunkBytes!==PORTABLE_CHUNK_BYTES||m.byteLength<12)throw Error("지원하지 않는 프리뷰 파일 구성입니다");
    verifyParts(m.files,m.byteLength,PORTABLE_CHUNK_BYTES,"scene",".js",MAX_BYTES);
    const bytes=await readPortable(m.files,m.byteLength,"공간 모델 불러오기",0,85);
    let hdr=null;
    if(m.hdr){
      verifyParts(m.hdr.files,m.hdr.byteLength,PORTABLE_CHUNK_BYTES,"environment",".js",20*1024*1024);
      hdr=new Blob([await readPortable(m.hdr.files,m.hdr.byteLength,"환경 조명 불러오기",85,90)]);
    }
    return {manifest:m,buffer:bytes.buffer,hdr};
  }
  // Original v4.3 packages remain readable when served over HTTP(S).
  verifyParts(m.files,m.byteLength,CHUNK_BYTES,"scene",".bin",MAX_BYTES);
  if(m.byteLength<12)throw Error("모델 파일 크기가 유효하지 않습니다");
  const bytes=new Uint8Array(m.byteLength);
  let offset=0;
  for(const f of m.files){
    status.textContent="공간 모델 다운로드 · "+Math.round(offset/1048576)+" / "+Math.round(m.byteLength/1048576)+" MB";
    const response=await fetch("./"+f.path);
    if(!response.ok)throw Error("모델 파일 누락: "+f.path);
    const chunk=new Uint8Array(await response.arrayBuffer());
    if(chunk.byteLength!==f.bytes)throw Error("모델 파일 손상: "+f.path);
    bytes.set(chunk,offset);offset+=chunk.byteLength;progress.value=offset/m.byteLength*85;
  }
  let hdr=null;
  if(m.hdr==="environment.hdr"){
    const response=await fetch("./environment.hdr");
    if(!response.ok)throw Error("HDR 환경 파일이 누락되었습니다");
    hdr=await response.blob();
    if(hdr.size>20*1024*1024)throw Error("HDR 환경 파일이 너무 큽니다");
  }
  return {manifest:m,buffer:bytes.buffer,hdr};
}

function loadLocal(){
  return new Promise((resolve,reject)=>{
    if(!window.opener)return reject(Error("스튜디오에서 로컬 미리보기를 다시 열어 주세요"));
    const origin=location.origin,opener=window.opener;
    status.textContent="스튜디오에서 공개 장면을 준비하고 있습니다…";
    let timer,timeout;
    const cleanup=()=>{clearInterval(timer);clearTimeout(timeout);window.removeEventListener("message",receive);};
    function receive(event){
      if(event.origin!==origin||event.source!==opener)return;
      if(event.data?.type==="axoo-preview-error"){cleanup();reject(Error(event.data.message));}
      if(event.data?.type==="axoo-preview-data"){cleanup();resolve(event.data);}
    }
    window.addEventListener("message",receive);
    const request=()=>opener.postMessage({type:"axoo-preview-request"},origin);
    request();timer=setInterval(request,1000);
    timeout=setTimeout(()=>{cleanup();reject(Error("스튜디오에서 장면을 생성하는 시간이 초과되었습니다"));},240000);
  });
}
function restoreLights(specs,shadows){
  for(const s of specs){
    if(!Number.isFinite(s.intensity)||!finiteVec(s.position))continue;
    let l;
    switch(s.type){
      case "hemisphere":l=new THREE.HemisphereLight(s.color,s.groundColor,s.intensity);break;
      case "directional":l=new THREE.DirectionalLight(s.color,s.intensity);break;
      case "spot":l=new THREE.SpotLight(s.color,s.intensity,s.distance,s.angle,s.penumbra,s.decay);break;
      case "point":l=new THREE.PointLight(s.color,s.intensity,s.distance,s.decay);break;
      case "ambient":l=new THREE.AmbientLight(s.color,s.intensity);break;
      default:continue;
    }
    l.position.fromArray(s.position);scene.add(l);
    if(l.target&&finiteVec(s.target)){l.target.position.fromArray(s.target);scene.add(l.target);}
    if(l.shadow&&s.shadow){
      const a=s.shadow,cam=l.shadow.camera;
      l.castShadow=!!shadows&&!!a.enabled;
      const limit=Math.min(renderer.capabilities.maxTextureSize,2048);
      const size=clamp(Number(a.resolution?.[0])||512,128,limit);
      l.shadow.mapSize.set(size,size);
      for(const k of ["bias","normalBias","radius"])if(Number.isFinite(a[k]))l.shadow[k]=a[k];
      for(const k of ["near","far","left","right","top","bottom"])if(Number.isFinite(a[k])&&k in cam)cam[k]=a[k];
      cam.updateProjectionMatrix();
    }
  }
}
async function setEnvironment(render,hdr){
  if(render.environment==="hdr"&&hdr){
    const url=URL.createObjectURL(hdr);
    try{
      const texture=await new RGBELoader().loadAsync(url);
      texture.mapping=THREE.EquirectangularReflectionMapping;scene.environment=texture;
    }finally{URL.revokeObjectURL(url);}
  }else if(["smooth-studio","outdoor-soft"].includes(render.environment)){
    scene.environment=createSoftReflectionTexture(THREE,render.environment);
  }else{
    const generator=new THREE.PMREMGenerator(renderer),room=new RoomEnvironment();
    scene.environment=generator.fromScene(room).texture;room.dispose();generator.dispose();
  }
  scene.environmentIntensity=clamp(Number(render.environmentIntensity)||0,0,8);
}
function resize(){
  const view=$("view");if(!renderer)return;
  camera.aspect=Math.max(1,view.clientWidth)/Math.max(1,view.clientHeight);camera.updateProjectionMatrix();
  renderer.setSize(view.clientWidth,view.clientHeight);
}
function switchOrbit(){
  keys.clear();mode="orbit";orbit.enabled=true;
  $("orbit").setAttribute("aria-pressed","true");$("walk").setAttribute("aria-pressed","false");
  $("walkpad").hidden=true;
  $("instructions").textContent="드래그 · 회전 / 우클릭 드래그 · 이동 / 휠 · 확대·축소 / 터치 · 한 손 회전, 두 손 확대·이동";
}
function returnFromWalk(){
  if(mode==="walk"){
    camera.getWorldDirection(direction);
    orbit.target.copy(camera.position).addScaledVector(direction,Math.max(1,Math.min(5,manifest.bounds.radius)));
  }
  switchOrbit();orbit.update();
}
function reset(){
  switchOrbit();
  const p=manifest.camera;
  camera.position.fromArray(p.position);orbit.target.fromArray(p.target);
  camera.fov=p.fov;camera.updateProjectionMatrix();orbit.update();
}
function fit(){
  switchOrbit();
  const center=new THREE.Vector3(...manifest.bounds.center),radius=manifest.bounds.radius;
  const halfFov=THREE.MathUtils.degToRad(camera.fov/2);
  const effective=Math.min(halfFov,Math.atan(Math.tan(halfFov)*camera.aspect));
  const distance=radius/Math.max(.02,Math.sin(effective))*1.2;
  const delta=new THREE.Vector3(1,.65,1).normalize();
  orbit.target.copy(center);camera.position.copy(center).addScaledVector(delta,distance);
  orbit.maxDistance=Math.max(800,distance*4);camera.far=Math.max(camera.far,distance*8);camera.updateProjectionMatrix();orbit.update();
}
function walk(){
  if(mode==="walk")return;
  const target=orbit.target.clone(),delta=camera.position.clone().sub(target);delta.y=0;
  if(delta.lengthSq()<.001)delta.set(0,0,1);delta.normalize();
  // Start at human eye height near current focus; free movement, no collision simulation.
  const startDistance=clamp(manifest.bounds.radius*.3,2,8);
  camera.position.copy(target).addScaledVector(delta,startDistance);
  camera.position.y=manifest.bounds.groundY+1.65;
  camera.lookAt(target.x,camera.position.y,target.z);
  look.setFromQuaternion(camera.quaternion);
  mode="walk";orbit.enabled=false;keys.clear();
  $("orbit").setAttribute("aria-pressed","false");$("walk").setAttribute("aria-pressed","true");
  $("walkpad").hidden=false;
  $("instructions").textContent="드래그 · 시선 / WASD·화살표 · 이동 / Q·E · 높이 / 충돌 없는 자유 탐색";
}
const aliases={arrowup:"w",arrowdown:"s",arrowleft:"a",arrowright:"d"};
function key(e,down){
  const k=aliases[e.key.toLowerCase()]||e.key.toLowerCase();
  if(mode!=="walk"||!["w","a","s","d","q","e","shift"].includes(k))return;
  if(e.target instanceof HTMLButtonElement&&e.key===" ")return;
  e.preventDefault();if(down)keys.add(k);else keys.delete(k);
}
function connect(){
  for(const id of ["orbit","walk","reset","fit"])$(id).disabled=false;
  $("orbit").onclick=returnFromWalk;$("walk").onclick=walk;$("reset").onclick=reset;$("fit").onclick=fit;
  window.addEventListener("keydown",e=>key(e,true));window.addEventListener("keyup",e=>key(e,false));
  window.addEventListener("blur",()=>keys.clear());document.addEventListener("visibilitychange",()=>keys.clear());
  let pointer=null;
  renderer.domElement.addEventListener("pointerdown",e=>{
    if(mode!=="walk"||e.button!==0)return;
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY};renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener("pointermove",e=>{
    if(mode!=="walk"||pointer?.id!==e.pointerId)return;
    look.y-=(e.clientX-pointer.x)*.004;look.x=clamp(look.x-(e.clientY-pointer.y)*.004,-1.54,1.54);
    pointer.x=e.clientX;pointer.y=e.clientY;camera.quaternion.setFromEuler(look);
  });
  const releasePointer=()=>{pointer=null;};
  for(const evt of ["pointerup","pointercancel","lostpointercapture"])renderer.domElement.addEventListener(evt,releasePointer);
  document.querySelectorAll("#walkpad button").forEach(b=>{
    b.addEventListener("pointerdown",e=>{e.preventDefault();keys.add(b.dataset.dir);b.setPointerCapture(e.pointerId);});
    for(const evt of ["pointerup","pointercancel","lostpointercapture"])b.addEventListener(evt,()=>keys.delete(b.dataset.dir));
  });
}
let last=performance.now();
function animate(now){
  requestAnimationFrame(animate);
  const dt=Math.min(.05,(now-last)/1000);last=now;
  if(document.hidden||renderer.getContext().isContextLost())return;
  if(mode==="orbit")orbit.update();
  else if(keys.size){
    camera.getWorldDirection(direction);direction.y=0;direction.normalize();
    right.crossVectors(direction,camera.up).normalize();movement.set(0,0,0);
    if(keys.has("w"))movement.add(direction);if(keys.has("s"))movement.sub(direction);
    if(keys.has("d"))movement.add(right);if(keys.has("a"))movement.sub(right);
    if(keys.has("q"))movement.y--;if(keys.has("e"))movement.y++;
    if(movement.lengthSq())camera.position.addScaledVector(movement.normalize(),dt*(keys.has("shift")?5:1.6));
  }
  renderer.render(scene,camera);
}
$("fullscreen").addEventListener("click",async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();
  }catch{}
});
if(!document.documentElement.requestFullscreen)$("fullscreen").hidden=true;

const localPopup=new URLSearchParams(location.search).has("local")&&!$("preview-manifest");
const publicShare=!localPopup&&location.protocol==="https:";
$("share").hidden=!publicShare;
$("share-state").textContent=publicShare?"읽기 전용 · 공개 링크":
  location.protocol==="file:"?"로컬 프리뷰 · 공유하려면 폴더를 웹에 게시":"로컬 프리뷰 · 외부 공유 링크 아님";
$("share").addEventListener("click",async()=>{
  if(!publicShare)return;
  try{
    await navigator.clipboard.writeText(location.href);
    $("share").textContent="복사 완료";
    setTimeout(()=>{$("share").textContent="링크 복사";},1600);
  }catch{window.prompt("공개 링크를 복사하세요.",location.href);}
});

async function init(){
  const data=await(localPopup?loadLocal():loadPublished());
  manifest=data.manifest;validate(manifest);
  if(!(data.buffer instanceof ArrayBuffer)||data.buffer.byteLength>MAX_BYTES||data.buffer.byteLength<12)
    throw Error("모델 데이터 크기가 유효하지 않습니다");
  $("title").textContent=manifest.title;document.title=manifest.title+" — AXOO 3D Preview";
  status.textContent="공간·재질·조명을 복원하는 중…";progress.value=90;
  renderer=new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=manifest.render.tone==="neutral"?THREE.NeutralToneMapping:THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=clamp(Number(manifest.render.exposure)||1,.01,10);
  renderer.shadowMap.enabled=!!manifest.render.shadows;renderer.shadowMap.type=THREE.PCFShadowMap;
  scene.background=new THREE.Color(manifest.render.background);
  camera=new THREE.PerspectiveCamera(manifest.camera.fov,1,
    clamp(Number(manifest.camera.near)||.05,.001,100),Math.max(3000,Number(manifest.camera.far)||3000,manifest.bounds.radius*20));
  $("view").append(renderer.domElement);renderer.domElement.setAttribute("aria-label","읽기 전용 3D 공간");
  orbit=new OrbitControls(camera,renderer.domElement);orbit.enableDamping=true;orbit.screenSpacePanning=true;
  orbit.minDistance=.1;orbit.maxDistance=Math.max(800,manifest.bounds.radius*20);
  model=(await new GLTFLoader().parseAsync(data.buffer,"")).scene;
  model.traverse(node=>{if(node.isMesh){
    const flags=node.userData.axooPreviewShadow;
    node.castShadow=Array.isArray(flags)?!!flags[0]:true;node.receiveShadow=Array.isArray(flags)?!!flags[1]:true;
  }});scene.add(model);
  restoreLights(manifest.lights,manifest.render.shadows);
  await setEnvironment(manifest.render,data.hdr);
  new ResizeObserver(resize).observe($("view"));resize();reset();connect();renderer.render(scene,camera);
  $("loading").hidden=true;progress.value=100;requestAnimationFrame(animate);
  renderer.domElement.addEventListener("webglcontextlost",e=>{e.preventDefault();fail(Error("그래픽 메모리 연결이 끊겼습니다. 모델이 너무 크거나 장치 성능이 부족할 수 있습니다"));});
}
init().catch(fail);
