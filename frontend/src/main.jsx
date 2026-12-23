import {apiFetch, apiUrl, socketUrl} from './connections'
import React, {useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Activity, ArrowDownToLine, ArrowRight, BarChart3, CarFront, CircleGauge, GitBranch, Layers, Pause, Play, RotateCcw, Settings2, Timer, Zap, FlaskConical, Siren, Map, Sparkles, Radio, TriangleAlert, MapPin, Palette, Menu, X, CalendarClock} from 'lucide-react'
import {ResponsiveContainer, AreaChart, Area, CartesianGrid, XAxis, YAxis, Tooltip, BarChart, Bar, Legend} from 'recharts'
import './style.css'
import GeographicMap from './GeographicMap'
import CityMapLeaflet from './CityMapLeaflet'
import CityScene from './CityScene'
import {IntelligenceOverview, PriorityControls, SettingsPanel, ReplayPanel} from './IntelligencePanels'
import TrafficHistory from './TrafficHistory'

const directions = ['N','S','E','W']
const palettes = {navy:'Navy & teal', sage:'Beige & sage', ocean:'Ocean & slate', lavender:'Lavender & plum', teal:'Teal & ice'}
function getSavedPalette(){
  try { const saved=localStorage.getItem('smartflow-palette'); return Object.hasOwn(palettes,saved)?saved:'navy' } catch { return 'navy' }
}
const names = {N:'North',S:'South',E:'East',W:'West'}
const format = n => Number(n || 0).toLocaleString()
const scenarios = {normal:'Normal traffic', heavy:'Heavy traffic', unequal:'Unequal distribution', morning:'Morning rush hour', evening:'Evening rush hour', surge:'Sudden traffic surge', blockage:'Lane blockage', accident:'Road accident', pedestrian:'Heavy pedestrian traffic', emergency:'Emergency vehicle', multiple:'Multiple incidents', random:'Random traffic'}
const pageInfo = {
  Overview:['Traffic command center','TRAFFIC OPERATIONS','Monitor and optimize connected intersections in real time.'],
  Comparison:['Performance comparison','PERFORMANCE ANALYTICS','Compare adaptive and fixed-time traffic performance.'],
  Controls:['Simulation controls','SYSTEM CONTROLS','Adjust traffic conditions and introduce emergency vehicles.'],
  Experiments:['Experiment lab','SCENARIO WORKSPACE','Run reproducible traffic scenarios across both strategies.']
  ,Live:['Live traffic digital twin','LIVE NETWORK','Watch vehicles, queues and signal phases across connected junctions.']
  ,Forecast:['AI traffic prediction','FORECASTING','Inspect demand forecasts and their measured errors.']
  ,Signals:['Intelligent signal control','CONTROL INTELLIGENCE','Inspect active phases and network decisions.']
  ,Incidents:['Incident management','NETWORK MONITOR','Review and acknowledge simulation alerts.']
  ,Emergency:['Emergency vehicles','PRIORITY RESPONSE','Dispatch emergency vehicles and manage pedestrian requests.']
  ,History:['Traffic history & trends','SIMULATED TRAFFIC HISTORY','Review stored traffic observations from SignalX simulation runs.']
}
const navigation=[['COMMAND CENTER', [['Overview','Overview',Layers],['Live','Live Traffic Digital Twin',Map],['Forecast','AI Traffic Prediction',Sparkles],['Signals','Intelligent Signal Control',Radio],['Incidents','Incident Management',TriangleAlert],['Emergency','Emergency Vehicles',Siren],['Experiments','What-If Simulation Lab',FlaskConical]]],['INSIGHTS',[['Comparison','Traffic Analytics & Reports',BarChart3],['History','Traffic History',CalendarClock]]],['SYSTEM',[['Controls','Settings',Settings2]]]]
function OverviewInsights({sim,selected,onSelect,direction,onDirection,onNavigate}){
  const node=sim?.nodes?.[selected], decision=node?.decision
  const prediction=node?.prediction?.[direction], evaluation=sim?.forecasts?.[selected]?.[30]
  const alerts=sim?.alerts||[], open=alerts.filter(a=>a.status==='Open')
  const latest=[...open].at(-1)
  const panels=[
    {title:'Control intelligence',icon:Radio,page:'Signals',button:'View signal control',
      content:<><small>Latest signal allocation</small><strong>{decision?.direction||'Awaiting data'}</strong>
        <p>{decision?.reason||'Signal decisions will appear when the simulation starts.'}</p>
        <div className="overview-detail">Green duration <b>{decision?.duration!=null?decision.duration+' s':'—'}</b></div></>},
    {title:'Predictive intelligence',icon:Sparkles,page:'Forecast',button:'View predictions',
      content:<><div className="overview-inline"><small>30 second queue forecast</small>
        <select aria-label="Forecast approach" value={direction} onChange={e=>onDirection(e.target.value)}>{directions.map(d=><option key={d} value={d}>{names[d]}</option>)}</select></div>
        <strong>{prediction?.predicted??'—'} <span>vehicles</span></strong>
        <p>{prediction?.adjustment||'Waiting for forecast data'}</p></>},
    {title:'Network monitor',icon:Activity,page:'Incidents',button:'View incidents',
      content:<><small>Open congestion alerts</small><strong>{sim?open.length:'—'}</strong>
        <p>{latest?`${latest.location} · ${latest.severity}`:sim?'No open alerts recorded.':'Waiting for network data'}</p></>},
    {title:'Forecast evaluation',icon:BarChart3,page:'Forecast',button:'View forecast accuracy',
      content:<><small>30 second forecast accuracy</small><strong>{evaluation?.samples??'—'} <span>evaluated forecasts</span></strong>
        <p>Mean absolute error <b>{evaluation?.mae??'Pending'}</b> · RMSE <b>{evaluation?.rmse??'Pending'}</b></p></>}
  ]
  return <section className="overview-insights" aria-label="Traffic intelligence">
    <div className="overview-insights-head"><h2>Traffic intelligence</h2>
      <label>Intersection <select value={selected} onChange={e=>onSelect(+e.target.value)}><option value={0}>Junction 01</option><option value={1}>Junction 02</option></select></label>
    </div>
    <div className="overview-insights-grid">{panels.map(({title,icon:Icon,page,button,content})=>
      <article className="overview-insight panel" key={title}>
        <div className="overview-insight-title"><div className="kicon"><Icon size={19}/></div><h3>{title}</h3></div>
        <div className="overview-insight-body">{content}</div>
        <button className="overview-link" onClick={()=>onNavigate(page)}>{button}<ArrowRight size={16}/></button>
      </article>)}</div>
  </section>
}
function App(){
  const [palette,setPalette] = useState(getSavedPalette)
  const [menuOpen,setMenuOpen] = useState(false)
  useEffect(()=>{ try { localStorage.setItem('smartflow-palette',palette) } catch {} },[palette])
  const [data,setData] = useState(null), [connected,setConnected] = useState(false)
  const [connectionStatus,setConnectionStatus] = useState('connecting')
  const [controlPending,setControlPending] = useState(false)
  const controlLock=useRef(false)
  const [mode,setMode] = useState('smart'), [selected,setSelected] = useState(0)
  const [error,setError] = useState(''), [tab,setTab] = useState('Overview')
  const [laneDirection,setLaneDirection] = useState('N')
  const [scenario,setScenario] = useState('morning'), [seed,setSeed] = useState(42)
  const [heat,setHeat] = useState(true), [forecastDirection,setForecastDirection] = useState('W')
  function navigate(page){
    setTab(page)
    setMenuOpen(false)
    window.scrollTo({top:0,behavior:'instant'})
  }
  useEffect(()=>{
    let socket, timer, live=true, delay=1000, connectedOnce=false
    function disconnected(){
      if(!live)return
      setConnected(false)
      setData(null)
      setConnectionStatus(connectedOnce?'reconnecting':'disconnected')
      clearTimeout(timer)
      timer=setTimeout(connect,delay)
      delay=Math.min(delay*2,15000)
    }
    function connect(){
      if(!live||socket?.readyState===WebSocket.OPEN||socket?.readyState===WebSocket.CONNECTING)return
      setConnectionStatus(connectedOnce?'reconnecting':'connecting')
      try{
        socket=new WebSocket(socketUrl())
        socket.onmessage=e=>{try {setData(JSON.parse(e.data));setConnected(true);setConnectionStatus('connected');connectedOnce=true;delay=1000} catch {setError('Invalid simulation update received.')}}
        socket.onclose=disconnected
        socket.onerror=()=>socket.close()
      }catch{disconnected()}
    }
    connect()
    return ()=>{live=false;clearTimeout(timer);if(socket){socket.onclose=null;socket.onerror=null;socket.close()}}
  },[])
  async function control(action,value=1,extra={}){
    if(controlLock.current)return
    controlLock.current=true
    setControlPending(true)
    try{
      const r=await apiFetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,value,...extra})})
      if(!r.ok) {const body=await r.json().catch(()=>({}));throw Error(typeof body.detail==='string'?body.detail:'Control request failed')}
      setData(await r.json());setError('')
    }catch(e){setError(e.message)}finally{controlLock.current=false;setControlPending(false)}
  }
  const sim=data?.[mode], node=sim?.nodes[selected], smart=data?.smart?.metrics || {}, fixed=data?.fixed?.metrics || {}
  const queueChange=Number(data?.reduction)||0
  const chart=(data?.smart?.history||[]).map((r,i)=>({time:r.time,Adaptive:r.avgQueue,Fixed:data.fixed.history[i]?.avgQueue||0}))
  const bars=[{name:'Wait (s)',Adaptive:smart.waiting||0,Fixed:fixed.waiting||0},{name:'Avg queue',Adaptive:smart.avgQueue||0,Fixed:fixed.avgQueue||0},{name:'Max queue',Adaptive:smart.maxQueue||0,Fixed:fixed.maxQueue||0}]
  const decision=node?.decision, prediction=node?.prediction?.[forecastDirection]
  return <div className="shell" data-palette={palette}>
    <div className="mobile-bar"><span><Activity size={20}/> SignalX</span><button aria-label={menuOpen?'Close navigation':'Open navigation'} aria-expanded={menuOpen} aria-controls="command-sidebar" onClick={()=>setMenuOpen(!menuOpen)}>{menuOpen?<X size={22}/>:<Menu size={22}/>}</button></div>
    <aside id="command-sidebar" className={'sidebar'+(menuOpen?' menu-open':'')}>
      <div className="brand"><div className="brandmark"><Activity size={25}/></div><div>SMARTFLOW <b>AI</b><small>AI TRAFFIC INTELLIGENCE</small></div></div>
      <div className="city-context"><MapPin size={17}/><div>Visakhapatnam<small>City command</small></div></div>
      <nav className="side-nav" aria-label="Command center">{navigation.map(([group,items])=><React.Fragment key={group}>
        <div className="side-label">{group}</div>{items.map(([key,label,Icon])=><button key={key} aria-current={tab===key?'page':undefined} aria-label={label} title={label} className={'nav '+(tab===key?'active':'')} onClick={()=>navigate(key)}><Icon size={17}/><span>{label}</span></button>)}
      </React.Fragment>)}</nav>
      <div className="side-bottom"><div className="side-label">SYSTEM STATUS</div><div className="status"><i className={connected?'dot':'dot off'}/>{connectionStatus==='connected'?'Engine online':connectionStatus==='connecting'?'Connecting':connectionStatus==='reconnecting'?'Reconnecting':'Disconnected'}</div><small>Simulation environment</small></div>
    </aside>
    <main className={tab==='Overview'?'overview-page':undefined}>
      <header><div><div className="eyebrow"><span className="blue-line"/> {pageInfo[tab][1]}</div><h1>{pageInfo[tab][0]}</h1><p>{pageInfo[tab][2]}</p></div>
        <div className="header-actions"><label className="palette-select"><Palette size={16}/><span>Palette</span><select aria-label="Color palette" value={palette} onChange={e=>setPalette(e.target.value)}>{Object.entries(palettes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><span className="live"><i className={connected?'dot':'dot off'}/>{connected?(data?.paused?'SIMULATION PAUSED':'LIVE SIMULATION'):connectionStatus.toUpperCase()}</span><button className="iconbtn" disabled={!connected||controlPending} aria-label="Reset simulation" title="Reset simulation" onClick={()=>control('reset',data?.seed??42)}><RotateCcw size={18}/></button><button className="primary" disabled={!connected||controlPending} onClick={()=>control(data?.paused?'resume':'pause')}>{data?.paused?<Play size={17}/>:<Pause size={17}/>} {data?.paused?'Resume':'Pause'}</button></div>
      </header>
      {(error||data?.runtimeError)&&<p role="alert">{error||data.runtimeError}</p>}
      {!connected&&<p className="connection-notice" role="status">{connectionStatus==='connecting'?'Connecting to the traffic server…':connectionStatus==='reconnecting'?'Connection lost. Reconnecting to the traffic server…':'Traffic server is disconnected. Check the Render service and its CORS setting; SignalX will retry automatically.'} Traffic data appears when the connection is restored.</p>}
      {connected&&<>
      {(tab==='Overview'||tab==='Live'||tab==='Signals')&&<>
      {tab==='Overview'&&<section className="overview-summary" aria-label="Traffic summary">
        <div className="overview-heading"><h2>Traffic at a glance</h2><p>Adaptive simulation results</p></div>
        {!data&&<p className="hint" role="status">Waiting for simulation data…</p>}
        <div className="kpis">
        {[[Timer,'Average waiting time',data?`${smart.waiting||0} s`:'—','Mean wait at intersections'],[CarFront,'Vehicles processed',data?format(smart.processed):'—','Intersection passages'],[CircleGauge,'Average queue',data?format(smart.avgQueue):'—','Queued vehicles across the network'],[Zap,queueChange<0?'Queue increase':'Queue reduction',data?`${Math.abs(queueChange)}%`:'—','Compared with fixed timing']].map(([Icon,label,value,sub])=><div className="kpi" key={label}><div className="kpi-top"><span>{label}</span><div className="kicon"><Icon size={20}/></div></div><strong>{value}</strong><small>{sub}</small></div>)}
        </div>
        <OverviewInsights sim={data?.smart} selected={selected} onSelect={setSelected} direction={forecastDirection}
          onDirection={setForecastDirection} onNavigate={page=>{setMode('smart');navigate(page)}}/>
      </section>}
      {tab!=='Overview'&&<section className="workspace workspace-single">
        {tab!=='Signals'&&<div className="panel map-panel"><div className="panel-head"><div><div className="eyebrow">NETWORK VIEW</div><h2>Connected intersections</h2></div><div className="seg">{['smart','fixed'].map(m=><button key={m} className={mode===m?'chosen':''} onClick={()=>setMode(m)}>{m==='smart'?'Adaptive':'Fixed time'}</button>)}</div></div>
          <TrafficMap nodes={sim?.nodes} transit={sim?.transit} cityTraffic={sim?.cityTraffic} time={data?.time} speed={data?.speed} paused={data?.paused} heat={heat} selected={selected} onSelect={setSelected} mode={mode}/>
          <div className="map-legend"><span><i className="legend-dot green"/> Green</span><span><i className="legend-dot amber"/> Yellow</span><span><i className="legend-dot red"/> Red</span><span><i className="legend-dot car"/> Vehicles</span><span className="clock">T + {data?.time||0}s</span></div>
          <div className="heat-legend"><label><input type="checkbox" checked={heat} onChange={e=>setHeat(e.target.checked)}/> Congestion heatmap</label>{[['Low','low'],['Moderate','moderate'],['High','high'],['Severe','severe']].map(([label,c])=><span key={c}><i className={'heat-dot '+c}/>{label}</span>)}</div>
        </div>}
        {tab!=='Live'&&<div className="panel decision"><div className="eyebrow">CONTROL INTELLIGENCE</div><h2>Signal decisions</h2>
          <div className="select-row"><span>Intersection</span><select value={selected} onChange={e=>setSelected(+e.target.value)}><option value={0}>Junction 01</option><option value={1}>Junction 02</option></select></div>
          <div className="decision-box"><div className="decision-icon"><GitBranch size={18}/></div><div><small>LAST ALLOCATION · {mode==='smart'?'ADAPTIVE':'FIXED'}</small><b>{decision?.direction||'Awaiting simulation'}</b><p>{decision?.reason}</p></div></div>
          <div className="decision-stats">{[['Priority',Math.round((decision?.score||0)*100)+'%'],['Queue',node?.queues?.[decision?.approach]??0],['Density',(node?.density?.[decision?.approach]||0)+'%'],['Wait',(node?.wait?.[decision?.approach]||0)+'s'],['Green', (decision?.duration||0)+'s']].map(([label,value])=><div key={label}><small>{label}</small><b>{value}</b></div>)}</div>
          <p className="hint">{decision?.phaseName||'North / South through'} · {node?.stage||'green'} phase</p>
          <div className="subheading">Movement priority</div>
          {['N / S through','E / W through','N / S left','E / W left'].map((label,g)=><div className="priority" key={g}><div><span>{label}</span><b>{Math.round((node?.priority[g]||0)*100)}%</b></div><div className="track"><i style={{width:(node?.priority[g]||0)*100+'%'}}/></div></div>)}
          <div className="subheading">Approach queues</div><div className="queue-grid">{directions.map(d=><div key={d}><small>{names[d]}</small><b>{node?.queues[d]||0}</b></div>)}</div>
          <div className="subheading">Approach conditions</div>
          <div className="conditions"><div><span>Direction</span><span>Density</span><span>Wait</span><span>Arr/min</span></div>{directions.map(d=><div key={d}><span>{names[d]}</span><span>{node?.density[d]||0}%</span><span>{node?.wait[d]||0}s</span><span>{node?.arrivalRates[d]||0}</span></div>)}</div>
          <div className="safety"><span className="dot"/>{node?.walk?'Pedestrian walk active':'Pedestrian clearance protected'}</div>
        </div>}
      </section>}
      </>}
      {tab==='Forecast'&&<><div className="select-row"><span>Intersection</span><select value={selected} onChange={e=>setSelected(+e.target.value)}><option value={0}>Junction 01</option><option value={1}>Junction 02</option></select></div>
        <section className="panel">
          <div className="eyebrow">PREDICTIVE INTELLIGENCE</div><h2>30-second queue forecast</h2>
          <div className="select-row"><span>Approach</span><select value={forecastDirection} onChange={e=>setForecastDirection(e.target.value)}>{directions.map(d=><option key={d} value={d}>{names[d]}</option>)}</select></div>
          <div className="forecast"><div><small>Current queue</small><b>{prediction?.current??'—'}</b></div><div><small>Predicted queue</small><b>{prediction?.predicted??'—'}</b></div><div><small>Risk</small><b className={'risk '+(prediction?.risk||'low').toLowerCase()}>{prediction?.risk||'—'}</b></div></div>
          <p className="hint">{prediction?.adjustment||'Waiting for traffic data'} · Trend and arrival-rate estimate</p>
        </section>
        <IntelligenceOverview sim={sim} selected={selected} view="forecast"/>
        <IntelligenceOverview sim={sim} selected={selected} view="recommendations"/>
      </>}
      {tab==='Incidents'&&<IntelligenceOverview sim={sim} selected={selected} view="alerts"/>}
      {tab==='Emergency'&&<PriorityControls data={data}/>}
      {tab==='Controls'&&<>
      <SettingsPanel settings={data?.settings} onApplied={setData}/>
      </>}
      {tab==='Experiments'&&<>
      <section className="panel control-panel" id="experiments"><div className="panel-head"><div><div className="eyebrow">EXPERIMENT LAB</div><h2>Scenario experiments</h2></div><FlaskConical size={21}/></div>
        <div className="experiment-controls"><label>Scenario<select value={scenario} onChange={e=>setScenario(e.target.value)}>{Object.entries(scenarios).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>Random seed<input type="number" min="0" max="1000000" value={seed} onChange={e=>setSeed(Math.max(0,Math.min(1000000,Math.floor(+e.target.value||0))))}/></label>
        <button className="primary" disabled={!connected} onClick={()=>control('scenario',seed,{scenario})}><Play size={16}/> Run paired experiment</button></div>
        <button className="outline" disabled={!connected} onClick={()=>control('apply_scenario',1,{scenario})}>Apply to running simulation</button>
        <p className="hint">Running now · {scenarios[data?.scenario]||'Random traffic'} · {data?.time||0}s. Starting a scenario resets both strategies together.</p>
        {data?.intervention&&<div className="intel-item"><b>{data.intervention.label}</b>
          <small>Queue {data.intervention.before.queue} → {data.intervention.after.queue} · Peak {data.intervention.peak}</small>
          <small>Density {data.intervention.before.density}% → {data.intervention.after.density}% · Wait {data.intervention.before.wait}s → {data.intervention.after.wait}s</small>
          <small>Recovery {data.intervention.recovery==null?'Not yet observed':data.intervention.recovery+'s'} · {data.intervention.response}</small></div>}
      </section>
      <ReplayPanel renderMap={(frame,playing,speed)=><TrafficMap nodes={frame.smart.nodes} transit={frame.smart.transit} cityTraffic={frame.smart.cityTraffic} time={frame.time} speed={speed} paused={!playing} heat={heat} selected={selected} onSelect={setSelected} replay/>}/>
      </>}
      {tab==='Controls'&&
      <section className="panel control-panel" id="controls"><div className="panel-head"><div><div className="eyebrow">SIMULATION SETTINGS</div><h2>Control panel</h2></div><Settings2 size={20}/></div>
        <div className="controls"><label>Traffic volume <b>{(data?.volume||1).toFixed(1)}×</b><input type="range" min=".1" max="3" step=".1" value={data?.volume||1} onChange={e=>control('volume',+e.target.value)}/></label>
        <label>Simulation speed<select value={data?.speed||1} onChange={e=>control('speed',+e.target.value)}>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}× real time</option>)}</select></label>
        <label>Target junction<select value={selected} onChange={e=>setSelected(+e.target.value)}><option value={0}>Junction 01</option><option value={1}>Junction 02</option></select></label>
        <label>Open lanes · junction {selected+1}<select value={data?.lanes[selected]?.[laneDirection]??2} onChange={e=>control('lanes',+e.target.value,{intersection:selected,direction:laneDirection})}>{[0,1,2,3].map(n=><option key={n} value={n}>{n} lanes</option>)}</select></label>
        <label>Lane direction<select onChange={e=>setLaneDirection(e.target.value)} value={laneDirection}><option value="N">North</option><option value="S">South</option><option value="E">East</option><option value="W">West</option></select></label>
        <label>Pedestrian walk · junction {selected+1}<select value={node?.walkSeconds||7} onChange={e=>control('pedestrian',+e.target.value,{intersection:selected})}>{[5,6,7,8,9,10].map(n=><option key={n} value={n}>{n} seconds</option>)}</select></label></div>
      </section>}
      {tab==='Comparison'&&
      <section className="panel comparison" id="comparison"><div className="panel-head"><div><div className="eyebrow">PERFORMANCE ANALYTICS</div><h2>Adaptive vs. fixed time</h2></div><div className="intel-actions"><a className="outline" href={apiUrl("/api/export")}><ArrowDownToLine size={16}/> CSV</a><a className="outline" href={apiUrl("/api/report.pdf")}><ArrowDownToLine size={16}/> PDF</a></div></div>
        <div className="charts"><div><h3>Average queue over time</h3><ResponsiveContainer width="100%" height={220}><AreaChart data={chart}><CartesianGrid strokeDasharray="3 3" stroke="#e3e9f0"/><XAxis dataKey="time" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip/><Area dataKey="Fixed" stroke="#e9a23b" fill="#fef0d6"/><Area dataKey="Adaptive" stroke="#2563eb" fill="#dbeafe"/></AreaChart></ResponsiveContainer></div>
        <div><h3>Congestion metrics</h3><ResponsiveContainer width="100%" height={220}><BarChart data={bars}><CartesianGrid strokeDasharray="3 3" stroke="#e3e9f0"/><XAxis dataKey="name" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip/><Legend/><Bar dataKey="Adaptive" fill="#2563eb" radius={[4,4,0,0]}/><Bar dataKey="Fixed" fill="#e9a23b" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div></div>
        <div className="charts"><div><h3>Average wait over time</h3><ResponsiveContainer width="100%" height={200}><AreaChart data={(data?.smart?.history||[]).map((r,i)=>({time:r.time,Adaptive:r.waiting,Fixed:data.fixed.history[i]?.waiting||0}))}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="time"/><YAxis/><Tooltip/><Area dataKey="Fixed" stroke="#e9a23b" fill="#fef0d6"/><Area dataKey="Adaptive" stroke="#2563eb" fill="#dbeafe"/></AreaChart></ResponsiveContainer></div>
        <div><h3>Network exits</h3><ResponsiveContainer width="100%" height={200}><BarChart data={[{name:'Exits',Fixed:fixed.throughput||0,Adaptive:smart.throughput||0}]}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="name"/><YAxis/><Tooltip/><Legend/><Bar dataKey="Adaptive" fill="#2563eb"/><Bar dataKey="Fixed" fill="#e9a23b"/></BarChart></ResponsiveContainer></div></div>
        <table><thead><tr><th>Metric</th><th>Fixed time</th><th>Adaptive</th></tr></thead><tbody>{[['Generated vehicles','generated'],['Average wait (s)','waiting'],['Maximum wait (s)','maxWait'],['Intersection passages','processed'],['Total network exits','throughput'],['Maximum queue','maxQueue'],['Average queue','avgQueue'],['Congestion duration (s)','congestionSeconds'],['Pedestrians served','pedestrians'],['Pedestrian wait (s)','pedestrianWait'],['Simulation duration (s)','duration']].map(([label,key])=><tr key={key}><td>{label}</td><td>{format(fixed[key])}</td><td>{format(smart[key])}</td></tr>)}</tbody></table>
        <p className="hint">Queue reduction vs. fixed time · {data?.reduction||0}% · Negative values indicate a larger adaptive queue.</p>
      </section>}
      {tab==='History'&&<TrafficHistory/>}
      </>}
      <footer>SmartFlow AI {connected&&`· Seed ${data?.seed??42} · Shared simulated arrivals`}</footer>
    </main>
  </div>
}

