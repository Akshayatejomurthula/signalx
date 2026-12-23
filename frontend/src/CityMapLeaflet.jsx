import {apiUrl} from './connections'
import React, {useEffect, useRef, useState} from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const colors={Low:'#22a65a',Moderate:'#eab308',High:'#f97316',Severe:'#dc2626'}
const cityBounds=[[17.68,83.14],[17.86,83.42]]
const latlng=p=>[p[1],p[0]]
const collection=features=>({type:'FeatureCollection',features})

function drawVehicle(ctx,x,y,angle,kind,zoom){
  const scale=Math.max(.55,Math.min(2.5,2**((zoom-15)/2)))
  const length=(kind==='bus'?16:kind==='truck'?13:kind==='bike'?5:kind==='rickshaw'?7:9)*scale
  const width=(kind==='bike'?2.6:kind==='bus'||kind==='truck'?5.3:4.5)*scale
  ctx.save();ctx.translate(x,y);ctx.rotate(angle*Math.PI/180)
  ctx.fillStyle='rgba(20,28,36,.3)';ctx.fillRect(-width/2+1,-length/2+1,width,length)
  ctx.fillStyle=kind==='bus'?'#e1a83b':kind==='rickshaw'?'#dbb844':kind==='truck'?'#879ca8':'#e3e9e9'
  ctx.beginPath();ctx.roundRect(-width/2,-length/2,width,length,Math.min(1.5,width/3));ctx.fill()
  ctx.fillStyle='#354d5e';ctx.fillRect(-width*.36,-length*.30,width*.72,length*.19)
  if(kind!=='bike')ctx.fillRect(-width*.34,length*.19,width*.68,length*.12)
  if(kind==='ambulance'){
    ctx.fillStyle='#dc3535';ctx.fillRect(-width*.12,-length*.05,width*.24,length*.25)
    ctx.fillRect(-width*.35,length*.02,width*.7,length*.09)
  }
  ctx.fillStyle='#fff0bb';ctx.fillRect(-width*.4,-length/2,width*.8,Math.max(.8,scale))
  ctx.restore()
}

