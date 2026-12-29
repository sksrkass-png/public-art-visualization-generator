// v4.3 — immutable public presentation package. No editor ZIP or uploads.
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import JSZip from "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";

export const PREVIEW_SCHEMA="axoo-preview-v1";
export const CHUNK_BYTES=20*1024*1024;
export const MAX_PREVIEW_BYTES=320*1024*1024;
const base=new URL(".",import.meta.url);

function visibleWalk(root,fn){
  if(!root.visible||root.userData?.editorOnly)return;
  fn(root);
  for(const child of root.children)visibleWalk(child,fn);
}
function describeLight(light){
  const type=light.isHemisphereLight?"hemisphere":light.isDirectionalLight?"directional":
    light.isSpotLight?"spot":light.isPointLight?"point":light.isAmbientLight?"ambient":null;
  if(!type)return null;
  const cam=light.shadow?.camera;
  return {type,color:light.color.getHex(),intensity:light.intensity,
    position:light.getWorldPosition(new THREE.Vector3()).toArray(),
    ...(light.target?{target:light.target.getWorldPosition(new THREE.Vector3()).toArray()}:{}),
    ...(light.isHemisphereLight?{groundColor:light.groundColor.getHex()}:{}),
    ...(light.isPointLight||light.isSpotLight?{distance:light.distance,decay:light.decay}:{}),
    ...(light.isSpotLight?{angle:light.angle,penumbra:light.penumbra}:{}),
    ...(cam?{shadow:{enabled:light.castShadow,resolution:light.shadow.mapSize.toArray(),
      bias:light.shadow.bias,normalBias:light.shadow.normalBias,radius:light.shadow.radius,
      near:cam.near,far:cam.far,...(cam.isOrthographicCamera?
        {left:cam.left,right:cam.right,top:cam.top,bottom:cam.bottom}:{})}}:{})};
}
export async function buildPreviewSnapshot({roots,ground,plan,lights,camera,target,scene,renderer,
  environmentMode,hdrFile,projectName,onProgress=()=>{}}){
  onProgress("공개 장면 스냅샷 생성 중…");
  scene.updateMatrixWorld(true);
  // Clones share geometry/images but have independent nodes and material metadata.
  // Only visible presentation content; never include editable source bundles or userData.
  const exportRoot=new THREE.Group();
  exportRoot.name="AXOO Preview";
  const materials=new Map(),textures=new Map();
  function cleanTexture(t){
    if(!textures.has(t)){
      const copy=t.clone();copy.name="";copy.userData={};textures.set(t,copy);
    }
    return textures.get(t);
  }
  function cleanMaterial(m){
    if(!materials.has(m)){
      const copy=m.clone();copy.name="";copy.userData={};
      for(const key of Object.keys(copy))if(copy[key]?.isTexture)copy[key]=cleanTexture(copy[key]);
      materials.set(m,copy);
    }
    return materials.get(m);
  }
  const lightSpecs=[];
  const bounds=new THREE.Box3();
  const box=new THREE.Box3();
  function addRoot(source,includeBounds){
    if(!source?.visible||source.userData?.editorOnly)return;
    visibleWalk(source,node=>{
      if(node.isLight){const spec=describeLight(node);if(spec)lightSpecs.push(spec);}
      if(includeBounds&&node.isMesh){
        if(node.isInstancedMesh){if(!node.boundingBox)node.computeBoundingBox();}
        else if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
        const local=node.isInstancedMesh?node.boundingBox:node.geometry.boundingBox;
        if(local)bounds.union(box.copy(local).applyMatrix4(node.matrixWorld));
      }
    });
    const cloned=cloneSkinned(source);
    function prune(node){
      if(!node.visible||node.userData?.editorOnly||node.isLight||node.isCamera){
        node.removeFromParent();return false;
      }
      node.name="";
      node.userData=node.isMesh?{axooPreviewShadow:[!!node.castShadow,!!node.receiveShadow]}:{};
      if(node.material)node.material=Array.isArray(node.material)?node.material.map(cleanMaterial):cleanMaterial(node.material);
      for(const child of [...node.children])prune(child);
      return true;
    }
    // Roots are direct scene children in the editor. Preserve their world transform.
    if(prune(cloned)){
      source.matrixWorld.decompose(cloned.position,cloned.quaternion,cloned.scale);
      cloned.updateMatrix();
      exportRoot.add(cloned);
    }
  }
  let buffer;
  try{
    for(const root of roots)addRoot(root,true);
    addRoot(ground,false);addRoot(plan,false);
    for(const light of lights)if(light.visible){const spec=describeLight(light);if(spec)lightSpecs.push(spec);}
    if(bounds.isEmpty()){
      bounds.setFromObject(exportRoot);
      if(bounds.isEmpty())throw Error("공개할 장면에 모델이 없습니다.");
    }
    const center=bounds.getCenter(new THREE.Vector3());
    const radius=Math.max(.1,bounds.getBoundingSphere(new THREE.Sphere()).radius);
    const env=environmentMode==="hdr"&&hdrFile?"hdr":
      ["smooth-studio","outdoor-soft"].includes(environmentMode)?environmentMode:"room";
    const manifest={schema:PREVIEW_SCHEMA,title:String(projectName||"공간 제안").slice(0,100),
      camera:{position:camera.position.toArray(),target:target.toArray(),fov:camera.fov,near:camera.near,far:camera.far},
      bounds:{center:center.toArray(),radius,groundY:ground?.visible?ground.position.y:bounds.min.y},
      render:{background:scene.background?.isColor?scene.background.getHex():0xdce0e2,
        environment:env,environmentIntensity:scene.environmentIntensity,
        tone:renderer.toneMapping===THREE.NeutralToneMapping?"neutral":"aces",
        exposure:renderer.toneMappingExposure,shadows:renderer.shadowMap.enabled},
      lights:lightSpecs};
    onProgress("공개용 GLB 생성 중… (고용량 모델은 시간이 걸릴 수 있습니다)");
    buffer=await new GLTFExporter().parseAsync(exportRoot,{binary:true,onlyVisible:true});
    if(!(buffer instanceof ArrayBuffer)||buffer.byteLength>MAX_PREVIEW_BYTES)
      throw Error("공개용 GLB 저장 한도 320MB 초과 또는 생성 실패 · 모델을 경량화해 주세요.");
    const hdr=env==="hdr"?hdrFile:null;
    return {manifest,buffer,hdr};
  }finally{
    // Never dispose source geometry: only release export-only material and texture clones.
    for(const m of materials.values())m.dispose();
    for(const t of textures.values())t.dispose();
  }
}

