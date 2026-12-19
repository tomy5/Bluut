// 透明な字幕を作成する。操作や金額にかからない位置に合成する。
import {chromium} from "playwright";
import {readFileSync} from "node:fs";
const dir = "../../out/film/";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width:1280,height:90}});
  await page.setContent(`<style>
    body{margin:0;display:grid;place-items:center;height:90px}
    div{font:600 29px/1.4 "Hiragino Sans",sans-serif;color:white;padding:9px 23px;
      background:rgba(14,29,59,.91);border-radius:12px;letter-spacing:.02em}
  </style><div></div>`);
  for (const {text,file} of JSON.parse(readFileSync(dir+"speech.json","utf8"))) {
    const h=await page.locator("div").evaluate((e,t)=>{e.textContent=t;return e.clientHeight},text);
    if(h>80)throw Error(text);
    await page.screenshot({path:dir+file+".png",omitBackground:true});
  }
  const logo=readFileSync("public/icon.svg").toString("base64");
  await page.setViewportSize({width:1280,height:720});
  await page.setContent(`<style>
    body{margin:0;background:linear-gradient(0deg,#fafcff 10%,#f8faffee 58%,#f8faffbb);
      color:#274baf;text-align:center;font:700 92px "Hiragino Sans",sans-serif}
    main{padding-top:264px;display:flex;align-items:center;justify-content:center;gap:19px}
    small{position:absolute;bottom:18px;right:26px;font-size:17px;color:#455574}
  </style><main><img width="114" src="data:image/svg+xml;base64,${logo}">Bluut</main>
  <small>VOICEVOX:春日部つむぎ</small>`);
  await page.screenshot({path:dir+"end.png",omitBackground:true});
} finally {await browser.close()}
