const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {execFileSync}=require("node:child_process");
const OBJ=Buffer.from([
"o TestSculpture","v 0 0 0","v 1 0 0","v 0 1 0","v 0 0 1",
"f 1 2 3","f 1 2 4","f 1 3 4","f 2 3 4"
].join("\n")+"\n");
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.AXOO_CHROME_PATH?{executablePath:process.env.AXOO_CHROME_PATH}:{}),
  args:["--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 const page=await browser.newPage({viewport:{width:1400,height:860},acceptDownloads:true});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
  await page.goto("http://127.0.0.1:8787/studio/",{waitUntil:"domcontentloaded"});
  await page.locator("#viewport canvas").waitFor({timeout:30000});
  for(let i=1;i<=7;i++){
   const name="extra-sculpture-"+i+".obj";
   await page.locator("#multi-art-file").setInputFiles({name,mimeType:"text/plain",buffer:OBJ});
   const expected="작품 "+(i+1)+"/8개";
   await page.waitForFunction(text=>document.querySelector("#multi-art-status")?.textContent.includes(text),expected,{timeout:25000});
   assert.equal(await page.locator("#multi-art-select option").count(),i+1,
     "additional artworks remain individually selectable");
   assert.equal(await page.locator("#multi-art-file").isDisabled(),i===7);
  }
  const count=await page.locator("#multi-art-status").textContent();
  assert.match(count,/추가 슬롯 0개/);
  const [zip]=await Promise.all([page.waitForEvent("download",{timeout:90000}),page.locator("#project-quick-save").click()]);
  const archive=await zip.path();
  const names=execFileSync("unzip",["-Z1",archive],{encoding:"utf8"});
  assert.equal((names.match(/assets\/library\/lib\d+\.obj/g)||[]).length,7,
    "seven independent OBJ sources must persist in ZIP");
  await page.locator("#import-project").setInputFiles(archive);
  await page.waitForFunction(()=>document.querySelector("#multi-art-status")?.textContent.includes("작품 8/8개"),null,{timeout:60000});
  assert.equal(await page.locator("#multi-art-file").isDisabled(),true);
  assert.equal(await page.locator("#multi-art-select option").count(),8);
  assert.deepEqual(errors,[]);
  console.log("PASS v4.1.3: 7 imported OBJ + original = 8, ninth blocked, full ZIP restore");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
