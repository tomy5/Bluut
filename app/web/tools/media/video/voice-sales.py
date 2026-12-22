from pathlib import Path
from urllib.request import Request,urlopen
from urllib.parse import urlencode
import re,json,wave,io
out=Path('test-results/intro-sales')
out.mkdir(parents=True,exist_ok=True)
rows=re.findall(r'^\| (\d):(\d\d) \| .*? \| (.*?) \|$',Path('../../docs/marketing/intro-long-ja.md').read_text(),re.M)
lines={int(m)*60+int(s):line for m,s,line in rows}
assert len(lines)==39
def post(route,data=None,**params):
    return urlopen(Request('http://127.0.0.1:50021/'+route+'?'+urlencode(dict(speaker=8,**params)),data=json.dumps(data).encode() if data else b'',headers={'Content-Type':'application/json'}),timeout=90).read()
def seconds(buf):
    with wave.open(io.BytesIO(buf)) as w:return w.getnframes()/w.getframerate()
parts=[]
for i,(start,text) in enumerate(lines.items()):
    end=(list(lines)+[294])[i+1]
    sentences=re.findall('[^。！？]+[。！？]?',text)
    queries=[]
    for j,t in enumerate(sentences):
        speech=t.replace('Excel','エクセル').replace('行を追加','ぎょうを追加').replace('表計算','ひょうけいさん').replace('一度開けば','いちどひらけば').replace('Bluut','ブルート').replace('CSV','シーエスブイ').replace('百万行','ひゃくまんぎょう').replace('一行目','いちぎょうめ').replace('一行','いちぎょう').replace('二行','にぎょう').replace('行まで','ぎょうまで').replace('行を','ぎょうを').replace('行と列','ぎょうとれつ').replace('四桁','よんけた').replace('二本で','にほんで')
        q=json.loads(post('audio_query',text=speech))
        q.update(speedScale=1.13,intonationScale=1.05,prePhonemeLength=0.065,postPhonemeLength=0.11)
        print(start,t,q['kana'],flush=True)
        queries.append(q)
    budget=end-start-(1 if start==287 else .48)
    for k in range(3):
        clips=[post('synthesis',q) for q in queries]
        total=sum(map(seconds,clips))
        if total<=budget:break
        for q in queries:q['speedScale']*=total/budget*1.015
    print('duration',start,round(total,2),end-start,round(queries[0]['speedScale'],3),flush=True)
    assert total<end-start-.1
    # 早口にした分、操作を確認してから次の文を聞けるように間を配る。
    spare=end-start-total
    lead=min(.6,spare*.24)
    gap=min(1.3 if start>=60 else .45,(spare-lead)*.55/max(1,len(clips)-1))
    cursor=start+lead
    for j,(t,buf) in enumerate(zip(sentences,clips)):
        name=f'voice-{start}-{j}.wav'
        (out/name).write_bytes(buf)
        parts.append(dict(scene=start,start=cursor,stop=cursor+seconds(buf),text=t,wav=name))
        cursor+=seconds(buf)+gap
(out/'speech.json').write_text(json.dumps(parts,ensure_ascii=False,indent=2))
