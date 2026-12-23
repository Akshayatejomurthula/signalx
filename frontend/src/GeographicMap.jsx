import {apiFetch, apiUrl} from './connections'
import React, {useEffect, useRef, useState} from 'react'
import * as maplibregl from 'maplibre-gl'
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {TrafficModels} from './TrafficModels'

// Serve the worker as a Vite asset in development and production.
maplibregl.setWorkerUrl(mapWorkerUrl)

const KOMMADI=[83.35582,17.8249]
const CITY=[83.313,17.79]
const mapTilerKey=import.meta.env.VITE_MAPTILER_KEY?.trim()
const satelliteTiles=mapTilerKey
  ? [`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${encodeURIComponent(mapTilerKey)}`]
  : ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}']
const STYLE={
  version:8,
  sources:{
    corridors:{type:'geojson',data:location.origin+'/vizag-corridors.geojson'},
    standard:{type:'raster',tiles:[new URL(apiUrl('/api/map/tiles/{z}/{x}/{y}.png'), location.origin).href.replaceAll('%7B','{').replaceAll('%7D','}')],tileSize:256,maxzoom:19,
      attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'},
    satellite:{type:'raster',tiles:satelliteTiles,tileSize:256,maxzoom:19,
      attribution:mapTilerKey?'© MapTiler · © OpenStreetMap contributors':'Imagery © Esri, Vantor, Earthstar Geographics, and the GIS User Community'},
    buildings:{type:'vector',url:'https://tiles.openfreemap.org/planet',
      attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · OpenFreeMap'}
  },
  layers:[
    {id:'background',type:'background',paint:{'background-color':'#dfe9e3'}},
    {id:'offline-roads',type:'line',source:'corridors',layout:{'line-cap':'round','line-join':'round'},
      paint:{'line-color':'#738898','line-width':['interpolate',['linear'],['zoom'],9,1.5,13,4,17,12]}},
    {id:'standard',type:'raster',source:'standard',layout:{visibility:'none'}},
    {id:'satellite',type:'raster',source:'satellite'},
    {id:'city-buildings-3d',type:'fill-extrusion',source:'buildings','source-layer':'building',minzoom:14,
      paint:{'fill-extrusion-color':'#c9c3b5',
        'fill-extrusion-height':['coalesce',['get','render_height'],8],
        'fill-extrusion-base':['coalesce',['get','render_min_height'],0],
        'fill-extrusion-opacity':.82}}
  ]
}
const COLORS={Low:'#22a65a',Moderate:'#eab308',High:'#f97316',Severe:'#dc2626'}
const directions=['N','S','E','W']
const bearings={N:0,E:90,S:180,W:270}
const collection=features=>({type:'FeatureCollection',features})
const point=(coordinates,properties)=>({type:'Feature',geometry:{type:'Point',coordinates},properties})
const distance=(a,b)=>Math.hypot((a[0]-b[0])*106000,(a[1]-b[1])*111000)
const bearing=(a,b)=>(Math.atan2((b[0]-a[0])*106000,(b[1]-a[1])*111000)*180/Math.PI+360)%360
const angleDiff=(a,b)=>Math.abs((a-b+540)%360-180)
function along(path,meters){
  if(!path?.length)return null
  for(let i=1;i<path.length;i++){
    const a=path[i-1], b=path[i], length=distance(a,b)
    if(meters<=length){const f=length?meters/length:0;return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f]}
    meters-=length
  }
  return path[path.length-1]
}
function lanePoint(path,meters,offset=2){
  if(!path||path.length<2||meters<0)return null
  let remaining=meters
  for(let i=1;i<path.length;i++){
    const length=distance(path[i-1],path[i])
    if(remaining<=length && length>0){
      const a=bearing(path[i-1],path[i])
      const p=along([path[i-1],path[i]],remaining)
      return {p:offsetPoint(p,a,0,offset),angle:(a+180)%360}
    }
    remaining-=length
  }
  return null
}
function offsetPoint(p,angle,forward,side){
  const a=angle*Math.PI/180
  return [p[0]+(Math.sin(a)*forward+Math.cos(a)*side)/106000,
    p[1]+(Math.cos(a)*forward-Math.sin(a)*side)/111000]
}
const vehicleLength={car:4,bus:9,truck:6,van:4.8,bike:1.9,rickshaw:2.5}
function crossingPosition(incoming,outgoing,progress,lane=1){
  const start=lanePoint(incoming,18,2+lane*3)
  const end=lanePoint(outgoing,18,2)
  if(!start||!end)return null
  // Outbound traffic uses the left side of its direction of travel.
  const endPoint=offsetPoint(end.p,end.angle,0,4)
  const center=incoming[0]
  const control=[center[0]+(start.p[0]+endPoint[0]-2*center[0])*.13,
    center[1]+(start.p[1]+endPoint[1]-2*center[1])*.13]
  const t=Math.max(0,Math.min(1,progress)), u=1-t
  const p=[u*u*start.p[0]+2*u*t*control[0]+t*t*endPoint[0],
    u*u*start.p[1]+2*u*t*control[1]+t*t*endPoint[1]]
  const next=[u*(control[0]-start.p[0])+t*(endPoint[0]-control[0]),
    u*(control[1]-start.p[1])+t*(endPoint[1]-control[1])]
  return {p,angle:bearing([0,0],next)}
}
function roadDetails(network){
  const features=[]
  for(const j of network.junctions)for(const d of directions){
    const path=j.routes[d]
    if(!path||path.length<2)continue
    const center=along(path,9), angle=bearing(path[0],path[1])
    function strip(forward,side,width,length){
      const ring=[[-length/2,-width/2],[-length/2,width/2],[length/2,width/2],[length/2,-width/2],[-length/2,-width/2]]
        .map(([f,s])=>offsetPoint(center,angle,forward+f,side+s))
      features.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{}})
    }
    for(let k=-3;k<=3;k++)strip(0,k*1.05,.55,2.5)
    strip(3,0,7.2,.28)
  }
  return collection(features)
}
function roadSurfaces(data){
  const features=[]
  const widths={trunk:20,primary:16,secondary:13,tertiary:10,unclassified:8,residential:7,living_street:6,service:5}
  for(const f of data.features){
    const width=widths[f.properties.highway]
    if(!width||f.geometry.type!=='LineString'||f.properties.area==='yes')continue
    const path=f.geometry.coordinates
    function outline(half){
      const left=[],right=[]
      for(let i=0;i<path.length;i++){
        const a=path[Math.max(0,i-1)], b=path[Math.min(path.length-1,i+1)]
        const angle=bearing(a,b)
        left.push(offsetPoint(path[i],angle,0,-half))
        right.push(offsetPoint(path[i],angle,0,half))
      }
      const ring=[...left,...right.reverse(),left[0]]
      return {type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{road:f.properties.highway}}
    }
    features.push({surface:'walk',feature:outline(width/2+1.5)},{surface:'road',feature:outline(width/2)})
    if(width>=10)features.push({surface:'center',feature:{type:'Feature',geometry:f.geometry,properties:{}}})
  }
  return {
    walk:collection(features.filter(f=>f.surface==='walk').map(f=>f.feature)),
    road:collection(features.filter(f=>f.surface==='road').map(f=>f.feature)),
    center:collection(features.filter(f=>f.surface==='center').map(f=>f.feature))
  }
}
function vehicleImage(kind){
  const canvas=document.createElement('canvas')
  canvas.width=32;canvas.height=64
  const c=canvas.getContext('2d'), long=kind==='bus'||kind==='truck'
  const w=kind==='bike'?7:kind==='rickshaw'?14:20, h=long?54:kind==='bike'?18:34
  const x=(32-w)/2,y=(64-h)/2
  c.fillStyle='#27313a88';c.fillRect(x+2,y+3,w,h)
  c.fillStyle={car:'#dce4e9',bus:'#e0ad47',truck:'#8699a5',van:'#e3e7e8',bike:'#588ea6',rickshaw:'#d8b038',ambulance:'#f5f5f4'}[kind]||'#dce4e9'
  c.beginPath();c.roundRect(x,y,w,h,3);c.fill()
  c.fillStyle='#304a5a'
  c.fillRect(x+2,y+5,w-4,Math.max(3,h*.19))
  if(!long&&kind!=='bike')c.fillRect(x+2,y+h*.68,w-4,Math.max(3,h*.12))
  if(kind==='rickshaw'){c.fillStyle='#39744d';c.fillRect(x+2,y+10,w-4,h-15)}
  if(kind==='ambulance'){c.fillStyle='#e34c50';c.fillRect(14,25,4,12);c.fillRect(10,29,12,4)}
  c.fillStyle='#fff4cd';c.fillRect(x+2,y,3,2);c.fillRect(x+w-5,y,3,2)
  return c.getImageData(0,0,32,64)
}
function cityVehicles(traffic,fraction,bounds,overviewOnly=false){
  const features=[]
  for(const [area,region] of Object.entries(traffic||{})){
    const vehicles=region.vehicles||[]
    const budget=({Low:2,Moderate:4,High:6,Severe:8})[region.level]||2
    for(let i=0;i<vehicles.length;i++){
      const v=vehicles[i], p=[v.position[0]+(v.next[0]-v.position[0])*fraction,
        v.position[1]+(v.next[1]-v.position[1])*fraction]
      const overview=Math.floor(i*budget/Math.max(1,vehicles.length))!==Math.floor((i-1)*budget/Math.max(1,vehicles.length))
      if(overviewOnly&&!overview)continue
      if(bounds&&!bounds.contains(p))continue
      // Overview markers sample the same vehicles shown at closer zoom levels.
      features.push(point(p,{type:'vehicle',id:area+'-'+v.id,kind:v.kind,overview,angle:v.angle}))
    }
  }
  return collection(features)
}
function roadGraph(data){
  const features=data.features.filter(f=>f.properties.highway && f.geometry.type==='LineString' &&
    !['footway','path','steps','cycleway','service'].includes(f.properties.highway))
  const graph=new Map()
  function add(p){
    const id=p.slice(0,2).map(n=>n.toFixed(6)).join(',')
    if(!graph.has(id))graph.set(id,{p:p.slice(0,2),neighbors:new Set()})
    return id
  }
  for(const f of features){
    const coords=f.geometry.coordinates
    for(let i=1;i<coords.length;i++){
      const a=add(coords[i-1]),b=add(coords[i])
      if(a!==b){graph.get(a).neighbors.add(b);graph.get(b).neighbors.add(a)}
    }
  }
  const candidates=[...graph.entries()].filter(([,n])=>n.neighbors.size>=3)
    .sort((a,b)=>distance(a[1].p,KOMMADI)-distance(b[1].p,KOMMADI))
  function paths(start,max=800){
    const result=new Map([[start,{length:0,path:[graph.get(start).p]}]]), pending=[start]
    while(pending.length){
      pending.sort((a,b)=>result.get(b).length-result.get(a).length)
      const id=pending.pop(), n=graph.get(id), current=result.get(id)
      for(const next of n.neighbors){
        const target=graph.get(next), length=current.length+distance(n.p,target.p)
        if(length<=max && (!result.has(next)||length<result.get(next).length)){
          result.set(next,{length,path:[...current.path,target.p]});pending.push(next)
        }
      }
    }
    return result
  }
  for(const [first,n] of candidates.slice(0,15)){
    if(distance(n.p,KOMMADI)>1200)break
    const reachable=paths(first)
    const second=candidates.find(([id])=>id!==first && reachable.has(id) && reachable.get(id).length>=120)
    if(!second)continue
    const ids=[first,second[0]]
    const junctions=ids.map(id=>{
      const node=graph.get(id), routes={}
      for(const d of directions){
        let next=[...node.neighbors].sort((a,b)=>angleDiff(bearing(node.p,graph.get(a).p),bearings[d])-angleDiff(bearing(node.p,graph.get(b).p),bearings[d]))[0]
        if(!next || angleDiff(bearing(node.p,graph.get(next).p),bearings[d])>65)continue
        const path=[node.p], seen=new Set([id])
        let previous=id, length=0
        while(next && !seen.has(next) && length<250){
          const p=graph.get(next).p
          length+=distance(path[path.length-1],p);path.push(p);seen.add(next)
          const current=graph.get(next)
          if(current.neighbors.size>=3)break
          const following=[...current.neighbors].find(n=>n!==previous)
          previous=next;next=following
        }
        routes[d]=path
      }
      return {point:node.p,routes}
    })
    return {junctions,link:reachable.get(second[0]).path}
  }
  return null
}
function overlay(network,nodes,transit,fraction,heat){
  const features=[]
  if(!network||!nodes)return collection(features)
  network.junctions.forEach((j,i)=>{
    const n=nodes[i]
    features.push(point(j.point,{type:'junction',label:'Junction 0'+(i+1),index:i}))
    for(const d of directions){
      const path=j.routes[d]
      if(!path)continue
      const density=n.density[d]||0
      const color=COLORS[n.congestion?.[d]?.level]||COLORS.Low
      if(heat)features.push({type:'Feature',geometry:{type:'LineString',coordinates:path},properties:{type:'heat',color,blocked:n.lanes[d]<2}})
      const active=(n.phase%2===0?['N','S']:['E','W']).includes(d)
      features.push(point(along(path,9),{type:'signal',color:active&&n.stage==='green'?'#22c55e':active&&n.stage==='yellow'?'#facc15':'#ef4444'}))
      const vehicles=n.vehicles[d]||[]
      const lanes=Math.max(1,n.lanes[d]||1), positions=Array.from({length:lanes},()=>({distance:15,half:0}))
      vehicles.forEach((v,k)=>{
        const lane=lanes===1?0:v.turn==='left'?0:1+(k%(lanes-1))
        const slot=positions[lane], half=(vehicleLength[v.kind]||4)/2
        const distance=slot.distance+slot.half+half
        slot.distance=distance+1.5;slot.half=half
        const loc=lanePoint(path,distance,2+lane*3)
        if(loc)features.push(point(loc.p,{type:'vehicle',id:v.id,queued:true,kind:v.kind,angle:loc.angle,emergency:v.emergency}))
      })
    }
    for(const v of n.crossing||[]){
      const outgoing=v.turn==='left'?{N:'E',S:'W',E:'S',W:'N'}[v.direction]:v.turn==='right'?{N:'W',S:'E',E:'N',W:'S'}[v.direction]:{N:'S',S:'N',E:'W',W:'E'}[v.direction]
      const progress=Math.min(1,v.progress+fraction/3)
      const loc=crossingPosition(j.routes[v.direction],j.routes[outgoing],progress,v.lane)
      if(loc)features.push(point(loc.p,{type:'vehicle',id:v.id,kind:v.kind,angle:loc.angle,emergency:v.emergency}))
    }
    // Cross the approach at its marked crossing during the compatible walk phase.
    for(const d of directions){
      const path=j.routes[d]
      if(!path||path.length<2)continue
      const center=along(path,9), angle=bearing(path[0],path[1])
      const crossing=n.pedestrian?.active?.[d]
      const walking=crossing&&crossing.walk>fraction
      const side=walking?-4+8*Math.min(1,1-(crossing.walk-fraction)/n.walkSeconds):-4.5
      features.push(point(offsetPoint(center,angle,0,side),{type:'pedestrian',angle:angle+90,step:walking?(n.walkSeconds-crossing.walk+fraction)*1.5:0}))
    }
  })
  for(const v of transit||[]){
    const progress=Math.min(1,v.progress+fraction/8)
    const path=v.destination===1?network.link:[...network.link].reverse()
    const length=path.slice(1).reduce((s,p,i)=>s+distance(path[i],p),0)
    const loc=lanePoint(path,18+progress*Math.max(0,length-36),-2)
    if(loc)features.push(point(loc.p,{type:'vehicle',id:v.id,kind:v.kind,angle:(loc.angle+180)%360,emergency:v.emergency}))
  }
  return collection(features)
}

