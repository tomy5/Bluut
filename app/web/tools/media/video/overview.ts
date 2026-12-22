import {type Page} from "@playwright/test";
import {openApp,csv,importCsv,clickCell,waitForGridDrawn} from "../../../tests/e2e/helpers";
export async function overview(page:Page,shot:(id:number,action:()=>Promise<void>)=>Promise<void>){
  const rows=Array.from({length:105},(_,i)=>{
    const pick=(i*7+Math.floor(i/5))%3;
    const price=[300,150,500][pick]!;
    const n=(i%5)+1;
    return ["2026-12-"+String(1+Math.floor(i/4)).padStart(2,"0"),10001+i,["東京","東京","大阪","横浜"][i%4],"000"+(pick+1),["ノート","ボールペン","ファイル"][pick],price,n,price*n,price*n*11/10].join(",");
  });
  await openApp(page);
  await importCsv(page,csv("注文一覧.csv","注文日,注文番号,店舗,商品コード,商品名,単価,数量,金額,税込金額\n"+rows.join("\n")));
  await waitForGridDrawn(page);
  await shot(5,async()=>{
    await page.waitForTimeout(1150);
    await page.mouse.move(620,430);
    for(let i=0;i<32;i++){
      await page.mouse.wheel(0,16);
      await page.waitForTimeout(34);
    }
    await page.waitForTimeout(640);
    await page.keyboard.press("ControlOrMeta+Home");
    await page.waitForTimeout(540);
    await clickCell(page,1,3);
    await page.waitForTimeout(700);
    await clickCell(page,1,5);
  });
}
