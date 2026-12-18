import {test} from "@playwright/test";
import {mkdirSync, writeFileSync} from "node:fs";

const scene = process.env.SCENE!;
test("紹介動画 "+scene, async ({page})=>{
  const start=performance.now();
  const now=()=>(performance.now()-start)/1000;
  const dir="test-results/intro-sales";
  mkdirSync(dir,{recursive:true});
  const cues: {id:number;from:number;to:number}[]=[];
  await page.addInitScript(()=>{
    addEventListener("DOMContentLoaded",()=>{
      const dot=document.createElement("div");
      dot.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;width:21px;height:21px;border-radius:50%;background:#3567ff33;border:2px solid #315fee;box-shadow:0 0 0 2px #fffe;transform:translate(-50%,-50%);display:none;transition:scale .12s";
      document.body.append(dot);
      addEventListener("mousemove",e=>Object.assign(dot.style,{display:"block",left:e.clientX+"px",top:e.clientY+"px"}),true);
      addEventListener("mousedown",()=>dot.style.background="#315feeb0",true);
      addEventListener("mouseup",()=>setTimeout(()=>dot.style.background="#3567ff33",220),true);
    });
  });
  const run=(await import("./"+scene+".ts"))[scene];
  await run(page,async (id:number,action:()=>Promise<void>)=>{
    await page.waitForTimeout(350);
    const from=now();
    await action();
    await page.waitForTimeout(1000);
    const to=now();
    cues.push({id,from,to});
    console.log(id,(to-from).toFixed(2));
    await page.screenshot({path:dir+"/"+id+".png"});
  });
  await page.waitForTimeout(450);
  const end=now();
  const video=page.video()!;
  await page.close();
  await video.saveAs(dir+"/"+scene+".webm");
  writeFileSync(dir+"/"+scene+".json",JSON.stringify({end,cues}));
});
