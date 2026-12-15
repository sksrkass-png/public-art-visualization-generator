const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const OBJ=Buffer.from("o Group_Test\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n");
(async()=>{
 const browser=await chromium.launch({headless:true,
   ...(process.env.AXOO_CHROME_PATH?{executablePath:process.env.AXOO_CHROME_PATH}:{}),
   args:["--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
   await page.goto("http://127.0.0.1:8787/studio/?panels=open",{waitUntil:"domcontentloaded"});
   await page.locator("#viewport canvas").waitFor({timeout:30000});
   await page.locator("#multi-art-file").setInputFiles({name:"group-extra.obj",mimeType:"text/plain",buffer:OBJ});
   await page.waitForFunction(()=>document.querySelector("#multi-art-status")?.textContent.includes("작품 2/8개"),null,{timeout:30000});
   const id=await page.locator("#multi-art-select").inputValue();
   const reveal=async selector=>page.locator(selector).evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==="DETAILS")p.open=true;});
   const snapshot=async()=>{
     await reveal("#export-json");
     const [dl]=await Promise.all([page.waitForEvent("download",{timeout:30000}),page.locator("#export-json").click()]);
     return JSON.parse(fs.readFileSync(await dl.path(),"utf8"));
   };
   const choose=async()=>{await reveal("#precision-group-list");await page.locator('[data-precision-group-id="0"]').check();await page.locator('[data-precision-group-id="'+id+'"]').check();};
   const rightClick=async()=>{
     const rect=await page.locator("#viewport canvas").boundingBox();
     await page.mouse.click(rect.x+rect.width*.18,rect.y+rect.height*.2,{button:"right"});
     await page.locator("#artwork-context-menu").waitFor({state:"visible"});
   };
   const menu=label=>page.locator("#artwork-context-menu").getByRole("button",{name:label});
   const xField=page.locator('[data-transform="position"][data-axis="x"]');
   const move=async amount=>{await reveal('#workspace-transform-panel');const start=Number(await xField.inputValue());await xField.fill(String(start+amount));await xField.dispatchEvent("change");};
   const extra=s=>s.extras.find(o=>String(o.id)===id);
   const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,a+" != "+b);
   await choose();
   await rightClick();await menu("함께 이동 (G)").click();
   const before=await snapshot();
   await move(2);
   const moved=await snapshot();
   near(moved.artwork.transform.p[0]-before.artwork.transform.p[0],2);
   near(extra(moved).transform.p[0]-extra(before).transform.p[0],2);
   await rightClick();await menu("그룹 지정").click();
   const grouped=await snapshot();
   assert.ok(grouped.artwork.transform.groupId>0);
   assert.equal(grouped.artwork.transform.groupId,extra(grouped).groupId);
   const [zip]=await Promise.all([page.waitForEvent("download",{timeout:60000}),page.locator("#project-quick-save").click()]);
   await page.locator("#import-project").setInputFiles(await zip.path());
   await page.waitForFunction(()=>document.querySelector("#save-status")?.textContent.includes("브라우저에서 로컬 처리"),null,{timeout:45000});
   await page.locator("#multi-art-select").selectOption(id);
   await page.locator("#multi-art-select-edit").click();
   const restored=await snapshot();assert.equal(restored.artwork.transform.groupId,extra(restored).groupId);
   await move(1);
   const groupMove=await snapshot();
   near(groupMove.artwork.transform.p[0]-restored.artwork.transform.p[0],1);
   near(extra(groupMove).transform.p[0]-extra(restored).transform.p[0],1);
   await rightClick();await menu("그룹 해제").click();
   const ungrouped=await snapshot();
   assert.equal(ungrouped.artwork.transform.groupId,undefined);assert.ok(!extra(ungrouped).groupId);
   await page.locator("#multi-art-select-edit").click();
   await move(1);const solo=await snapshot();
   near(solo.artwork.transform.p[0],ungrouped.artwork.transform.p[0]);near(extra(solo).transform.p[0]-extra(ungrouped).transform.p[0],1);
   await choose();
   await rightClick();
   page.once("dialog",d=>d.accept());
   await menu("선택 객체 삭제").click();
   const deleted=await snapshot();assert.equal(deleted.artwork.transform.hidden,true);assert.equal(extra(deleted),undefined);
   await rightClick();await menu("메인 작품 다시 표시").click();
   const shown=await snapshot();assert.notEqual(shown.artwork.transform.hidden,true);
   assert.deepEqual(errors,[]);
   console.log("PASS v4.2: main + extra selection, equal delta, right-click group/ungroup, ZIP persistence, batch delete/restore");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
