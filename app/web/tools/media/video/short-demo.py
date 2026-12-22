"""日本語短編。app/web で実行。収録素材には既存の撮影番号を使う。"""
from pathlib import Path
import io, re, json, os, wave, subprocess, math, array
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from concurrent.futures import ThreadPoolExecutor

out = Path('../../out/film').resolve()
out.mkdir(parents=True, exist_ok=True)
takes = Path(os.getenv('TAKES', 'test-results/intro-sales')).resolve()
script = Path('../../docs/marketing/intro-short-ja.md').read_text()
scenes = [(int(i), int(d), s) for i,d,s in re.findall(r'^\| (\d+) \| (\d+) \| (.*?) \|$', script, re.M)]
port = os.getenv('VOICE_PORT','50021')
def post(route, data=None, **params):
    url = f'http://127.0.0.1:{port}/'+route+'?'+urlencode(dict(speaker=8,**params))
    return urlopen(Request(url, data=json.dumps(data).encode() if data else b'', headers={'Content-Type':'application/json'}),timeout=90).read()

def narrate():
    start = 0
    lines = []
    for i,d,text in scenes:
        sentences = re.findall('[^。！？]+[。！？]?',text)
        audio = []
        for j,t in enumerate(sentences):
            speech = t.replace('4,987万円','よんせんきゅうひゃくはちじゅうななまんえん').replace('Bluut','ブルート').replace('100万行','ひゃくまんぎょう').replace('2行','にぎょう').replace('行と列','ぎょうとれつ').replace('の行','のぎょう').replace('一件','いっけん')
            q = json.loads(post('audio_query',text=speech))
            q.update(speedScale=1.13,intonationScale=1.06,prePhonemeLength=.06,postPhonemeLength=.1)
            print(i,q['kana'], flush=True)
            buf = post('synthesis',q)
            with wave.open(io.BytesIO(buf)) as w:
                assert w.getparams()[:3] == (1,2,24000)
                audio.append((t,buf,w.getnframes()/24000))
        total = sum(a[2] for a in audio)
        print('duration',i,round(total,2),d,flush=True)
        assert total < d-.25
        free = d-total
        pos = start+min(.5,free*.25)
        for j,(t,buf,length) in enumerate(audio):
            if i==219:
                pos=start+[.45,3.75,9.25][j]
                assert pos+length<start+d and (not lines or pos>lines[-1]['stop'])
            name = f'{i}-{j}.wav'
            (out/name).write_bytes(buf)
            lines.append(dict(scene=i,start=pos,stop=pos+length,text=t,file=name))
            pos += length+free*.65/max(1,len(audio)-1)
        start += d
    (out/'speech.json').write_text(json.dumps(lines,ensure_ascii=False,indent=2))
narrate()
lines = json.loads((out/'speech.json').read_text())
assert ''.join(x['text'] for x in lines) == ''.join(t for i,d,t in scenes)
subprocess.run(['node','tools/media/video/short-captions.mjs'], check=True)
os.chdir(out)
def ff(*args):
    subprocess.run(['ffmpeg','-nostdin','-y','-loglevel','error',*args],check=True)
shots = {}
for name in ['million','products','sales']:
    for c in json.loads((takes/(name+'.json')).read_text())['cues']:
        shots[c['id']] = (name, c['from'], c['to'] - c['from'])

# 最大倍率と注目位置。行数と集計行を見せる場面では下端も残す。
focus = {200:(1.55,0,1),207:(1.26,1,.15),212:(1.16,.72,.26),219:(2.05,1,1),
         60:(1.42,.29,.03),67:(1.46,.29,.12),77:(1.65,.29,.15),84:(1,0,0),
         100:(1.18,.19,.0),118:(1.38,.38,.13),128:(1.15,.5,.5),138:(1.46,.33,.08),
         165:(1,0,0),174:(1.15,.54,.12)}
parts=[]
cursor=0
for i,d,_ in scenes:
    parts.append((i,d,cursor))
    cursor+=d
