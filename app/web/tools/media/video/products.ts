import {type Page,expect} from "@playwright/test";
import {openApp,importCsv,csv,waitForGridDrawn,clickCell,cellCenter,cellText,ribbonButton} from "../../../tests/e2e/helpers";

const items=[
  ["ノート",300,"方眼","A5サイズ。5ミリ方眼で、図表と文章を一緒に書けます。"],
  ["ボールペン",150,"黒","なめらかに書ける、黒のゲルインク。芯の太さは0.5ミリです。\n替え芯にも対応しています。"],
  ["ファイル",500,"青","A4サイズの書類を整理できる、20ポケットのファイルです。"],
] as const;
const priceList=csv("商品マスタ.csv","商品コード,商品名,単価,仕様,商品ページ,商品説明\n"+items.map(([name,price,spec,desc],i)=>['000'+(i+1),name,price,spec,"https://shop.example/"+encodeURIComponent(name),'"'+desc+'"'].join(",")).join("\n"));
export async function openProducts(page:Page) {
  await openApp(page);
  await importCsv(page,priceList);
  await waitForGridDrawn(page);
  await expect.poll(()=>cellText(page,1,0)).toBe("0002");
}

export async function products(page:Page,shot:(id:number,action:()=>Promise<void>)=>Promise<void>){
  const pause=(n:number)=>page.waitForTimeout(n);
  await openApp(page);
  await shot(60,async()=>{
    await pause(300);
    await importCsv(page,priceList);
    await waitForGridDrawn(page);
    await pause(850);
    await clickCell(page,1,0);
  });
  await shot(67,async()=>{
    for(const i of [2,0]){
      const {clickTypeIcon}=await import("../../../tests/e2e/helpers");
      await clickTypeIcon(page,i);
      await pause(1350);
      await page.keyboard.press("Escape");
      await pause(400);
      await clickCell(page,1,i);
      await pause(500);
    }
  });
  await shot(77,async()=>{
    await page.getByRole("tab",{name:"表示",exact:true}).click();
    await pause(500);
    const button=(name:string)=>page.getByRole("banner").getByRole("button",{name,exact:true}).first();
    await button("行と列の強調").click();
    await pause(500);
    await clickCell(page,0,2);
    await pause(740);
    await clickCell(page,1,2);
    await expect.poll(()=>cellText(page,1,0)).toBe("0002");
  });
  await shot(84,async()=>{
    await clickCell(page,1,4);
    await page.keyboard.press("ArrowRight");
    await pause(400);
    await page.getByTestId("panel-expand").click();
    await expect(page.getByTestId("text-panel-input")).toHaveValue(/替え芯/);
    await pause(2200);
    await page.getByTestId("panel-collapse").click();
    await pause(350);
    const transpose=page.getByRole("banner").getByRole("button",{name:"行と列を入れ替え",exact:true}).first();
    await transpose.click();
    await pause(2350);
    await transpose.click();
    await waitForGridDrawn(page);
  });
  await clickCell(page,1,4);
  await shot(93,async()=>{
    const {x,y}=await cellCenter(page,1,4);
    await pause(900);
    await page.mouse.click(x,y,{button:"right"});
    const item=page.getByRole("menuitem",{name:"デコード"});
    await item.hover();
    await pause(850);
    await item.click();
    await expect.poll(()=>cellText(page,1,4)).toContain("ボールペン");
    await pause(500);
  });
}