export default function GeographicMap({nodes,transit,cityTraffic,time,fraction,heat,selected,onSelect}){
  const container=useRef(null), frameRef=useRef(null), modelsRef=useRef(null), mapRef=useRef(null), networkRef=useRef(null), latest=useRef(null)
  const markerRef=useRef(null), labelsRef=useRef([]), placeRef=useRef(null)
  const baseRef=useRef('satellite')
  const [ready,setReady]=useState(false), [notice,setNotice]=useState('')
  const [basemap,setBasemap]=useState('satellite')
  const [query,setQuery]=useState(''), [searching,setSearching]=useState(false)
  const [cityReady,setCityReady]=useState(false), [area,setArea]=useState(null)
  const cityFeatures=useRef([])
  const lastCityPaint=useRef(0)
  const [results,setResults]=useState([])
  const [fullscreen,setFullscreen]=useState(false)
  latest.current={nodes,transit,fraction,heat,cityTraffic}
  useEffect(()=>{
    let map, alive=true, timer
    try{
      map=new maplibregl.Map({container:container.current,style:STYLE,
        bounds:[[83.14,17.68],[83.42,17.86]],fitBoundsOptions:{padding:30,maxZoom:12,pitch:45}})
    }catch{setNotice('Map rendering is unavailable in this browser.');return}
    mapRef.current=map
    const fullscreenChange=()=>{setFullscreen(document.fullscreenElement===frameRef.current);map.resize()}
    document.addEventListener('fullscreenchange',fullscreenChange)
    map.on('style.load',async()=>{
      if(!alive)return
      setReady(true);setNotice('')
      try{
        const response=await apiFetch('/api/city/corridors')
        if(!response.ok)throw Error()
        const corridors=await response.json()
        if(!alive)return
        corridors.features.forEach((f,i)=>{f.id=i})
        cityFeatures.current=corridors.features
        map.addSource('city-corridors',{type:'geojson',data:corridors})
        map.addSource('city-vehicles',{type:'geojson',data:collection([])})
        const cityVehicleLayout={'icon-image':['concat','vehicle-',['get','kind']],
            'icon-size':['interpolate',['linear'],['zoom'],10,.16,13,.25,16,.52],
            'icon-rotate':['get','angle'],'icon-rotation-alignment':'map',
            'icon-allow-overlap':true,'icon-ignore-placement':true}
        const color=['match',['feature-state','level'],'Low',COLORS.Low,'Moderate',COLORS.Moderate,'High',COLORS.High,'Severe',COLORS.Severe,'#87939b']
        map.addLayer({id:'city-traffic',type:'line',source:'city-corridors',maxzoom:17.5,
          layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-opacity':.78,
            'line-width':['interpolate',['linear'],['zoom'],10,2.5,13,4.5,16,7]}})
        map.addLayer({id:'city-vehicles-overview',type:'symbol',source:'city-vehicles',maxzoom:13.5,
          filter:['==',['get','overview'],true],layout:cityVehicleLayout})
        map.addLayer({id:'city-vehicles',type:'symbol',source:'city-vehicles',minzoom:13.5,maxzoom:16.5,
          layout:cityVehicleLayout})
        map.on('click','city-traffic',e=>{
          const p=e.features?.[0]?.properties
          if(p)setArea({name:p.area,road:p.road,segment:p.segment})
        })
        map.on('mouseenter','city-traffic',()=>{map.getCanvas().style.cursor='pointer'})
        map.on('mouseleave','city-traffic',()=>{map.getCanvas().style.cursor=''})
        setCityReady(true)
      }catch{if(alive)setNotice('City corridor geometry could not be loaded.')}
      map.addSource('traffic',{type:'geojson',data:collection([])})
      const models=TrafficModels()
      modelsRef.current=models
      map.addLayer(models)
      for(const kind of ['car','bus','truck','van','bike','rickshaw','ambulance','fire','police'])map.addImage('vehicle-'+kind,vehicleImage(kind))
      const visible={visibility:'visible'}
      map.addLayer({id:'traffic-heat',type:'line',source:'traffic',minzoom:15,filter:['==',['get','type'],'heat'],paint:{'line-color':['get','color'],'line-width':7,'line-opacity':.65}})
      map.addLayer({id:'blocked-approaches',type:'line',source:'traffic',minzoom:15,
        filter:['all',['==',['get','type'],'heat'],['==',['get','blocked'],true]],
        paint:{'line-color':'#dc2626','line-width':3,'line-dasharray':[2,2]}})
      map.addLayer({id:'traffic-points',type:'circle',source:'traffic',minzoom:15,filter:['in',['get','type'],['literal',['signal','junction']]],
        paint:{'circle-radius':['match',['get','type'],'junction',7,4],
          'circle-color':['match',['get','type'],'signal',['get','color'],'#2563eb'],'circle-stroke-width':1,'circle-stroke-color':'#fff'}})
      map.addLayer({id:'traffic-vehicles',type:'symbol',source:'traffic',minzoom:10,maxzoom:16.5,filter:['==',['get','type'],'vehicle'],
        layout:{'icon-image':['concat','vehicle-',['coalesce',['get','kind'],'car']],
          'icon-size':['interpolate',['linear'],['zoom'],10,.16,15,.28,18,.65],
          'icon-rotate':['coalesce',['get','angle'],0],'icon-rotation-alignment':'map',
          'icon-allow-overlap':true,'icon-ignore-placement':true}})
      map.addLayer({id:'traffic-pedestrians',type:'circle',source:'traffic',minzoom:16,maxzoom:16.5,filter:['==',['get','type'],'pedestrian'],
        paint:{'circle-radius':3,'circle-color':'#5bd5c4','circle-stroke-width':1,'circle-stroke-color':'#fff'}})
      map.on('click','traffic-points',e=>{
        const index=e.features?.[0]?.properties?.index
        if(index!==undefined)onSelect(Number(index))
      })
      try{
        const response=await fetch('/vizag-kommadi.geojson')
        if(!response.ok)throw Error('Local map data unavailable')
        const data=await response.json()
        if(!alive)return
        map.addSource('kommadi',{type:'geojson',data})
        const surfaces=roadSurfaces(data)
        for(const [name,geo] of Object.entries(surfaces)){
          map.addSource('surface-'+name,{type:'geojson',data:geo})
        }
        // This texture is generated locally and repeats only within mapped road geometry.
        const texture=document.createElement('canvas');texture.width=128;texture.height=128
        const ctx=texture.getContext('2d');ctx.fillStyle='#454b4d';ctx.fillRect(0,0,128,128)
        for(let k=0;k<6000;k++){
          const x=(k*73+19)%128,y=(k*41+Math.floor(k/128)*17)%128
          ctx.fillStyle=k%2?'#505658':'#3c4244';ctx.fillRect(x,y,1,1)
        }
        map.addImage('asphalt-grain',ctx.getImageData(0,0,128,128))
        map.addLayer({id:'mapped-footpaths',type:'fill',source:'surface-walk',minzoom:16.5,
          paint:{'fill-color':'#b1ada1','fill-opacity':.95}},'smartflow-models')
        map.addLayer({id:'mapped-asphalt',type:'fill',source:'surface-road',minzoom:16.5,
          paint:{'fill-pattern':'asphalt-grain'}},'smartflow-models')
        map.addLayer({id:'mapped-centers',type:'line',source:'surface-center',minzoom:16.5,
          paint:{'line-color':'#e5c575','line-width':1.4,'line-dasharray':[5,3]}},'smartflow-models')
        modelsRef.current?.setBuildings(data)
        map.addLayer({id:'kommadi-buildings',type:'fill-extrusion',source:'kommadi',minzoom:16,maxzoom:17.5,
          filter:['has','building'],layout:visible,paint:{'fill-extrusion-color':'#c3b9a9',
            'fill-extrusion-height':['coalesce',['to-number',['get','height']],5],
            'fill-extrusion-opacity':.8}})
        map.addLayer({id:'kommadi-places',type:'circle',source:'kommadi',minzoom:16,
          filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':3,'circle-color':'#467d9c'}})
        map.on('click','kommadi-places',e=>{
          const f=e.features?.[0]; if(!f)return
          new maplibregl.Popup().setLngLat(e.lngLat).setText(f.properties.name||f.properties.amenity||f.properties.highway||'Mapped place').addTo(map)
        })
        const network=roadGraph(data)
        if(network){
          networkRef.current=network
          map.addSource('road-markings',{type:'geojson',data:roadDetails(network)})
          map.addLayer({id:'road-markings',type:'fill',source:'road-markings',minzoom:16,
            paint:{'fill-color':'#f5f2df','fill-opacity':.92}},'traffic-heat')
          map.getSource('traffic')?.setData(overlay(network,latest.current.nodes,latest.current.transit,latest.current.fraction,latest.current.heat))
          network.junctions.forEach((j,i)=>{
            const el=document.createElement('button')
            el.className='map-junction-label';el.textContent='Junction 0'+(i+1)
            el.onclick=()=>onSelect(i)
            const marker=new maplibregl.Marker({element:el,anchor:'bottom',offset:[0,-8]}).setLngLat(j.point).addTo(map)
            labelsRef.current.push(marker)
          })
        }else setNotice('Local road data has no connected junction pair for the simulation overlay.')
      }catch{if(alive)setNotice('Local junction data could not be loaded. The city map remains available.')}
    })
    map.on('move',()=>{
      for(const marker of labelsRef.current)marker.getElement().style.display=map.getZoom()>=15?'':'none'
    })
    map.on('moveend',()=>{
      const zoom=map.getZoom()
      map.getSource('city-vehicles')?.setData(cityVehicles(latest.current.cityTraffic,latest.current.fraction,
        zoom<13.5?null:map.getBounds(),zoom<13.5))
    })
    map.on('error',e=>{
      if(e.sourceId==='satellite'&&baseRef.current==='satellite'){
        baseRef.current='standard';setBasemap('standard')
        map.setLayoutProperty('satellite','visibility','none')
        map.setLayoutProperty('standard','visibility','visible')
      }else if(e.sourceId==='standard'&&baseRef.current==='standard'){
        baseRef.current='offline';setBasemap('offline')
        map.setLayoutProperty('standard','visibility','none')
      }else if(e.sourceId==='buildings')return
      setNotice('A map tile could not be loaded. Bundled roads remain available.')
      window.clearTimeout(timer)
      timer=window.setTimeout(()=>setNotice('Map tiles are unavailable. Check internet access and reload the map.'),2000)
    })
    return ()=>{
      alive=false;window.clearTimeout(timer)
      document.removeEventListener('fullscreenchange',fullscreenChange)
      labelsRef.current.forEach(m=>m.remove());labelsRef.current=[]
      markerRef.current?.remove();map.remove();mapRef.current=null;networkRef.current=null
    }
  },[])
  const levelsRef=useRef({})
  useEffect(()=>{
    const map=mapRef.current
    if(!cityReady||!map?.getLayer('city-traffic'))return
    map.setLayoutProperty('city-traffic','visibility',heat?'visible':'none')
    if(!cityTraffic)return
    for(const feature of cityFeatures.current){
      const region=cityTraffic[feature.properties.area]
      const level=region?.segments?.[String(feature.properties.segment)]?.level||region?.level
      if(level&&levelsRef.current[feature.id]!==level){
        map.setFeatureState({source:'city-corridors',id:feature.id},{level})
        levelsRef.current[feature.id]=level
      }
    }
  },[cityReady,cityTraffic,heat])
  useEffect(()=>{
    const source=mapRef.current?.getSource('traffic')
    if(ready&&source&&networkRef.current){
      const data=overlay(networkRef.current,nodes,transit,fraction,heat)
      const map=mapRef.current, zoom=map?.getZoom()||0
      const now=performance.now()
      if(now-lastCityPaint.current>120||fraction===0){
        map?.getSource('city-vehicles')?.setData(cityVehicles(cityTraffic,fraction,
          zoom<13.5?null:map.getBounds(),zoom<13.5))
        if(mapRef.current?.getZoom()<16.5)source.setData(data)
        lastCityPaint.current=now
      }
      const regional=zoom>=16.5?cityVehicles(cityTraffic,fraction,map.getBounds()).features:[]
      modelsRef.current?.update(collection([...data.features,...regional]),time,fraction)
      mapRef.current?.triggerRepaint()
    }
  },[ready,cityReady,nodes,transit,cityTraffic,time,fraction,heat])
  function fly(center,zoom=15.8,pitch=45){
    mapRef.current?.flyTo({center,zoom,pitch,bearing:0})
  }
  function changeBasemap(value){
    const map=mapRef.current
    if(!map)return
    baseRef.current=value;setBasemap(value);setNotice('')
    for(const id of ['standard','satellite'])map.setLayoutProperty(id,'visibility',id===value?'visible':'none')
  }
  function focus(i){
    if(i!==undefined)onSelect(i)
    const map=mapRef.current
    map?.flyTo({center:networkRef.current?.junctions[i??0]?.point||KOMMADI,
      zoom:i===undefined?16:18,pitch:55,bearing:-25,duration:1100})
  }
  function camera(action){
    const map=mapRef.current
    if(!map)return
    if(action==='in')map.zoomIn({duration:350})
    if(action==='out')map.zoomOut({duration:350})
    if(action==='left'||action==='right')map.easeTo({bearing:map.getBearing()+(action==='left'?-30:30),duration:450})
    if(action==='tilt')map.easeTo({pitch:map.getPitch()>15?0:55,duration:450})
    if(action==='2D'){map.setLayoutProperty('city-buildings-3d','visibility','none');map.easeTo({pitch:0,bearing:0,duration:450})}
    if(action==='3D'){map.setLayoutProperty('city-buildings-3d','visibility','visible');map.easeTo({pitch:55,duration:450})}
    if(action==='reset')map.fitBounds([[83.14,17.68],[83.42,17.86]],{padding:30,maxZoom:12,pitch:45,bearing:0,duration:900})
    if(action==='close')focus(selected)
    if(action==='network'){
      const points=networkRef.current?.junctions.map(j=>j.point)
      if(points?.length===2)map.fitBounds([points[0],points[1]],{padding:90,maxZoom:16.5,pitch:45,bearing:0,duration:900})
      else setNotice('Junction geometry is still loading.')
    }
    if(action==='fullscreen'){
      const operation=document.fullscreenElement?document.exitFullscreen():frameRef.current?.requestFullscreen()
      operation?.catch(()=>setNotice('Fullscreen is unavailable in this browser.'))
    }
  }
  async function search(e){
    e.preventDefault()
    if(query.trim().length<2)return
    setSearching(true);setResults([]);setNotice('')
    try{
      const r=await apiFetch('/api/map/search?q='+encodeURIComponent(query.trim()+' Visakhapatnam'))
      if(!r.ok)throw Error()
      const places=await r.json()
      setResults(places)
      if(!places.length)setNotice('No matching location found.')
    }catch{setNotice('Location search is unavailable. Try again later.')}
    finally{setSearching(false)}
  }
  function selectPlace(p){
    const center=[Number(p.lon),Number(p.lat)]
    fly(center,15,0);setResults([]);setQuery(p.display_name.split(',')[0])
    markerRef.current?.remove()
    markerRef.current=new maplibregl.Marker().setLngLat(center)
      .setPopup(new maplibregl.Popup().setText(p.display_name)).addTo(mapRef.current)
  }
  const selectedTraffic=area?cityTraffic?.[area.name]?.segments?.[String(area.segment)]||cityTraffic?.[area.name]:null
  return <div className="city-camera geographic-frame" ref={frameRef}>
    <div className="camera-tools">
      <form onSubmit={search} style={{display:'flex',gap:5}}>
        <input aria-label="Search Visakhapatnam locations" placeholder="Search Vizag locations" value={query}
          onChange={e=>setQuery(e.target.value)} style={{border:'1px solid #ced9e4',borderRadius:6,padding:'5px 8px',width:165}}/>
        <button disabled={searching}>{searching?'Searching…':'Search'}</button>
      </form>
      {[['satellite','Satellite'],['standard','Standard']].map(([id,label])=><button key={id}
        className={basemap===id?'camera-active':''} onClick={()=>changeBasemap(id)}>{label}</button>)}
      <button onClick={()=>focus(0)}>Junction 01</button><button onClick={()=>focus(1)}>Junction 02</button>
      {[['in','+'],['out','−'],['reset','Reset'],['left','Rotate left'],['right','Rotate right'],
        ['tilt','Tilt'],['2D','2D'],['3D','3D'],['close','Close-up'],['network','Network'],
        ['fullscreen',fullscreen?'Exit fullscreen':'Fullscreen']].map(([action,label])=><button key={action} title={label} onClick={()=>camera(action)}>{label}</button>)}
    </div>
    {results.length>0&&<div className="map-search-results">{results.map(p=><button key={p.place_id} onClick={()=>selectPlace(p)}>{p.display_name}</button>)}</div>}
    <div ref={container} className="geographic-canvas" style={{height:460,width:'100%',background:'#e1e7eb'}}/>
    <div className="hint" style={{padding:'0 10px 8px',display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}>
      <b style={{color:'#16834b'}}>● LIVE TRAFFIC</b><span>Simulated · Updated T + {time}s</span>
      <span>© OpenStreetMap contributors</span>{notice&&<span>{notice}</span>}
    </div>
    {area&&selectedTraffic&&<div className="city-traffic-card">
      <button className="city-card-close" aria-label="Close traffic details" onClick={()=>setArea(null)}>×</button>
      <b>{area.name}</b><small>{area.road} · {area.name==='Kommadi'?'Detailed junction simulation':'Regional simulation'}</small>
      <div className="city-card-level"><i style={{background:COLORS[selectedTraffic.level]}}/>{selectedTraffic.level} · {selectedTraffic.score}/100</div>
      <div className="city-card-stats"><span>Density <b>{selectedTraffic.density}%</b></span>
        <span>Queue <b>{selectedTraffic.queue} vehicles</b></span><span>Average wait <b>{selectedTraffic.wait}s</b></span>
        {selectedTraffic.speed!=null&&<span>Speed <b>{(selectedTraffic.speed*3.6).toFixed(1)} km/h</b></span>}
        <span>{area.segment!=null?'Flow':'Arrivals'} <b>{selectedTraffic.arrival}/min</b></span></div>
      {selectedTraffic.signal&&<small>Signal · {selectedTraffic.signal}</small>}
      {selectedTraffic.laneRestriction&&<small>Lane restriction active</small>}
    </div>}
  </div>
}