def render(part):
    i,d,start=part
    name,at,length = shots[i]
    assert length<=d, (i,length)
    stretch = 1 if name=='million' else min(1.65,(d-.25)/length)
    scale,x,y = focus[i]
    # 画面全体から選択した列へ滑らかに寄る。手順を隠さず終端では元へ戻る。
    path = 'fps=25,format=yuv420p'
    if scale>1:
        z=f'1+{scale-1}*pow(sin(PI*on/{d*25}),2)'
        if i==219:
            # 月を選んでから右下の合計欄に寄り、金額を読み終えるまで保持する。
            z=f'1+{scale-1}*pow(sin(PI/2*clip((on/25-7)/2,0,1)),2)'
        path += f",scale=2560:1440:flags=bilinear,format=yuv444p,zoompan=z='{z}':x='(iw-iw/zoom)*{x}':y='(ih-ih/zoom)*{y}':d=1:s=1280x720:fps=25"
    inputs = ['-ss',str(max(0,at-.05)),'-t',str(length),'-i',str(takes/(name+'.webm'))]
    filt = f'[0:v]setpts=(PTS-STARTPTS)*{stretch},tpad=stop_mode=clone:stop_duration={d},{path}[v0];'
    n = 0
    if i==174:
        inputs+=['-loop','1','-i','end.png']
        filt+=f'[{n+1}:v]format=rgba,fade=in:st=3.3:d=0.55:alpha=1[logo];[v{n}][logo]overlay[v{n+1}];'
        n+=1
    for line in lines:
        if line['scene']!=i:continue
        inputs+=['-i',line['file']+'.png']
        ycap = 46 if i==219 else 524 if i==200 else 600
        begin,end = line['start']-start,line['stop']-start
        filt+=f"[v{n}][{n+1}:v]overlay=0:{ycap}:enable='between(t,{begin},{end})'[v{n+1}];"
        n+=1
    ff(*inputs,'-filter_complex',filt+f'[v{n}]format=yuv420p','-frames:v',str(d*25),'-c:v','libx264','-preset','veryfast','-threads','4','-crf','15',str(i)+'.mp4')
    print('render',i,flush=True)
with ThreadPoolExecutor(2) as pool:
    list(pool.map(render,parts))

rate=24000
duration=cursor
def stamp(s):
    ms=round(s*1000)
    return f'00:{ms//60000:02}:{ms//1000%60:02},{ms%1000:03}'
with wave.open('narration.wav','wb') as voice, open('Bluut-ja.srt','w') as srt:
    voice.setparams((1,2,rate,0,'NONE',''))
    for k,line in enumerate(lines,1):
        with wave.open(line['file']) as src:
            gap=round(line['start']*rate)-voice.tell()
            assert gap>=0
            voice.writeframesraw(bytes(2*gap)+src.readframes(src.getnframes()))
        print(k,stamp(line['start'])+' --> '+stamp(line['stop']),line['text'],'',sep='\n',file=srt)
    voice.writeframesraw(bytes(2*(duration*rate-voice.tell())))

# 柔らかい鍵盤の分散和音と低音。外部の音源や楽曲は使用しない。
music=array.array('f',[0])*(rate*duration)
def play(at,note,level,decay):
    offset=round(at*rate)
    freq=math.tau*440*2**((note-69)/12)/rate
    for k in range(min(len(music)-offset,round(rate*decay*5))):
        t=k/rate
        tone=math.sin(k*freq)+.19*math.sin(k*freq*2.004)
        music[offset+k]+=level*min(1,t/.014)*math.exp(-t/decay)*tone
for m in range((duration-3)//2):
    a,b,c,d=[(38,57,61,66),(45,59,61,64),(42,57,61,64),(40,56,59,66)][m%4]
    play(m*2,a,1050,.53)
    for pos,pitch in zip([0,.75,1,1.5],[b,d,c,d if m%2 else b]):
        play(m*2+pos,pitch,600,.26)
    if m%4 in [0,2]:
        play(m*2+.5,d+12,230,.32)
for key in [33,57,61,64,71]:play(duration-3,key,565,.64)
with wave.open('keys.wav','wb') as bg:
    bg.setparams((1,2,rate,0,'NONE',''))
    bg.writeframes(array.array('h',map(int,music)).tobytes())
Path('parts.txt').write_text(''.join(f"file {i}.mp4\n" for i,d,start in parts))
ff('-f','concat','-safe','0','-i','parts.txt','-i','narration.wav','-i','keys.wav',
   '-filter_complex',f'[1:a]loudnorm=I=-16:TP=-2:LRA=8[voice];[2:a]loudnorm=I=-34:TP=-6:LRA=7,afade=out:st={duration-2}:d=2[bg];[voice][bg]amix=inputs=2:normalize=0[a]',
   '-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','160k','-ar','48000','-movflags','+faststart',
   '-metadata','comment=VOICEVOX:春日部つむぎ','Bluut-ja.mp4')
