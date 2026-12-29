const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const cp=require("node:child_process");
const OBJ=Buffer.from("o Private_Source_Name\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n");
(async()=>{
 const browser=await chromium.launch({headless:true,
   ...(process.env.AXOO_CHROME_PATH?{executablePath:process.env.AXOO_CHROME_PATH}:{}),
   args:["--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 const ctx=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
 const page=await ctx.newPage(),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const folder=fs.mkdtempSync(path.join(process.cwd(),"preview-test-"));
 try{
   await page.goto("http://127.0.0.1:8787/studio/?panels=open",{waitUntil:"domcontentloaded"});
   await page.locator("#viewport canvas").waitFor({timeout:40000});
   await page.locator("#project-name").fill("AXOO Exhibition Test");
   await page.locator("#multi-art-file").setInputFiles({name:"private-source.obj",mimeType:"text/plain",buffer:OBJ});
   await page.waitForFunction(()=>document.querySelector("#multi-art-status")?.textContent.includes("작품 2/8개"),null,{timeout:40000});
   const [popup]=await Promise.all([page.waitForEvent("popup"),page.locator("#preview-local").click()]);
   popup.on("pageerror",e=>errors.push(e.message));
   await popup.locator("#loading").waitFor({state:"hidden",timeout:90000});
   assert.equal(await popup.locator("#title").textContent(),"AXOO Exhibition Test");
   assert.equal(await popup.locator("#project-name").count(),0);
   await popup.locator("#walk").click();assert.equal(await popup.locator("#walk").getAttribute("aria-pressed"),"true");
   await popup.keyboard.down("w");await popup.waitForTimeout(500);await popup.keyboard.up("w");
   await popup.locator("#reset").click();assert.equal(await popup.locator("#orbit").getAttribute("aria-pressed"),"true");
   await popup.close();
   const [dl]=await Promise.all([page.waitForEvent("download",{timeout:90000}),page.locator("#preview-export").click()]);
   assert.match(dl.suggestedFilename(),/-preview\.zip$/);
   cp.execFileSync("unzip",["-q",await dl.path(),"-d",folder]);
   const manifest=JSON.parse(fs.readFileSync(path.join(folder,"manifest.json"),"utf8"));
   assert.equal(manifest.schema,"axoo-preview-v1");assert.equal(manifest.title,"AXOO Exhibition Test");
   assert.ok(manifest.lights.length>=3);assert.ok(manifest.byteLength>100);
   assert.ok(manifest.camera.position.length===3&&manifest.bounds.radius>0);
   assert.ok(!fs.existsSync(path.join(folder,"project.json")));
   assert.ok(!fs.existsSync(path.join(folder,"assets")));
   assert.ok(!JSON.stringify(manifest).includes("private-source"));
   assert.equal(manifest.transport,"script-base64");
   const glb=Buffer.concat(manifest.files.map(f=>{
     const script=fs.readFileSync(path.join(folder,f.path),"utf8");
     const match=script.match(/^globalThis\.__AXOO_PREVIEW_CHUNK__=(.*);\s*$/);
     assert.ok(match);const chunk=Buffer.from(JSON.parse(match[1]),"base64");assert.equal(chunk.length,f.bytes);return chunk;
   }));
   assert.equal(glb.length,manifest.byteLength);assert.equal(glb.toString("ascii",0,4),"glTF");
   const jsonLength=glb.readUInt32LE(12),json=JSON.parse(glb.toString("utf8",20,20+jsonLength));
   assert.ok(json.meshes.length>1);assert.ok(!JSON.stringify(json).includes("Private_Source_Name"));
   assert.ok(!JSON.stringify(json).includes("editorOnly"));
   // Regression for the user's actual workflow: double-click extracted index.html.
   const local=await browser.newContext({viewport:{width:1280,height:720}});
   const localViewer=await local.newPage();localViewer.on("pageerror",e=>errors.push(e.message));
   localViewer.on("console",m=>{if(m.type()==="error")console.log("file-console:",m.text());});
   await localViewer.goto(pathToFileURL(path.join(folder,"index.html")).href,{waitUntil:"domcontentloaded"});
   await localViewer.locator("#loading").waitFor({state:"hidden",timeout:90000});
   assert.equal(await localViewer.locator("#title").textContent(),manifest.title);
   assert.match(await localViewer.locator("#share-state").textContent(),/로컬 프리뷰/);
   assert.equal(await localViewer.locator("#share").isVisible(),false);
   await localViewer.locator("#walk").click();assert.equal(await localViewer.locator("#walkpad").isVisible(),true);
   await local.close();
   // Independent recipient session: no opener, no local editor or project data.
   const recipient=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
   const viewer=await recipient.newPage();viewer.on("pageerror",e=>errors.push(e.message));
   await viewer.goto("http://127.0.0.1:8787/"+path.basename(folder)+"/",{waitUntil:"domcontentloaded"});
   await viewer.locator("#loading").waitFor({state:"hidden",timeout:90000});
   assert.equal(await viewer.locator("#title").textContent(),manifest.title);
   assert.equal(await viewer.locator("canvas").count(),1);
   assert.equal(await viewer.locator("#project-name").count(),0);
   await viewer.locator("#fit").click();await viewer.locator("#walk").click();
   assert.equal(await viewer.locator("#walkpad").isVisible(),true);
   await viewer.locator("#orbit").click();assert.equal(await viewer.locator("#walkpad").isVisible(),false);
   await recipient.close();
   await page.locator("#preview-publish-url").fill("https://example.com/presentation/");
   assert.deepEqual(errors,[]);
   console.log("PASS v4.3.1: studio preview, portable ZIP via file://, separate mobile HTTP recipient, imported geometry, privacy and walkthrough");
 }finally{fs.rmSync(folder,{recursive:true,force:true});await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
