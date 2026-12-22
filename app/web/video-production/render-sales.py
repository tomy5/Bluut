"""Run from app/web after the five captures, narration and title cards are ready."""
import json, os, subprocess, wave, re
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
out=Path("test-results/intro-sales")
script=Path("../../docs/marketing/intro-long-ja.md").read_text()
os.chdir(out)
def read(name):return json.loads(Path(name+'.json').read_text())
def run(*args):subprocess.run(['ffmpeg','-y','-nostdin','-loglevel','error',*args],check=True)
speech=read('speech')
frames=read('frames')
assert ''.join(v['text'] for v in speech)==''.join(re.findall(r'^\| \d:\d\d \| .*? \| (.*?) \|$',script,re.M))
assert all([f for f in frames if f['time']<=v['start']+.001][-1]['line']==v['text'] for v in speech)
def timestamp(t):
 ms=round(t*1000)
 return f'00:{ms//60000:02}:{ms//1000%60:02},{ms%1000:03}'
with wave.open('voice.wav','wb') as dest,open('intro-ja.srt','w') as srt:
 for i,v in enumerate(speech):
  with wave.open(v['wav'],'rb') as wav:
   rate=wav.getframerate()
   assert wav.getnchannels()==1 and wav.getsampwidth()==2
   if i==0:dest.setparams(wav.getparams())
   pad=round(rate*v['start'])-dest.tell()
   assert pad>=-1
   dest.writeframesraw(b'\x00\x00'*max(0,pad))
   dest.writeframesraw(wav.readframes(wav.getnframes()))
  srt.write(f"{i+1}\n{timestamp(v['start'])} --> {timestamp(v['stop'])}\n{v['text']}\n\n")
 dest.writeframesraw(b'\x00\x00'*(294*rate-dest.tell()))
chapters=re.findall(r'^## (\d+)　(.+?)（(\d):(\d\d)–(\d):(\d\d)）',script,re.M)
with open('chapters.txt','w') as m:
 print(';FFMETADATA1\ntitle=Bluut ｜ 売上データで見る使い方\ncomment=VOICEVOX:春日部つむぎ',file=m)
 for num,title,a,b,c,d in chapters:
  print(f'[CHAPTER]\nTIMEBASE=1/1000\nSTART={(int(a)*60+int(b))*1000}\nEND={(int(c)*60+int(d))*1000}\ntitle={title}',file=m)
cues={}
for name in ['overview','products','million','advanced','sales']:
 data=read(name)
 for cue in data['cues']:
  # 操作の快適さを説明する14秒の挿入は、冒頭の注文一覧より後。
  start=cue['id'] if name=='overview' else cue['id']+14
  cues[start]=(name,cue['from'],cue['to'])
assert len(cues)==26,len(cues)
assert read('sales')['end']>30,'not the production take'
ids=sorted(set(f['shot'] for f in frames))
assert not set(cues).difference(ids),set(cues).difference(ids)
def render(job):
 t,end=job
 seq=[f for f in frames if f['shot']==t]
 with open(f'bg{t}.txt','w') as file:
  for i,f in enumerate(seq):
   stop=seq[i+1]['time'] if i+1<len(seq) else end
   print("file "+f['file']+"\nduration %.5f"%(stop-f['time']),file=file)
  print("file "+seq[-1]['file'],file=file)
 inputs=['-f','concat','-safe','0','-i',f'bg{t}.txt']
 duration=end-t
 filt='[0:v]fps=25,format=yuv420p[bg];'
 if t in cues:
  name,a,b=cues[t]
  length=b-a
  # 操作後の静止部分を短くして、メニュー選択と入力に時間を配る。
  # 100万行の処理は実時間で収録し、再生速度も変えない。
  if name!='million':
   length-=.42
  assert length<=duration,(name,t,length)
  delay=min(duration-length,{60:1.1,67:.75,118:.35,155:.35,190:.22,200:.65,219:.4,261:.6}.get(t-14,.32))
  stretch=1 if name=='million' else max(1,min(2.12,(duration-delay-.48)/length))
  assert delay+length*stretch<=duration+.001
  print('timing',t,round(length*stretch,2),duration,flush=True)
  inputs+=['-ss',str(max(0,a-.06)),'-t',str(length),'-i',name+'.webm']
  filt+=f'[1:v]setpts=(PTS-STARTPTS)*{stretch},fps=25,tpad=start_mode=clone:start_duration={delay}:stop_mode=clone:stop_duration={duration}[ui];[bg][ui]overlay=286:30:shortest=1'
 elif t==284:
  inputs+=['-i','174.png']
  filt+='[bg][1:v]overlay=286:30'
 else:filt+='[bg]null'
 run(*inputs,'-filter_complex',filt,'-frames:v',str(duration*25),'-an','-c:v','libx264','-threads','4','-preset','veryfast','-crf','15','-pix_fmt','yuv420p','-video_track_timescale','25000',f'part{t}.mp4')
 print('rendered',t,flush=True)
with ThreadPoolExecutor(3) as pool:list(pool.map(render,zip(ids,ids[1:]+[294])))
Path('parts.txt').write_text(''.join(f'file part{t}.mp4\n' for t in ids))
run('-f','concat','-safe','0','-i','parts.txt','-i','voice.wav','-i','chapters.txt','-map','0:v','-map','1:a','-map_metadata','2','-map_chapters','2','-c:v','copy','-af','loudnorm=I=-16:TP=-1.5:LRA=8','-ar','48000','-c:a','aac','-b:a','128k','-movflags','+faststart','intro-ja.mp4')
