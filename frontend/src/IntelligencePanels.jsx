import {apiUrl} from './connections'
import React, {useEffect, useState} from 'react'

async function request(path, body) {
  const response=await fetch(apiUrl(path), body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const result=await response.json().catch(()=>null)
  if(!response.ok) throw Error(typeof result?.detail==='string'?result.detail:'Request failed. Check the inputs and try again.')
  return result
}
function useAction(){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function run(path,body,done){
    setBusy(true);setMessage('')
    try{const result=await request(path,body);setMessage('Request completed.');done?.(result)}
    catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  return {busy,message,run}
}
const dirs=['N','S','E','W']
const names={N:'North',S:'South',E:'East',W:'West'}
function Direction({value,onChange}){
  return <select value={value} onChange={e=>onChange(e.target.value)}>{dirs.map(d=><option key={d} value={d}>{names[d]}</option>)}</select>
}
function Junction({value,onChange}){
  return <select value={value} onChange={e=>onChange(+e.target.value)}><option value={0}>Junction 01</option><option value={1}>Junction 02</option></select>
}
function Notice({message}){return message?<p className="hint" role="status">{message}</p>:null}

export function IntelligenceOverview({sim,selected,view='all'}){
  const action=useAction(), alerts=sim?.alerts||[], forecasts=sim?.forecasts?.[selected]||{}
  return <section className="intelligence-grid">
    {(view==='all'||view==='alerts')&&<div className="panel"><div className="eyebrow">NETWORK MONITOR</div><h2>Congestion alerts</h2>
      {alerts.length===0&&<p className="hint">No alerts recorded.</p>}
      <div className="intel-list">{[...alerts].reverse().slice(0,10).map(a=><article className="intel-item" key={a.id}>
        <b>{a.location} · {a.severity}</b><small>T + {a.detected}s · {a.status} · {a.queue} vehicles · {a.wait}s wait</small>
        <p>{a.reason}. {a.action}.</p><div className="intel-actions">
          {a.status==='Open'&&<button disabled={action.busy} onClick={()=>action.run('/api/alerts',{id:a.id,status:'Acknowledged'})}>Acknowledge</button>}
          {a.status!=='Resolved'&&<button disabled={action.busy} onClick={()=>action.run('/api/alerts',{id:a.id,status:'Resolved'})}>Resolve</button>}
        </div></article>)}</div><Notice message={action.message}/>
    </div>}
    {(view==='all'||view==='forecast')&&<div className="panel"><div className="eyebrow">FORECAST EVALUATION</div><h2>Junction {selected+1} demand</h2>
      <p className="hint">Rolling arrival-rate and trend baseline. Confidence reflects history coverage and variability.</p>
      <div className="intel-list">{[30,60,120].map(h=>{const f=forecasts[h];return <article className="intel-item" key={h}>
        <b>Next {h} seconds</b>{f?<><small>Current queue {f.current} · Expected arrivals {f.predicted} · Projected queue {f.predictedQueue}</small>
        <small>{f.congestion} congestion · Confidence {f.confidence}%</small>
        <small>MAE {f.mae??'Pending'} · RMSE {f.rmse??'Pending'} · {f.samples} evaluated forecasts</small></>:<small>Collecting observations</small>}
      </article>})}</div>
    </div>}
    {(view==='all'||view==='recommendations')&&<div className="panel"><div className="eyebrow">DECISION SUPPORT</div><h2>Recommendations</h2>
      {(sim?.recommendations||[]).length===0&&<p className="hint">No action currently recommended.</p>}
      <div className="intel-list">{(sim?.recommendations||[]).map((r,i)=><article className="intel-item" key={i}>
        <b>{r.location} · {r.priority}</b><p>{r.action}</p><small>{r.reason} · {r.implemented?'Compatible phase active':'Pending review'}</small>
      </article>)}</div>
    </div>}
  </section>
}

export function PriorityControls({data}){
  const action=useAction()
  const [origin,setOrigin]=useState(0),[destination,setDestination]=useState(1),[direction,setDirection]=useState('W')
  const [kind,setKind]=useState('ambulance'),[pedJ,setPedJ]=useState(0),[pedD,setPedD]=useState('N'),[count,setCount]=useState(1)
  return <section className="intelligence-grid">
    <div className="panel"><div className="eyebrow">PRIORITY RESPONSE</div><h2>Emergency dispatch</h2>
      <div className="controls intel-controls"><label>Vehicle<select value={kind} onChange={e=>setKind(e.target.value)}><option value="ambulance">Ambulance</option><option value="fire">Fire engine</option><option value="police">Police</option></select></label>
        <label>Origin<Junction value={origin} onChange={setOrigin}/></label><label>Destination<Junction value={destination} onChange={setDestination}/></label>
        <label>Approach<Direction value={direction} onChange={setDirection}/></label></div>
      <button className="primary" disabled={action.busy} onClick={()=>action.run('/api/emergencies',{origin,destination,direction,kind})}>Dispatch vehicle</button>
      <p className="hint">Priority follows normal yellow, all-red and pedestrian clearance.</p>
      <div className="intel-list">{[...(data?.emergencies||[])].reverse().slice(0,8).map(e=><article className="intel-item" key={e.id}>
        <b>{e.kind} #{e.id} · {e.status}</b><small>Route {e.route.map(i=>'J'+(i+1)).join(' → ')} · ETA {e.eta==null?'pending':e.eta+'s'}</small>
      </article>)}</div>
    </div>
    <div className="panel"><div className="eyebrow">CROSSING MANAGEMENT</div><h2>Pedestrian requests</h2>
      <div className="controls intel-controls"><label>Junction<Junction value={pedJ} onChange={setPedJ}/></label>
        <label>Crossing<Direction value={pedD} onChange={setPedD}/></label><label>People<input type="number" min="1" max="100" value={count} onChange={e=>setCount(Math.max(1,Math.min(100,Math.floor(+e.target.value||1))))}/></label></div>
      <button className="primary" disabled={action.busy} onClick={()=>action.run('/api/pedestrians',{intersection:pedJ,direction:pedD,count})}>Request crossing</button>
      <div className="intel-list">{data?.smart?.nodes?.map((n,i)=><article className="intel-item" key={i}>
        <b>Junction 0{i+1}</b><small>Waiting {Object.values(n.pedestrian?.waiting||{}).reduce((a,b)=>a+b,0)} · Oldest {n.pedestrian?.oldest||0}s</small>
        {Object.entries(n.pedestrian?.active||{}).map(([d,p])=><small key={d}>{names[d]} · Walk {p.walk}s · Clearance {p.clearance}s</small>)}
      </article>)}</div>
    </div><Notice message={action.message}/>
  </section>
}

const fields=[['duration','Duration (s)',60,86400],['max_vehicles','Network vehicle limit',100,20000],['min_green','Minimum green (s)',10,60],['max_green','Maximum green (s)',10,60],['yellow','Yellow (s)',3,10],['all_red','All-red (s)',2,10],['pedestrian','Pedestrian walk (s)',5,20],['clearance','Pedestrian clearance (s)',3,15],['max_wait','Maximum wait target (s)',30,600],['prediction_interval','Forecast interval (s)',5,60],['moderate_score','Moderate threshold',1,98],['high_score','High threshold',2,99],['severe_score','Severe threshold',3,100]]
export function SettingsPanel({settings,onApplied}){
  const [form,setForm]=useState(settings||{}), action=useAction(), serialized=JSON.stringify(settings||{})
  useEffect(()=>{setForm(JSON.parse(serialized))},[serialized])
  return <section className="panel control-panel"><div className="eyebrow">SIMULATION CONFIGURATION</div><h2>Timing and limits</h2>
    <p className="hint">Applying settings resets the paired simulation. Minimum safety intervals are enforced.</p>
    <form onSubmit={e=>{e.preventDefault();action.run('/api/settings',form,onApplied)}}>
      <div className="controls intel-controls">{fields.map(([key,label,min,max])=><label key={key}>{label}<input type="number" required min={min} max={max} value={form[key]??''} onChange={e=>setForm({...form,[key]:+e.target.value})}/></label>)}</div>
      <button className="primary" disabled={action.busy||!settings}>Apply and reset</button><Notice message={action.message}/>
    </form>
  </section>
}

export function ReplayPanel({renderMap}){
  const [sessions,setSessions]=useState([]),[recording,setRecording]=useState(null),[chosen,setChosen]=useState('')
  const [index,setIndex]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[frame,setFrame]=useState(null)
  const action=useAction(), session=sessions.find(s=>s.id===chosen)
  async function refresh(){try{const r=await request('/api/replay/sessions');setSessions(r.sessions);setRecording(r.recording)}catch{}}
  useEffect(()=>{refresh();const timer=setInterval(refresh,3000);return ()=>clearInterval(timer)},[])
  useEffect(()=>{
    if(!chosen){setFrame(null);return}
    let live=true
    request('/api/replay/'+chosen+'/'+index).then(r=>{if(live)setFrame(r)}).catch(()=>{if(live)setPlaying(false)})
    return ()=>{live=false}
  },[chosen,index])
  useEffect(()=>{
    if(!playing||!session)return
    const timer=setTimeout(()=>{if(index>=session.frames-1)setPlaying(false);else setIndex(index+1)},1000/speed)
    return ()=>clearTimeout(timer)
  },[playing,index,speed,session?.frames])
  return <section className="panel control-panel"><div className="eyebrow">RECORDED SESSIONS</div><h2>Simulation replay</h2>
    <p className="hint">Record up to 300 simulated seconds. Live simulation continues during playback.</p>
    <div className="intel-actions"><button disabled={action.busy||!!recording} onClick={()=>action.run('/api/replay/start',{},refresh)}>Start recording</button>
      <button disabled={action.busy||!recording} onClick={()=>action.run('/api/replay/stop',{},refresh)}>Save recording</button>
      <span>{recording?'Recording · '+recording.frames+' frames':'Not recording'}</span></div>
    <div className="controls intel-controls"><label>Session<select value={chosen} onChange={e=>{setChosen(e.target.value);setIndex(0);setPlaying(false)}}>
      <option value="">Choose a recording</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.scenario} · {s.created.slice(0,19)} · {s.frames}s</option>)}</select></label>
      <label>Playback speed<select value={speed} onChange={e=>setSpeed(+e.target.value)}>{[.5,1,2,4].map(s=><option key={s} value={s}>{s}×</option>)}</select></label></div>
    {session&&<><div className="intel-actions"><button onClick={()=>setPlaying(!playing)}>{playing?'Pause':'Play'}</button><span>Frame {index+1} / {session.frames}</span></div>
      <input aria-label="Replay position" type="range" min="0" max={Math.max(0,session.frames-1)} value={index} onChange={e=>{setPlaying(false);setIndex(+e.target.value)}}/>
      {frame&&<><p className="hint">T + {frame.time}s · Queue {frame.smart.metrics.queue??0} · Wait {frame.smart.metrics.waiting??0}s</p>
        {renderMap(frame,playing,speed)}<p className="hint">Incidents: {(frame.smart.alerts||[]).filter(a=>a.status!=='Resolved').map(a=>a.location+' '+a.reason).join(' · ')||'None'}</p></>}
    </>}<Notice message={action.message}/>
  </section>
}
