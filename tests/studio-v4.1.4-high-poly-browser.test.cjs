const {chromium}=require("playwright");
const assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch({headless:true,
   ...(process.env.AXOO_CHROME_PATH?{executablePath:process.env.AXOO_CHROME_PATH}:{}),
   args:["--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 try{
  const page=await browser.newPage({viewport:{width:1360,height:820}});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto("http://127.0.0.1:8787/studio/",{waitUntil:"domcontentloaded"});
  await page.locator("#viewport canvas").waitFor({timeout:30000});
  const result=await page.evaluate(async()=>{
    const THREE=await import("three");
    const {libraryStats,MAX_ARTWORK_TRIANGLES,MAX_VISIBLE_CUSTOM_TRIANGLES,HIGH_POLY_WARNING_TRIANGLES,
      HIGH_POLY_SCENE_TRIANGLES,EXTREME_POLY_SCENE_TRIANGLES,scenePixelRatioCap}
      =await import("/studio/assets.js?v=4.1.5");
    // This is a real indexed BufferGeometry: 1,250,000 triangles, above
    // the previous 1.2M ceiling, without allocating millions of positions.
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute("position",new THREE.Float32BufferAttribute([
      -1,0,-1,1,0,-1,0,2,1
    ],3));
    const indices=new Uint32Array(1250000*3);
    for(let i=0;i<indices.length;i+=3){indices[i]=0;indices[i+1]=1;indices[i+2]=2;}
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0xffbb66}));
    const root=new THREE.Group();root.add(mesh);
    const stats=libraryStats(root,"artwork");
    let furnitureRejected=false;
    try{libraryStats(root,"furniture");}catch(e){furnitureRejected=/250,000|25만/.test(e.message);}
    let tooManyMessage="";
    geometry.index.count=MAX_ARTWORK_TRIANGLES*3+3;
    try{libraryStats(root,"artwork");}catch(e){tooManyMessage=e.message;}
    geometry.index.count=1250000*3;
    const sample=new THREE.Group();
    let emptyMessage="";
    try{libraryStats(sample,"artwork");}catch(e){emptyMessage=e.message;}
    geometry.dispose();mesh.material.dispose();
    return {stats:stats.triangles, limit:MAX_ARTWORK_TRIANGLES,
      sceneLimit:MAX_VISIBLE_CUSTOM_TRIANGLES,warning:HIGH_POLY_WARNING_TRIANGLES,
      loadedSceneFits:13377530+2014528<=MAX_VISIBLE_CUSTOM_TRIANGLES,
      heavyThreshold:HIGH_POLY_SCENE_TRIANGLES,extremeThreshold:EXTREME_POLY_SCENE_TRIANGLES,
      pixelCaps:[scenePixelRatioCap(15392058,2),scenePixelRatioCap(26000000,2),scenePixelRatioCap(9000000,2)],
      furnitureRejected,tooManyMessage,emptyMessage};
  });
  assert.equal(result.stats,1250000,"1.25M real triangles now accepted");
  assert.equal(result.limit,6000000);
  assert.equal(result.sceneLimit,30000000);
  assert.equal(result.loadedSceneFits,true);
  assert.deepEqual(result.pixelCaps,[1,.75,2]);
  assert.equal(result.heavyThreshold,15000000);
  assert.equal(result.extremeThreshold,25000000);
  assert.equal(result.warning,1200000);
  assert.equal(result.furnitureRejected,true,"general-purpose asset budget remains strict");
  assert.match(result.tooManyMessage,/6,000,000/);
  assert.match(result.emptyMessage,/표시 가능한 3D 삼각형 메시/);
  assert.deepEqual(errors,[]);
  console.log("PASS v4.1.4: genuine 1.25M-index-triangle mesh accepted intact; 6M hard cap and empty mesh diagnostics");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
