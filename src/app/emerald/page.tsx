'use client';

import { useEffect, useRef, useState } from 'react';
import { Aperture, ArrowUp, Check, Download, History, LoaderCircle, Pause, Play, X } from 'lucide-react';
import '../focus.css';

type Take = { url:string; title:string; materials:Record<string,unknown> };
const original: Take = {url:'/Orson.mp4',title:'Original',materials:{}};
const parts = ['','dial','hands','indices','case','strap','print'];
const labels = ['','Dial','Hands','Markers','Case','Bracelet','Lettering'];
const storage = 'orson.watch.v1';

export default function HomePage() {
  const video = useRef<HTMLVideoElement>(null);
  const after = useRef<HTMLVideoElement>(null);
  const [takes,setTakes]=useState([original]);
  const [index,setIndex]=useState(0);
  const [draft,setDraft]=useState<Take>();
  const [history,setHistory]=useState(false);
  const [part,setPart]=useState(0);
  const [prompt,setPrompt]=useState('');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [playing,setPlaying]=useState(false);
  const [split,setSplit]=useState(50);
  const [time,setTime]=useState(0);
  const active=takes[index];
  useEffect(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem(storage)||'null');
      if(saved?.takes?.[saved.index] && saved.takes.every((t:Take)=>t.url===original.url || /^\/api\/watch\?id=[a-f0-9]{64}$/.test(t.url))){
        setTakes(saved.takes);setIndex(saved.index);
      }
    } catch {setError('Could not load history.');}
  },[]);
  function choose(list:Take[],i:number){
    video.current?.pause();setTakes(list);setIndex(i);setHistory(false);setDraft(undefined);
    setPart(0);setPrompt('');setError('');
    try{localStorage.setItem(storage,JSON.stringify({takes:list,index:i}));}
    catch{setError('History is only available until you reload.');}
  }
  function sync(){
    const a=video.current!,b=after.current;
    setTime(a.currentTime);
    if(b && b.readyState && (a.paused || Math.abs(b.currentTime-a.currentTime)>.045)) b.currentTime=a.currentTime;
  }
  async function pick(e:React.MouseEvent<HTMLVideoElement>){
    if(busy||draft)return;
    const v=e.currentTarget;
    v.pause();setHistory(false);setError('');
    const rect=v.getBoundingClientRect(),t=v.currentTime;
    const mask=new Image();
    mask.src='/masks/'+String(Math.min(120,1+Math.floor(t*24))).padStart(2,'0')+'.png';
    try{
      await mask.decode();
      if(v.currentTime!==t || !v.paused)return;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=1;
      const ctx=canvas.getContext('2d')!;
      ctx.drawImage(mask,Math.floor((e.clientX-rect.left)*mask.width/rect.width),Math.floor((e.clientY-rect.top)*mask.height/rect.height),1,1,0,0,1,1);
      const [r,g,b]=ctx.getImageData(0,0,1,1).data;
      const id=Number(r>127)+2*Number(g>127)+4*Number(b>127);
      setPart(parts[id]?id:0);setPrompt('');
    } catch {setError('Frame unavailable. Try another frame.');}
  }
  async function revise(){
    video.current?.pause();setError('');setBusy('Preparing material');
    try {
      const post=(url:string,body:unknown)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const res=await post('/api/revise',{part:parts[part],prompt,base:active.materials});
      const data=await res.json();
      if(!res.ok)throw Error(data.error);
      setBusy('Rendering');
      const film=await post('/api/watch',data.materials);
      if(!film.ok)throw Error(film.status===409?'Renderer busy. Try again shortly.':'Local render failed. Try again.');
      const {url}=await film.json();
      video.current?.pause();setSplit(50);
      setDraft({url,title:labels[part]+' · '+prompt,materials:data.materials});
    } catch(e){setError(e instanceof Error?e.message:'Revision failed.');}
    finally{setBusy('');}
  }
  return <main className="watch">
    <header><Aperture size={21}/><strong>Orson</strong><span className="title">Emerald</span>
      <button title="Version history" disabled={!!busy||!!draft} onClick={()=>setHistory(!history)}><History size={17}/> V{index+1}</button>
      <a href={active.url} download="Emerald.mp4" aria-label="Download approved video"><Download size={17}/></a>
      {history && <section className="versions">{takes.map((take,i)=><button key={i} onClick={()=>choose(takes,i)}>
        V{i+1}<span>{take.title}</span>{index===i&&<Check size={15}/>}</button>)}</section>}
    </header>
    <div className="screen"><div className="frame">
      <video ref={video} src={active.url} playsInline muted preload="auto" onClick={pick}
        onLoadedMetadata={e=>{e.currentTarget.currentTime=time;}}
        onError={()=>setError('Video unavailable. Choose another version.')}
        onTimeUpdate={sync} onSeeked={sync}
        onPlay={()=>{setPlaying(true);void after.current?.play();}}
        onPause={()=>{setPlaying(false);after.current?.pause();sync();}}/>
      {draft && <>
        <video ref={after} src={draft.url} muted playsInline onLoadedMetadata={sync}
          onError={()=>setError('Preview unavailable. Discard and retry.')}
          style={{clipPath:'inset(0 0 0 '+split+'%)'}}/>
        <span className="before">Before</span><span className="after">After</span>
        <div className="divider" style={{left:split+'%'}}/>
        <input className="wipe" aria-label="Compare" type="range" value={split} onChange={e=>setSplit(+e.target.value)}/>
      </>}
    </div></div>
    <div className="transport">
      <button aria-label={playing?'Pause':'Play'} onClick={()=>playing?video.current?.pause():void video.current?.play()}>{playing?<Pause size={16}/>:<Play size={16}/>}</button>
      <output>{time.toFixed(2)}</output>
      <input aria-label="Seek" type="range" min={0} max={5} step={1/24} value={time} onChange={e=>{video.current!.currentTime=+e.target.value;sync();}}/>
      <output>5.00</output>
    </div>
    <footer>
      {draft ? <><button onClick={()=>{after.current?.pause();setDraft(undefined);setError('');}}>Discard</button>
        <button className="accent" disabled={!!error} onClick={()=>choose([...takes,draft],takes.length)}>Keep</button></> :
      busy ? <span role="status"><LoaderCircle size={16} className="animate-spin"/>{busy}</span> :
      <form onSubmit={e=>{e.preventDefault();void revise();}}>
        <select aria-label="Watch part" value={part} onChange={e=>{setPart(+e.target.value);setError('');}}>
          {labels.map((label,i)=><option key={i} value={i}>{label||'Select part'}</option>)}
        </select>
        {part ? <><input autoFocus placeholder="Midnight blue, brushed metal" aria-label="Material change" maxLength={500} value={prompt} onChange={e=>setPrompt(e.target.value)}/>
          <button type="button" aria-label="Clear selection" onClick={()=>{setPart(0);setPrompt('');setError('');}}><X size={15}/></button>
          <button className="accent" aria-label="Render revision" disabled={!prompt.trim()}><ArrowUp size={17}/></button></> : <span>Click a watch part</span>}
      </form>}
    </footer>
    {error&&<div role="alert">{error}</div>}
  </main>;
}
