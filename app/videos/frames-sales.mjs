import {execFileSync} from 'node:child_process';
import { chromium } from 'playwright';
import {readFileSync,writeFileSync} from 'node:fs';
const dir='test-results/intro-sales/';
const icon='data:image/svg+xml;base64,'+readFileSync('public/icon.svg').toString('base64');
const voice=JSON.parse(readFileSync(dir+'speech.json'));
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1600,height:900},locale:'ja-JP'});
const style=`
*{box-sizing:border-box}body{margin:0;background:#eaf0fe;color:#142c60;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;font-weight:600;letter-spacing:.015em}
main{height:780px;background:radial-gradient(ellipse at 90% 95%,#c5dbff, transparent 60%),linear-gradient(122deg,#f6f9ff,#dce7ff);position:relative;overflow:hidden}
footer{height:120px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:33px;line-height:1.45;color:white;background:#102450}
footer div{max-width:1450px;text-wrap:balance;line-break:strict}
.brand{display:flex;gap:12px;align-items:center;font-size:42px;font-weight:750;letter-spacing:-.035em}
.brand img{width:60px;height:60px}
aside{position:absolute;left:32px;top:38px;bottom:38px;width:237px;display:flex;flex-direction:column;align-items:flex-start}
aside section{margin:auto 0}
b{color:#315ada;font-size:19px;letter-spacing:.12em}
h2{font-size:34px;line-height:1.44;letter-spacing:0;margin:16px 0 32px}
aside small{font-size:20px;color:#405784;line-height:1.65}
.track{display:flex;gap:5px}
.track i{height:6px;width:17px;background:#bacbe9;border-radius:8px}
.track i.on{background:#345de0}
.window{position:absolute;left:286px;top:30px;width:1280px;height:720px;box-shadow:0 10px 34px #0c285535;background:white}
.full{height:100%;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}
.full .brand{font-size:134px;gap:28px}.full .brand img{width:190px;height:190px}
.full p{font-size:34px;margin:36px 0 0;letter-spacing:.08em}
.full small{position:absolute;bottom:36px;font-size:21px;font-weight:500;color:#4e6187}
.full:before,.full:after{content:"";position:absolute;border-radius:50%;width:780px;height:780px;left:-440px;top:-380px;border:106px solid #fff7}
.full:after{left:auto;top:auto;right:-515px;bottom:-488px;border-color:#fff5}
.deck{padding:54px 102px}.deck .brand{font-size:36px}.deck .brand img{width:46px;height:46px}
h1{font-size:60px;margin:48px 0 42px;letter-spacing:.02em}
.pair{display:flex;align-items:center;gap:34px}
article{background:white;width:600px;border-radius:23px;padding:34px 44px;box-shadow:0 12px 42px #1d387011}
article strong{font-size:26px;color:#3c5491}
.grid{display:grid;grid-template-columns:1fr 1fr;margin-top:25px;gap:3px}
.grid div{background:#f2f5fc;font-size:38px;padding:20px 27px;font-variant-numeric:tabular-nums}
.grid div:nth-child(-n+2){font-size:24px;background:#dbe5ff;color:#354c85}
.grid div.key{background:#d7ecff;color:#1554c5}
.grid div.bad{background:#ffede9;color:#c33c26}
.arrow{font-size:70px;color:#345de0;width:96px;text-align:center}
.note{color:#3f5582;font-size:26px;margin-top:32px}
`;
const brand='<div class="brand"><img src="'+icon+'">Bluut</div>';
const labels={
5:[1,'ブラウザで<br>すぐ使える','インストール不要<br>オフライン対応'],
60:[4,'CSVを開く','列幅の自動調整'],67:[4,'データ型を<br>自動判定','商品コードは<br>先頭のゼロも保持'],
77:[4,'行と列の<br>強調','表示タブ'],84:[4,'長い文章を<br>読む','セルの値<br>行と列を入れ替え'],93:[4,'URLを<br>デコード','商品名を確認'],
100:[5,'注文一覧を<br>貼り付ける','1行目を見出しに'],109:[5,'入力ミスを<br>防ぐ','データ型と入力規則'],
118:[5,'健康診断','黄色い点は<br>両端の不可視文字'],128:[5,'重複を削除','注文の内容を比較'],138:[5,'店舗ごとに<br>まとめる','列の移動と<br>グループ化'],
145:[6,'売上を<br>計算する','2つの表を使う'],155:[6,'LOOKUP','商品コードから<br>商品名と単価を取得'],
165:[6,'金額を求める','単価 × 数量'],174:[6,'金額を確認','150円 × 2本'],180:[6,'税率を<br>定数にする','税込金額を計算'],190:[6,'東京店の<br>売上は？','絞り込みと集計'],
200:[7,'100万行の<br>売上データ','実際の操作速度'],207:[7,'並べ替え','金額の大きい順'],212:[7,'注文を検索','注文番号で探す'],219:[7,'月の売上を<br>確かめる','2026年2月'],
230:[8,'履歴を残す','Bluut形式で保存'],240:[8,'履歴から<br>取り出す','別のブックに保存'],249:[8,'結果を渡す','CSV・Excel形式'],
255:[9,'ユーザー<br>定義関数','TypeScript'],261:[9,'マクロ','ブレークポイント<br>変数の確認'],270:[10,'速く、<br>見やすく、<br>壊さずに。','']};
function issues(t){
 const points=['商品コードの先頭のゼロが消える','数式をコピーし忘れる','並べ替えや検索に時間がかかる'];
 const answers=['商品コードはテキストで保持','数式は列全体に適用','大量のデータも軽快に操作'];
 const examples=['0002　→　2','最終行の金額が空欄','<svg width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="22" cy="22" r="18"/><path d="M22 11V22L30 27"/></svg>　処理待ち'];
 const active=[20,27,34].indexOf(t);
 const rows=points.map((point,i)=>{
   const focus=i===active;
   return '<div style="display:flex;align-items:center;gap:36px;padding:0 40px;height:124px;margin:17px 0;border-radius:18px;background:'+(focus?'#204fc7':'#ffffffdb')+';color:'+(focus?'white':active===-1?'#172f61':'#576986')+'"><span style="font-size:28px;font-weight:700;letter-spacing:.07em;color:'+(focus?'#d0e6ff':'#4466c2')+'">0'+(i+1)+'</span><span style="font-size:'+(t===41?33:41)+'px">'+point+'</span><span style="display:flex;align-items:center;font-size:30px;margin-left:auto;color:'+(focus?'white':'#2452c6')+'">'+(focus?examples[i]:t===41?'→　'+answers[i]:'')+'</span></div>';
 }).join('');
 return '<div class="deck">'+brand+'<h1 style="font-size:53px;margin:45px 0 38px">'+(t===41?'Bluutで、こうした手間や見落としを減らす。':'Excelを使っていて、こんな経験はありませんか？')+'</h1>'+rows+'</div>';
}
// 売上表の実際の録画から、グループ化前後の同じ2列を切り出す。
const sales=JSON.parse(readFileSync(dir+'sales.json'));
function storeView(id,offset,title){
 const time=sales.cues.find(c=>c.id===id).from+offset;
 const png=execFileSync('ffmpeg',['-v','error','-ss',String(time),'-i',dir+'sales.webm','-vf','crop=288:134:240:182','-frames:v','1','-f','image2pipe','-vcodec','png','-']);
 return '<div style="width:630px"><div style="font-size:30px;color:#254998;margin-bottom:16px">'+title+'</div><img width="630" src="data:image/png;base64,'+png.toString('base64')+'"></div>';
}
function comfort(t){
 if(t===46||t===70)return '<div class="full">'+brand+'<p style="font-size:48px">'+(t===46?'こだわったのは、操作の快適さ。':'操作の快適さを、実際の画面で。')+'</p></div>';
 if(t===63)return '<div class="deck">'+brand+'<h1>同じ店名をまとめて、区切りを見やすく</h1><div class="pair">'+storeView(138,1.41,'グループ化する前')+'<div class="arrow">→</div>'+storeView(145,.62,'グループ化した後')+'</div></div>';
 const ribbon=t===57;
 const image=readFileSync(dir+(ribbon?'100':'77')+'.png').toString('base64');
 const detail=ribbon?'メニューを絞って、次の操作を選びやすく':'行と列を強調して、見たい値を探しやすく';
 const box=ribbon?'width:3008px;left:0;top:0':'width:4061px;left:-759px;top:-576px';
 return '<div class="deck">'+brand+'<h1 style="margin:46px 0 36px">'+detail+'</h1><div style="overflow:hidden;position:relative;border-radius:16px;box-shadow:0 12px 40px #122b6518;height:424px"><img src="data:image/png;base64,'+image+'" style="position:absolute;'+box+'"></div></div>';
}
function graphic(t,at){
 if(t>=15&&t<=41)return issues(t);
 if(t>=46&&t<74)return comfort(t);
 if(t>=74){t-=14;at-=14;}
 if(t===190&&at>193){labels[t]=[6,'東京店の売上','税込 1,650円'];}
 if(t<5||t>=273)return '<div class="full">'+brand+'<p>'+(t<5?'大きな表も軽快に扱えるスプレッドシート':'できることより、使えることを大切に。')+'</p>'+(t>=273?'<small>VOICEVOX:春日部つむぎ</small>':'')+'</div>';
 const [ch,title,desc]=labels[t]??[];
 if(ch)return '<aside>'+brand+'<section><b>CHAPTER '+String(ch).padStart(2,'0')+'</b><h2>'+title+'</h2><small>'+desc+'</small></section><div class="track">'+Array.from({length:10},(_,i)=>'<i class="'+(i<ch?'on':'')+'"></i>').join('')+'</div></aside><div class="window"></div>';
 throw Error('Missing scene '+t);
}
const starts=[...new Set(voice.map(v=>v.scene))].sort((a,b)=>a-b);
const frames=new Set(starts);
for(const [i,v] of voice.entries()){
 if(voice[i-1]?.scene===v.scene)frames.add(v.start);
}
frames.add(292.6);
const seq=[...frames].sort((a,b)=>a-b);
const table=[];
for(const [i,t] of seq.entries()){
 const shot=starts.filter(s=>s<=t).at(-1);
 const line=t>292?'':voice.findLast(v=>v.start<=t+.02&&v.start>=shot)?.text??voice.find(v=>v.scene===shot)?.text??voice.findLast(v=>v.start<t)?.text;
 const art=graphic(shot,t);
 await page.setContent('<!doctype html><html lang="ja"><style>'+style+'</style><main>'+art+'</main><footer><div>'+line+'</div></footer></html>');
 await page.evaluate(()=>document.fonts.ready);
 if(await page.locator('footer div').evaluate(el=>el.offsetHeight>110))throw Error(line);
 const file='frame'+i+'.png';
 await page.screenshot({path:dir+file});
 table.push({file,time:t,shot,line});
}
writeFileSync(dir+'frames.json',JSON.stringify(table,null,2));
await browser.close();