export default function CityMapLeaflet({cityTraffic,time=0,fraction=0,heat=true,mode='smart',replay=false}){
  const host=useRef(null), mapRef=useRef(null), layers=useRef({}), latest=useRef(null)
  const [base,setBase]=useState('street'), [offline,setOffline]=useState(false)
  const [sumo,setSumo]=useState(null), [status,setStatus]=useState(replay?'Replay data':'Starting SUMO…')
  const [network,setNetwork]=useState(null), [areas,setAreas]=useState([])
  latest.current={cityTraffic,time,fraction,heat,mode,sumo,network}

  useEffect(()=>{
    if(replay)return
    let live=true
    setStatus('Starting SUMO…')
    fetch(apiUrl('/api/sumo/start'),{method:'POST'}).then(async r=>{
      const body=await r.json()
      if(!r.ok)throw Error(body.detail||'SUMO unavailable')
      if(!live)return
      setSumo(body);setStatus('SUMO · TraCI connected')
      const nr=await fetch(apiUrl('/api/sumo/network'))
      if(nr.ok&&live)setNetwork(await nr.json())
    }).catch(e=>{if(live){setSumo(null);setNetwork(null);setStatus('Python fallback · '+e.message)}})
    return ()=>{live=false}
  },[replay])

  useEffect(()=>{
    if(replay||!sumo?.running)return
    let live=true
    fetch(apiUrl('/api/sumo/state')).then(r=>r.json()).then(s=>{
      if(!live)return
      if(s.running)setSumo(s)
      else{setSumo(null);setNetwork(null);setStatus('Python fallback · '+(s.error||'SUMO stopped'))}
    }).catch(()=>{if(live)setStatus('SUMO connection interrupted')})
    return ()=>{live=false}
  },[time,replay,Boolean(sumo?.running)])

  useEffect(()=>{
    const map=L.map(host.current,{preferCanvas:true,zoomControl:true}).fitBounds(cityBounds,{padding:[15,15]})
    mapRef.current=map
    const roads=L.layerGroup().addTo(map), signals=L.layerGroup().addTo(map)
    const canvas=L.DomUtil.create('canvas','traffic-canvas',map.getPanes().overlayPane)
    canvas.style.pointerEvents='none'
    let frame, alive=true, tile, errors=0, successes=0
    layers.current={roads,signals,setTiles(kind){
      if(tile)map.removeLayer(tile)
      errors=0;successes=0
      if(kind==='offline'){setOffline(true);roads.addTo(map);return}
      setOffline(false)
      tile=L.tileLayer(kind==='satellite'
        ?'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        :'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
        maxZoom:19,attribution:kind==='satellite'?'Imagery © Esri, Vantor, Earthstar Geographics, and the GIS User Community':
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map)
      tile.on('tileload',()=>{successes++})
      tile.on('tileerror',()=>{errors++;if(errors>=4&&!successes){
        if(tile)map.removeLayer(tile)
        tile=null;setOffline(true);setBase('offline')
      }})
      tile.bringToBack()
    }}
    layers.current.setTiles('street')
    function resize(){
      const size=map.getSize(), ratio=Math.min(window.devicePixelRatio||1,2)
      canvas.width=size.x*ratio;canvas.height=size.y*ratio
      canvas.style.width=size.x+'px';canvas.style.height=size.y+'px'
      L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]))
    }
    map.on('move zoom resize',resize);resize()
    const ctx=canvas.getContext('2d')
    function paint(){
      if(!alive)return
      frame=requestAnimationFrame(paint)
      const state=latest.current, size=map.getSize(), ratio=canvas.width/Math.max(1,size.x)
      ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,size.x,size.y)
      const data=state.sumo?.strategies?.[state.mode]
      const vehicles=data?data.vehicles:Object.values(state.cityTraffic||{}).flatMap(r=>r.vehicles||[])
      for(const v of vehicles||[]){
        if(!v.position||!v.next)continue
        const p=[v.position[0]+(v.next[0]-v.position[0])*state.fraction,v.position[1]+(v.next[1]-v.position[1])*state.fraction]
        const xy=map.latLngToContainerPoint(latlng(p))
        if(xy.x< -30||xy.y< -30||xy.x>size.x+30||xy.y>size.y+30)continue
        drawVehicle(ctx,xy.x,xy.y,v.angle||0,v.kind,map.getZoom())
      }
    }
    frame=requestAnimationFrame(paint)
    fetch('/vizag-corridors.geojson').then(r=>r.json()).then(g=>{
      if(!alive)return
      const grouped={}
      for(const f of g.features){
        const name=f.properties.area
        if(!name)continue
        const p=f.geometry.coordinates[Math.floor(f.geometry.coordinates.length/2)]
        ;(grouped[name]??=[]).push(p)
      }
      setAreas(Object.entries(grouped).map(([name,points])=>({name,point:[
        points.reduce((s,p)=>s+p[1],0)/points.length,points.reduce((s,p)=>s+p[0],0)/points.length]})))
    }).catch(()=>{})
    const observer=new ResizeObserver(()=>{map.invalidateSize();resize()});observer.observe(host.current)
    return ()=>{alive=false;cancelAnimationFrame(frame);observer.disconnect();map.remove();mapRef.current=null;layers.current={}}
  },[])

  useEffect(()=>{
    const map=mapRef.current, group=layers.current.roads
    if(!map||!group)return
    let alive=true
    function show(features){
      if(!alive)return
      group.clearLayers()
      L.geoJSON(collection(features),{style:f=>({
        color:heat?(colors[f.properties.level]||'#81919e'):'#8294a0',
        weight:heat?4:2,opacity:heat?.8:.6
      }),onEachFeature:(f,layer)=>{
        const el=document.createElement('span')
        el.textContent=f.properties.name+' · '+(f.properties.level||'Mapped road')+
          (f.properties.queue!=null?' · Queue '+f.properties.queue:'')
        layer.bindPopup(el)
      }}).addTo(group)
    }
    if(network&&sumo?.running){
      const edges=sumo.strategies?.[mode]?.edges||{}
      show(network.features.map(f=>({...f,properties:{...f.properties,name:'SUMO edge '+f.properties.id,
        ...edges[f.properties.id]}})))
    }else{
      fetch(apiUrl('/api/city/corridors')).then(r=>r.json()).then(g=>show(g.features.map(f=>{
        const p=f.properties, region=cityTraffic?.[p.area], segment=region?.segments?.[String(p.segment)]||region
        return {...f,properties:{...p,name:p.area,level:segment?.level,queue:segment?.queue}}
      }))).catch(()=>{})
    }
    return ()=>{alive=false}
  },[network,sumo,cityTraffic,mode,heat])

  useEffect(()=>{
    const group=layers.current.signals
    if(!group)return
    group.clearLayers()
    for(const s of sumo?.strategies?.[mode]?.signals||[]){
      const color=/[yY]/.test(s.state)?'#eab308':/[gG]/.test(s.state)?'#16a34a':'#dc2626'
      L.circleMarker(latlng(s.position),{radius:4,color:'#fff',weight:1,fillColor:color,fillOpacity:1})
        .bindPopup('SUMO signal '+s.id+' · '+s.state).addTo(group)
    }
  },[sumo,mode])

  function changeBase(value){setBase(value);layers.current.setTiles?.(value)}
  function fly(name){
    const map=mapRef.current
    if(!map)return
    const a=areas.find(a=>a.name===name)
    if(a)map.flyTo(a.point,15)
  }
  const comparison=sumo?.strategies
  return <div className="city-camera geographic-frame">
    <div className="camera-tools">
      {['street','satellite'].map(b=><button key={b} className={base===b?'camera-active':''} onClick={()=>changeBase(b)}>
        {b==='street'?'OpenStreetMap':'Satellite'}</button>)}
      <select aria-label="Jump to Vizag area" defaultValue="" onChange={e=>{fly(e.target.value);e.target.value=''}}>
        <option value="">Explore areas</option>{areas.map(a=><option key={a.name}>{a.name}</option>)}
      </select>
    </div>
    <div className="leaflet-city" ref={host} aria-label="Interactive Visakhapatnam traffic map"/>
    <div className="leaflet-status" role="status"><b>{status}</b><span>{offline?'Online tiles unavailable. Showing bundled road geometry.':
      'Traffic is simulated on mapped roads.'}</span>{sumo&&<span>SUMO T + {sumo.time}s</span>}</div>
    {comparison&&<div className="sumo-summary">
      <strong>SUMO comparison</strong>
      <table><thead><tr><th>Network metric</th><th>Fixed</th><th>Adaptive</th></tr></thead>
        <tbody>{[['Network exits','exits'],['Maximum queue','maxQueue'],['Average queue','avgQueue'],
          ['Stopped vehicle seconds','stoppedVehicleSeconds']].map(([label,key])=><tr key={key}>
          <td>{label}</td><td>{comparison.fixed.metrics[key]}</td><td>{comparison.smart.metrics[key]}</td>
        </tr>)}</tbody></table>
      <small>The dashboard KPIs above use the Python model. These results come from the paired SUMO runs.</small>
      {sumo.decisions?.length>0&&<small>Latest adaptive decision · Signal {sumo.decisions.at(-1).signal} ·
        {' '}Score {sumo.decisions.at(-1).score} · Green {sumo.decisions.at(-1).green}s</small>}
    </div>}
  </div>
}