export async function makePreviewArchive(snapshot,onProgress=()=>{}){
  const {manifest,buffer,hdr}=snapshot;
  const zip=new JSZip();
  const files=[];
  for(let offset=0,index=1;offset<buffer.byteLength;offset+=CHUNK_BYTES,index++){
    const path="scene-"+String(index).padStart(3,"0")+".bin";
    const chunk=buffer.slice(offset,offset+CHUNK_BYTES);
    zip.file(path,chunk);files.push({path,bytes:chunk.byteLength});
  }
  const data={...manifest,files,byteLength:buffer.byteLength,hdr:hdr?"environment.hdr":null};
  zip.file("manifest.json",JSON.stringify(data,null,2));
  if(hdr)zip.file("environment.hdr",hdr);
  for(const [name,path] of [["index.html","preview-viewer.html"],["viewer.js","preview-viewer.js"],["reflection-environments.js","reflection-environments.js"]]){
    const response=await fetch(new URL(path,base),{cache:"no-cache"});
    if(!response.ok)throw Error("공개 뷰어 파일을 가져오지 못했습니다: "+path);
    let code=await response.text();
    // The editor preview URL serves this same HTML; published folder uses viewer.js.
    if(name==="index.html")code=code.replace('src="./preview-viewer.js?v=4.3"','src="./viewer.js"');
    zip.file(name,code);
  }
  zip.file("README.txt",[
    "AXOO CREATIVE 3D STUDIO · 공개용 3D 프리뷰",
    "1. 이 ZIP을 풀고, 모든 파일을 하나의 폴더에 유지합니다.",
    "2. 폴더를 HTTPS 정적 웹 호스팅(GitHub Pages 등)에 올립니다.",
    "3. 공개 URL의 index.html 또는 해당 폴더 주소를 다른 기기의 브라우저에서 열어 확인한 뒤 전달합니다.",
    "파일을 하나라도 빼거나 이름을 바꾸면 모델이 열리지 않습니다. 로컬 file:// 더블클릭은 지원하지 않습니다.",
    "인터넷 연결 및 WebGL을 지원하는 브라우저가 필요합니다. 3D 데이터는 공개 파일에서 추출할 수 있습니다.",
    "내부 편집 설정과 원본 프로젝트 ZIP은 포함하지 않습니다. 공개 가능한 장면만 게시하세요."
  ].join("\n"));
  let last=-1;
  return zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:1}},p=>{
    const n=Math.floor(p.percent/10)*10;
    if(n!==last){last=n;onProgress("공유용 ZIP 압축 "+n+"%");}
  });
}

export function normalizePublishedUrl(raw){
  const url=new URL(String(raw).trim());
  if(url.protocol!=="https:"||url.username||url.password)
    throw Error("외부에서 접근 가능한 HTTPS 주소를 입력하세요.");
  if(/\.(zip|glb|bin|json)$/i.test(url.pathname)||url.hash.startsWith("#local"))
    throw Error("ZIP 파일이 아니라 공개 뷰어의 index.html 또는 폴더 주소를 입력하세요.");
  return url.href;
}

// Open synchronously in a click handler. Only the matching same-origin child can request data.
export function openLocalPreview(snapshotPromise){
  const url=new URL("preview-viewer.html?local=1",base);
  const child=window.open(url,"_blank");
  if(!child)throw Error("팝업이 차단되었습니다. 이 사이트의 팝업을 허용해 주세요.");
  const origin=url.origin;
  let timer;
  const cleanup=()=>{clearTimeout(timer);window.removeEventListener("message",receive);};
  async function receive(event){
    if(event.origin!==origin||event.source!==child||event.data?.type!=="axoo-preview-request")return;
    cleanup();
    try{
      const snapshot=await snapshotPromise;
      if(!child.closed)child.postMessage({type:"axoo-preview-data",...snapshot},origin,[snapshot.buffer]);
    }catch(error){
      if(!child.closed)child.postMessage({type:"axoo-preview-error",message:error.message||"프리뷰 생성 실패"},origin);
    }
  }
  window.addEventListener("message",receive);
  timer=setTimeout(cleanup,120000);
  return child;
}
