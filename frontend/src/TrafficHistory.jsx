import React, {useCallback, useEffect, useMemo, useState} from 'react'
import {Activity, BarChart3, CalendarClock, CarFront, Clock3, Gauge} from 'lucide-react'
import {ResponsiveContainer, AreaChart, Area, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, Legend} from 'recharts'
import {apiFetch} from './connections'

const DAY=24*60*60*1000
const blank={summary:{total_vehicles_recorded:0,average_waiting_time:null,average_queue_length:null,average_congestion:null,busiest_day:null,record_count:0},daily:[],hourly:[],junctions:[],records:[],last_updated:null}
const dateText=value=>value?new Date(value).toLocaleString():'—'
const number=value=>value==null?'—':Number(value).toLocaleString(undefined,{maximumFractionDigits:1})

async function load(path,query){
  const response=await apiFetch(path+'?'+query)
  const body=await response.json().catch(()=>null)
  if(!response.ok)throw new Error(body?.detail||'Traffic history could not be loaded.')
  return body
}

export default function TrafficHistory(){
  const [range,setRange]=useState('24h'),[junction,setJunction]=useState('all')
  const [customStart,setCustomStart]=useState(()=>new Date(Date.now()-DAY).toISOString().slice(0,10))
  const [customEnd,setCustomEnd]=useState(()=>new Date().toISOString().slice(0,10))
  const [data,setData]=useState(blank),[junctions,setJunctions]=useState([])
  const [loading,setLoading]=useState(true),[error,setError]=useState('')
  const bounds=useMemo(()=>{
    const end=new Date()
    const start=range==='24h'?new Date(end.getTime()-DAY):range==='custom'?new Date(customStart+'T00:00:00Z'):new Date(end.getTime()-7*DAY)
    const finish=range==='custom'?new Date(customEnd+'T23:59:59.999Z'):end
    return {start:start.toISOString(),end:finish.toISOString()}
  },[range,customStart,customEnd])
  const refresh=useCallback(async()=>{
    setLoading(true);setError('')
    const base=new URLSearchParams({start:bounds.start,end:bounds.end})
    const query=new URLSearchParams(base)
    if(junction!=='all')query.set('junction_id',junction)
    try{
      const [summary,daily,hourly,rows,junctionData]=await Promise.all([
        load('/api/history/summary',query.toString()),
        load('/api/history/daily',query.toString()),
        load('/api/history/hourly',query.toString()),
        load('/api/history/records',query.toString()+'&limit=500'),
        load('/api/history/junctions',base.toString()),
      ])
      setData({...blank,summary:summary.summary,daily:daily.daily,hourly:hourly.hourly,
        records:rows.records,last_updated:summary.last_updated,interval:summary.interval_seconds})
      setJunctions(junctionData.junctions)
    }catch(e){setError(e.message);setData(blank);setJunctions([])}
    finally{setLoading(false)}
  },[bounds,junction])
  useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer)},[refresh])

  const s=data.summary
  const charts=data.daily.map(row=>({...row,day:row.day.slice(5)}))
  const hours=data.hourly.map(row=>({...row,hour:String(row.hour).padStart(2,'0')+':00'}))
  return <section className="traffic-history">
    <div className="panel history-intro">
      <div><div className="eyebrow"><span className="blue-line"/> SIMULATED TRAFFIC HISTORY</div>
        <h2>Traffic history &amp; trends</h2>
        <p>Stored observations from SignalX’s synthetic traffic simulation. This data does not represent measured city traffic.</p>
      </div>
      <div className="history-filters">
        <label>Date range<select aria-label="Traffic history date range" value={range} onChange={e=>setRange(e.target.value)}>
          <option value="24h">Past 24 hours</option><option value="7d">Past 7 days</option><option value="custom">Custom range</option>
        </select></label>
        {range==='custom'&&<><label>From<input type="date" value={customStart} max={customEnd} onChange={e=>setCustomStart(e.target.value)}/></label>
          <label>To<input type="date" value={customEnd} min={customStart} max={new Date().toISOString().slice(0,10)} onChange={e=>setCustomEnd(e.target.value)}/></label></>}
        <label>Junction<select aria-label="Filter by junction" value={junction} onChange={e=>setJunction(e.target.value)}>
          <option value="all">All junctions</option>{junctions.map(item=><option key={item.junction_id} value={item.junction_id}>{item.junction_name}</option>)}
        </select></label>
      </div>
    </div>
    <div className="history-meta"><span><CalendarClock size={15}/> {range==='24h'?'Past 24 hours':range==='7d'?'Past 7 days':customStart+' to '+customEnd}</span>
      <span><Activity size={15}/> Sampling every {data.interval||60} simulation seconds</span>
      <span><Clock3 size={15}/> Last updated {dateText(data.last_updated)}</span>
    </div>
    {error&&<p className="connection-notice" role="alert">{error}</p>}
    <div className="history-cards">
      {[[CarFront,'Vehicles recorded',number(s.total_vehicles_recorded),'Recorded junction passages'],
        [Clock3,'Average waiting',s.average_waiting_time==null?'—':number(s.average_waiting_time)+' s','Across stored observations'],
        [BarChart3,'Average queue',number(s.average_queue_length),'Vehicles waiting per snapshot'],
        [Gauge,'Average congestion',s.average_congestion==null?'—':number(s.average_congestion)+'%','Mean approach congestion']].map(([Icon,title,value,detail])=>
        <article className="kpi" key={title}><div className="kpi-top"><span>{title}</span><div className="kicon"><Icon size={18}/></div></div><strong>{value}</strong><small>{detail}</small></article>)}
    </div>
    {s.busiest_day&&<p className="hint history-busiest"><b>Busiest recorded day</b> · {s.busiest_day.date} · {number(s.busiest_day.vehicle_count)} vehicle passages</p>}
    {loading&&<p className="hint" role="status">Loading stored traffic observations…</p>}
    {!loading&&!error&&s.record_count===0&&<div className="panel history-empty"><Activity size={27}/><h3>No history recorded for this period</h3>
      <p>SignalX records traffic snapshots as the simulation runs. Check back after it has been running for at least one sampling interval.</p></div>}
    {!loading&&s.record_count>0&&<>
      <div className="history-charts">
        <article className="panel"><h3>Daily vehicle passages</h3><ResponsiveContainer width="100%" height={230}><BarChart data={charts}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="day"/><YAxis/><Tooltip/><Bar dataKey="vehicle_count" name="Passages" fill="#397451" fillOpacity={0.82} stroke="#285b3c" strokeWidth={1} radius={[5,5,0,0]}/></BarChart></ResponsiveContainer></article>
        <article className="panel"><h3>Hourly traffic trends</h3><ResponsiveContainer width="100%" height={230}>{hours.length<2?<BarChart data={hours}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour"/><YAxis/><Tooltip/><Bar dataKey="vehicle_count" name="Passages" fill="#397451" fillOpacity={0.82} stroke="#285b3c" strokeWidth={1} radius={[5,5,0,0]}/></BarChart>:<AreaChart data={hours}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour"/><YAxis/><Tooltip/><Area type="monotone" dataKey="vehicle_count" name="Passages" stroke="#285b3c" strokeWidth={3} dot={{r:4,fill:'#285b3c'}} fill="#8fbea0" fillOpacity={0.7}/></AreaChart>}</ResponsiveContainer></article>
        <article className="panel"><h3>Average waiting time by day</h3><ResponsiveContainer width="100%" height={230}>{charts.length<2?<BarChart data={charts}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="day"/><YAxis/><Tooltip/><Bar dataKey="average_waiting_time" name="Wait (s)" fill="#f0a62f" fillOpacity={0.82} stroke="#bd7410" strokeWidth={1} radius={[5,5,0,0]}/></BarChart>:<AreaChart data={charts}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="day"/><YAxis/><Tooltip/><Area type="monotone" dataKey="average_waiting_time" name="Wait (s)" stroke="#bd7410" strokeWidth={3} dot={{r:4,fill:'#bd7410'}} fill="#f8d58e" fillOpacity={0.72}/></AreaChart>}</ResponsiveContainer></article>
        <article className="panel"><h3>Congestion trends</h3><ResponsiveContainer width="100%" height={230}>{charts.length<2?<BarChart data={charts}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="day"/><YAxis domain={[0,100]}/><Tooltip/><Bar dataKey="average_congestion" name="Congestion (%)" fill="#eb7654" fillOpacity={0.82} stroke="#bb482b" strokeWidth={1} radius={[5,5,0,0]}/></BarChart>:<AreaChart data={charts}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="day"/><YAxis domain={[0,100]}/><Tooltip/><Area type="monotone" dataKey="average_congestion" name="Congestion (%)" stroke="#bb482b" strokeWidth={3} dot={{r:4,fill:'#bb482b'}} fill="#f5ac96" fillOpacity={0.72}/></AreaChart>}</ResponsiveContainer></article>
        <article className="panel history-junction-chart"><h3>Junction-wise traffic comparison</h3><ResponsiveContainer width="100%" height={240}><BarChart data={junctions}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="junction_name"/><YAxis/><Tooltip/><Legend/><Bar dataKey="vehicle_count" name="Vehicle passages" fill="var(--teal)" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></article>
      </div>
      <article className="panel history-table"><div className="panel-head"><div><div className="eyebrow">SAVED SNAPSHOTS</div><h3>Historical observations</h3></div><small>{s.record_count.toLocaleString()} records</small></div>
        <div className="history-table-scroll"><table><thead><tr><th>Timestamp (UTC)</th><th>Junction</th><th>Vehicle passages</th><th>Avg wait</th><th>Queue</th><th>Congestion</th><th>Signal phase</th></tr></thead>
          <tbody>{data.records.slice().reverse().map(row=><tr key={row.id}><td>{dateText(row.timestamp_utc)}</td><td>{row.junction_name}</td><td>{row.vehicle_count}</td><td>{number(row.average_waiting_time)} s</td><td>{number(row.average_queue_length)}</td><td>{number(row.average_congestion)}% · {row.congestion_level}</td><td>{row.signal_phase}</td></tr>)}</tbody></table></div>
      </article>
    </>}
    <small className="history-note">Vehicle passages are counted since the previous stored snapshot for each junction. A vehicle may pass both intersections.</small>
  </section>
}