function TrafficMap({nodes,transit=[],cityTraffic,time=0,speed=1,paused,heat,selected,onSelect,mode='smart',replay=false}){
  const [fraction,setFraction]=useState(0)
  const [view,setView]=useState('map')
  const clock=useRef({time,fraction:0})
  useEffect(()=>{
    if(clock.current.time!==time){clock.current={time,fraction:0};setFraction(0)}
    if(paused)return
    const base=clock.current.fraction
    const start=performance.now()
    let frame, last=0
    function animate(now){
      if(now-last>32){
        clock.current.fraction=Math.min(.999,base+(now-start)*speed/1000)
        setFraction(clock.current.fraction);last=now
      }
      frame=requestAnimationFrame(animate)
    }
    frame=requestAnimationFrame(animate)
    return ()=>cancelAnimationFrame(frame)
  },[time,speed,paused])
  return <div className="traffic-view">
    <div className="traffic-view-bar"><div className="seg" aria-label="Traffic visualization">
      <button className={view==='map'?'chosen':''} onClick={()=>setView('map')}>City map</button>
      <button className={view==='3d'?'chosen':''} onClick={()=>setView('3d')}>3D map</button>
      <button className={view==='junction'?'chosen':''} onClick={()=>setView('junction')}>Junction simulation</button>
    </div><span><i className={paused?'dot off':'dot'}/> {paused?'Paused':'Live simulation'}</span></div>
    {view==='junction'?(nodes?<CityScene nodes={nodes} transit={transit} time={time} fraction={fraction} heat={heat} selected={selected} onSelect={onSelect}/>:<div className="map-loading">Connecting to traffic simulation…</div>):
      view==='3d'?<GeographicMap nodes={nodes} transit={transit} cityTraffic={cityTraffic} time={time} fraction={fraction} heat={heat} selected={selected} onSelect={onSelect}/>:
      <CityMapLeaflet cityTraffic={cityTraffic} time={time} fraction={fraction} heat={heat} mode={mode} replay={replay}/>}
    {view==='junction'&&<p className="hint">Live junction schematic · Select Geographic map for Visakhapatnam roads and city heatmap.</p>}
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)

if(import.meta.env.PROD && 'serviceWorker' in navigator){
  const register=()=>{
    navigator.serviceWorker.register('/sw.js').then(registration=>{
      let lastCheck=Date.now()
      const check=()=>{
        if(document.visibilityState!=='visible'||!navigator.onLine||Date.now()-lastCheck<60000)return
        lastCheck=Date.now()
        registration.update().catch(()=>{})
      }
      document.addEventListener('visibilitychange',check)
      window.addEventListener('online',check)
    }).catch(error=>console.warn('SignalX offline page registration failed',error))
  }
  if(document.readyState==='complete')register()
  else window.addEventListener('load',register,{once:true})
}


