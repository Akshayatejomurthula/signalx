import React, {useEffect, useRef, useState} from 'react'
import UrbanScene from './UrbanScene'

const centers=[215,565], cy=185, directions=['N','S','E','W']
const outs={N:{straight:'S',left:'E',right:'W'},S:{straight:'N',left:'W',right:'E'},E:{straight:'W',left:'S',right:'N'},W:{straight:'E',left:'N',right:'S'}}
const project=(x,y,z=0)=>[275+.78*x-.72*y,75+.38*x+.42*y-z]
const pts=a=>a.map(p=>p.join(',')).join(' ')
const polygon=(a,fill,{key,...extra}={})=><polygon key={key} points={pts(a)} fill={fill} {...extra}/>
const boxPoints=(x,y,w,h,z=0)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([a,b])=>project(a,b,z))
function approach(x,d,dist=53,o=7){
  return d==='N'?[x+o,cy-dist]:d==='S'?[x-o,cy+dist]:d==='E'?[x+dist,cy+o]:[x-dist,cy-o]
}
function exit(x,d,o){
  return d==='N'?[x-o,cy-53]:d==='S'?[x+o,cy+53]:d==='E'?[x+53,cy-o]:[x-53,cy+o]
}
function curve(x,d,turn,p,lane=0){
  const o=7+12*lane, a=approach(x,d,53,o), b=exit(x,outs[d][turn],o)
  const c=turn==='left'?[x,cy]:[(a[0]+b[0])/2,(a[1]+b[1])/2], u=1-p
  return [u*u*a[0]+2*u*p*c[0]+p*p*b[0],u*u*a[1]+2*u*p*c[1]+p*p*b[1],
    Math.atan2(u*(c[1]-a[1])+p*(b[1]-c[1]),u*(c[0]-a[0])+p*(b[0]-c[0]))]
}
const Building=React.memo(function Building({x,y,w,h,z,index,flat=false}){
  const base=boxPoints(x,y,w,h), roof=boxPoints(x,y,w,h,z)
  if(flat)return polygon(base,'#82929a',{stroke:'#5d707a',strokeWidth:1.5})
  const face=(a,b)=>[base[a],base[b],roof[b],roof[a]]
  const windows=[]
  for(let floor=1;floor<=Math.floor(z/10);floor++){
    const level=floor*9
    if(level+4>z) continue
    for(let k=0;k<Math.floor(w/13);k++){
      const xx=x+5+k*13
      windows.push(polygon([project(xx,y+h,level),project(xx+7,y+h,level),project(xx+7,y+h,level+4),project(xx,y+h,level+4)],(k+floor+index)%4===0?'#e9c58c':'#7e9aaa',{key:'a'+floor+'-'+k,opacity:.85}))
    }
    for(let k=0;k<Math.floor(h/13);k++){
      const yy=y+5+k*13
      windows.push(polygon([project(x+w,yy,level),project(x+w,yy+7,level),project(x+w,yy+7,level+4),project(x+w,yy,level+4)],(k+floor)%4===0?'#c5b596':'#668293',{key:'b'+floor+'-'+k}))
    }
  }
  return <g>
    {polygon(boxPoints(x-4,y-4,w+12,h+12),'#101b22',{opacity:.35})}
    {polygon(face(1,2),'#596571')}{polygon(face(2,3),['#77828a','#81868a','#697b85'][index%3])}
    {windows}
    {polygon(roof,'#a0a8ad',{stroke:'#53616c',strokeWidth:1.5})}
    {polygon(boxPoints(x+4,y+4,w-8,h-8,z+.5),'#687780')}
    {polygon(boxPoints(x+9,y+8,w*.35,h*.27,z+2),'#8e999e',{stroke:'#52616a',strokeWidth:1})}
    {polygon(boxPoints(x+w*.56,y+h*.45,w*.22,h*.25,z+2),'#a5adb0')}
  </g>
})
function Tree({x,y}){
  const [sx,sy]=project(x,y), r=7
  return <g>
    <ellipse cx={sx+3} cy={sy+1} rx="11" ry="4" fill="#182b25" opacity=".36"/>
    <path d={`M${sx} ${sy}v-13`} stroke="#735d45" strokeWidth="2.5"/>
    <ellipse cx={sx} cy={sy-15} rx={r+2} ry={r+3} fill="#3e7053"/>
    <ellipse cx={sx-3} cy={sy-18} rx="6" ry="7" fill="#65956c"/>
    <circle cx={sx+3} cy={sy-15} r="5" fill="#527e58"/>
  </g>
}
function Car({x,y,angle=0,kind='car',emergency=false}){
  const length=kind==='bus'?24:kind==='truck'?22:kind==='bike'?8:15
  const width=kind==='bike'?3.5:kind==='bus'||kind==='truck'?8:7
  const z=kind==='bus'||kind==='truck'?8:kind==='bike'?3:5
  const color={car:['#608db9','#b5bdc4','#e4e1d9','#526f83','#c28c61'][Math.abs(Math.floor(x*3+y))%5],bus:'#d5a453',truck:'#aab7bf',bike:'#77b7a2',ambulance:'#e7edf0'}[kind]||'#84a0b5'
  const cos=Math.cos(angle), sin=Math.sin(angle)
  const local=(a,b,zz)=>project(x+a*cos-b*sin,y+a*sin+b*cos,zz)
  const rect=(l,r,b,t,zz)=>[local(l,b,zz),local(r,b,zz),local(r,t,zz),local(l,t,zz)]
  const bottom=rect(-length/2,length/2,-width/2,width/2,0), top=rect(-length/2,length/2,-width/2,width/2,z)
  return <g data-vehicle-kind={kind}>
    {polygon(rect(-length/2-2,length/2+2,-width/2-1,width/2+2,0),'#101820',{opacity:.42})}
    {polygon([bottom[1],bottom[2],top[2],top[1]],'#46525a')}
    {polygon([bottom[2],bottom[3],top[3],top[2]],color,{stroke:'#45535c',strokeWidth:.6})}
    {polygon(top,color,{stroke:'#52616a',strokeWidth:.5})}
    {kind!=='bike'&&<>
      {polygon(rect(-length*.27,length*.22,-width*.40,width*.40,z+2.2),'#344e61')}
      {polygon(rect(-length*.21,length*.10,-width*.33,width*.33,z+2.6),color)}
    </>}
    {emergency&&polygon(rect(-2,2,-width*.5,width*.5,z+3),'#e24d55')}
    {kind==='bus'&&[-.32,-.10,.12].map(k=>polygon(rect(length*k,length*k+2,-width*.42,width*.42,z+2.8),'#7195a8',{key:k}))}
  </g>
}
function Light({x,y,active}){
  const [a,b]=project(x,y), color=active==='green'?'#5ee6a3':active==='yellow'?'#ffd16a':'#f26b6b'
  return <g><path d={`M${a} ${b}v-21`} stroke="#37434a" strokeWidth="2.3"/>
    <rect x={a-4} y={b-27} width="8" height="13" rx="2" fill="#263137" stroke="#829098" strokeWidth=".7"/>
    <circle cx={a} cy={b-20} r="2.7" fill={color}/>
  </g>
}
function Pedestrian({x,y,angle=0,step=0,person=0}){
  const [a,b]=project(x,y), stride=Math.sin(step)*2.4
  const shirt=['#b75a43','#587c9d','#c3a56d','#739475','#806a96'][person%5]
  return <g transform={`translate(${a} ${b})`}>
    <ellipse cx="1" cy="0" rx="3.5" ry="1.6" fill="#17242b" opacity=".35"/>
    <path d={`M0 -6L${stride} 0 M0 -6L${-stride} 0`} stroke="#344452" strokeWidth="1.8" strokeLinecap="round"/>
    <path d={`M-2 -11L${-3-stride*.5} -6 M2 -11L${3+stride*.5} -6`} stroke="#bd9576" strokeWidth="1.4" strokeLinecap="round"/>
    <path d="M-2 -12Q0 -14 2 -12L2.5 -6H-2.5Z" fill={shirt}/>
    <circle cy="-15" r="2.7" fill="#c89e7d"/><path d="M-2.6 -15q0-5 5-2l.3 2q-2-2-5 0" fill="#34302c"/>
  </g>
}
function Camera({children,selected}){
  const [camera,setCamera]=useState({x:0,y:0,zoom:1,rotation:0,tilt:1})
  const [view,setView]=useState('3D'), [dragging,setDragging]=useState(false), [full,setFull]=useState(false)
  const area=useRef(null), pointers=useRef(new Map()), moved=useRef(false), gesture=useRef(null)
  const reset=()=>{setCamera({x:0,y:0,zoom:1,rotation:0,tilt:1});setView('3D')}
  const zoomBy=(factor)=>setCamera(c=>({...c,zoom:Math.min(4,Math.max(.75,c.zoom*factor))}))
  const focus=()=>{
    if(view==='3D'){
      setCamera({x:0,y:0,zoom:2.2,rotation:0,tilt:1,focus:selected})
      return
    }
    const [x,y]=view==='2D'?[60+.95*centers[selected],100+.95*cy]:project(centers[selected],cy)
    setCamera({x:(450-x)*2.2,y:(275-y)*2.2,zoom:2.2,rotation:0,tilt:1})
  }
  useEffect(()=>{
    const el=area.current
    const wheel=e=>{e.preventDefault(); if(e.ctrlKey||Math.abs(e.deltaY)>Math.abs(e.deltaX)*2) zoomBy(Math.exp(-e.deltaY*.002)); else setCamera(c=>({...c,x:c.x-e.deltaX,y:c.y-e.deltaY}))}
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[])
  useEffect(()=>{
    const change=()=>setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange',change)
    return ()=>document.removeEventListener('fullscreenchange',change)
  },[])
  function down(e){
    if(e.target.closest('[data-junction]')) return
    pointers.current.set(e.pointerId,[e.clientX,e.clientY])
    e.currentTarget.setPointerCapture(e.pointerId)
    moved.current=false;setDragging(true)
    gesture.current={button:e.button}
  }
  function move(e){
    const old=pointers.current.get(e.pointerId)
    if(!old)return
    const prev=[...pointers.current.values()]
    pointers.current.set(e.pointerId,[e.clientX,e.clientY])
    const next=[...pointers.current.values()], scale=900/(area.current?.clientWidth||900)
    if(Math.abs(e.clientX-old[0])+Math.abs(e.clientY-old[1])>1)moved.current=true
    if(next.length===2){
      const distance=p=>Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1])
      const angle=p=>Math.atan2(p[1][1]-p[0][1],p[1][0]-p[0][0])*180/Math.PI
      const ratio=distance(next)/Math.max(1,distance(prev)), delta=angle(next)-angle(prev)
      setCamera(c=>({...c,zoom:Math.min(4,Math.max(.75,c.zoom*ratio)),rotation:c.rotation+delta}))
    }else if(gesture.current?.button===2){
      setCamera(c=>({...c,rotation:c.rotation+(e.clientX-old[0])*.4,tilt:Math.min(1.3,Math.max(.65,c.tilt+(e.clientY-old[1])*.003))}))
    }else setCamera(c=>({...c,x:c.x+(e.clientX-old[0])*scale,y:c.y+(e.clientY-old[1])*scale}))
  }
  function up(e){pointers.current.delete(e.pointerId);if(!pointers.current.size){setDragging(false);gesture.current=null}}
  return <div className="city-camera">
    <div className="camera-tools" aria-label="Map camera controls">
      <button onClick={()=>zoomBy(1.25)} title="Zoom in">+</button><button onClick={()=>zoomBy(.8)} title="Zoom out">−</button>
      <button onClick={reset}>Reset</button>
      <button onClick={()=>setCamera(c=>({...c,rotation:c.rotation-15}))} title="Rotate left">↶</button>
      <button onClick={()=>setCamera(c=>({...c,rotation:c.rotation+15}))} title="Rotate right">↷</button>
      <button onClick={()=>setCamera(c=>({...c,tilt:c.tilt>=1? .8:1.2}))}>Tilt</button>
      {['2D','3D'].map(v=><button className={view===v?'camera-active':''} key={v} onClick={()=>{setView(v);setCamera(c=>({...c,rotation:0,tilt:1}))}}>{v}</button>)}
      <button onClick={focus}>Close-up</button><button onClick={reset}>Network</button>
      <button onClick={()=>full?document.exitFullscreen?.():area.current?.parentElement?.requestFullscreen?.()}>{full?'Exit fullscreen':'Fullscreen'}</button>
    </div>
    <div ref={area} className={'city-interaction '+(dragging?'dragging':'')} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={e=>e.preventDefault()}
      onDoubleClick={e=>{if(!e.target.closest('[data-junction]'))zoomBy(1.5)}}>
      {children({camera,view})}
    </div>
  </div>
}
export default function CityScene({nodes,transit=[],time=0,fraction=0,heat,selected,onSelect}){
  const models=[]
  const motion=useRef({time,previous:new Map(),targets:new Map()})
  if(motion.current.time!==time){
    motion.current={time,previous:motion.current.targets,targets:new Map()}
  }
  const buildings=[
    [17,12,103,83,38],[292,12,108,83,48],[647,12,111,83,34],
    [17,270,103,78,33],[292,270,108,78,39],[647,270,111,78,29],
    [-175,12,115,83,35],[-175,270,115,78,42],[820,12,110,83,43],[820,270,110,78,34],
    [17,-170,103,105,39],[292,-170,108,105,45],[647,-170,111,105,36],
    [17,420,103,105,36],[292,420,108,105,42],[647,420,111,105,32]
  ]
  const objects=buildings.map(([x,y,w,h,z],i)=>({key:'b'+i,depth:project(x+w,y+h)[1],view:<Building x={x} y={y} w={w} h={h} z={z} index={i}/>}))
  for(const [i,x] of [8,135,278,415,635,772].entries()){
    for(const y of [105,257]){
      objects.push({key:'tree'+i+'-'+y,depth:project(x,y)[1],view:<Tree x={x} y={y}/>})
    }
  }
  centers.forEach((x,i)=>{
    const n=nodes?.[i]
    directions.forEach(d=>{
      const lanes=Math.max(1,n?.lanes[d]||1), counts=[0,0,0]
      ;(n?.vehicles[d]||[]).forEach(v=>{
        const lane=lanes===1||v.turn==='left'?0:1+(counts[1]+counts[2])%(lanes-1)
        const row=counts[lane]++, target=approach(x,d,56+row*23,7+lane*12)
        const key='v'+v.id+'-'+i, previous=motion.current.previous.get(key)
        motion.current.targets.set(key,target)
        const [a,b]=previous?target.map((n,k)=>previous[k]+(n-previous[k])*fraction):target
        const angle={N:Math.PI/2,S:-Math.PI/2,E:Math.PI,W:0}[d]
        models.push({id:key,x:a,y:b,angle,kind:v.kind,emergency:v.emergency})
        objects.push({key,depth:project(a,b)[1],view:<Car x={a} y={b} angle={angle} kind={v.kind} emergency={v.emergency}/>})
      })
    })
    ;(n?.crossing||[]).forEach(v=>{
      const [a,b,angle]=curve(x,v.direction,v.turn,Math.min(.999,v.progress+fraction/3),v.lane)
      models.push({id:'c'+v.id,x:a,y:b,angle,kind:v.kind,emergency:v.emergency})
      objects.push({key:'c'+v.id,depth:project(a,b)[1],view:<Car x={a} y={b} angle={angle} kind={v.kind} emergency={v.emergency}/>})
    })
    for(const [dx,dy,g] of [[-47,-47,0],[47,47,0],[-47,47,1],[47,-47,1]]){
      const active=(g===0?(n?.phase===0||n?.phase===2):(n?.phase===1||n?.phase===3))?n?.stage:'red'
      objects.push({key:'l'+i+dx+dy,depth:project(x+dx,cy+dy)[1],view:<Light x={x+dx} y={cy+dy} active={active}/>})
    }
  })
  transit.forEach(v=>{
    const p=Math.min(1,v.progress+fraction/8)
    if(p<3/8)return
    const east=v.direction==='W', a=east?centers[0]+53:centers[1]-53, b=east?centers[1]-53:centers[0]+53
    const x=a+(b-a)*(p-3/8)/(5/8), y=cy+(east?-7:7)
    models.push({id:'t'+v.id,x,y,angle:east?0:Math.PI,kind:v.kind,emergency:v.emergency})
    objects.push({key:'t'+v.id,depth:project(x,y)[1],view:<Car x={x} y={y} angle={east?0:Math.PI} kind={v.kind} emergency={v.emergency}/>})
  })
  objects.sort((a,b)=>a.depth-b.depth)
  for(let i=0;i<centers.length;i++){
    const x=centers[i], n=nodes?.[i]
    for(let k=0;k<6;k++){
      const px=x+(k%2?53:-53), py=cy+(k<3?-105:55)+(time*1.5+fraction*1.5+k*13)%49
      objects.push({key:'ped'+i+'-'+k,depth:project(px,py)[1],view:<Pedestrian x={px} y={py} step={(time+fraction)*5+k} person={k}/>})
    }
    if(n?.stage==='green' && n.phase<2 && n.elapsed+fraction<n.walkSeconds){
      const progress=(n.elapsed+fraction)/n.walkSeconds
      for(let side=0;side<2;side++) for(let k=0;k<2;k++){
      const p=Math.min(1,Math.max(0,progress))
        const a=n.phase===0?x+(side?47:-47):x+(side?-25:25)
        const b=n.phase===0?cy-39+78*p:cy+(side?47:-47)
        const xx=n.phase===0?a:x-39+78*p
        objects.push({key:'crossped'+i+side+k,depth:project(xx,b)[1],view:<Pedestrian x={xx} y={b} step={(time+fraction)*5+k} person={k+side}/>})
      }
    }
  }
  objects.sort((a,b)=>a.depth-b.depth)
  return <Camera selected={selected}>{({camera,view})=>view==='3D'?<UrbanScene camera={camera} buildings={buildings} centers={centers} vehicles={models} nodes={nodes} time={time+fraction} heat={heat} selected={selected} onSelect={onSelect}/>:<div className="map-wrap city-map"><svg viewBox="0 0 900 550" role="img" aria-label="Interactive live city traffic simulation">
    <defs>
      <pattern id="asphalt" width="13" height="11" patternUnits="userSpaceOnUse"><rect width="13" height="11" fill="#414b53"/><circle cx="3" cy="4" r=".7" fill="#53606a"/><circle cx="10" cy="9" r=".6" fill="#333d45"/></pattern>
      <pattern id="paving" width="18" height="18" patternUnits="userSpaceOnUse"><rect width="18" height="18" fill="#9ba3a4"/><path d="M0 0H18V18" fill="none" stroke="#858f91" strokeWidth="1"/></pattern>
      <linearGradient id="city-bg" x2="0" y2="1"><stop stopColor="#283c4a"/><stop offset="1" stopColor="#172a36"/></linearGradient>
    </defs>
    <rect width="900" height="550" fill="url(#city-bg)"/>
    <g transform={`translate(${450+camera.x} ${275+camera.y}) rotate(${camera.rotation}) scale(${camera.zoom} ${camera.zoom*camera.tilt}) translate(-450 -275)`}>
    <g transform={view==='2D'?'matrix(.6637 -.6004 1.1377 1.2325 -208.2 172.7)':undefined}>
    <g transform="matrix(.78 .38 -.72 .42 275 75)">
      <rect x="-800" y="-800" width="2400" height="2000" fill="#71817c"/>
      {[[-200,-200,145,135],[-5,-200,173,135],[262,-200,256,135],[612,-200,173,135],[795,-5,150,135],[-200,-5,145,135],[-5,-5,173,135],[262,-5,256,135],[612,-5,173,135],[-200,240,145,130],[-5,240,173,130],[262,240,256,130],[612,240,173,130],[795,240,150,130],[-5,390,173,155],[262,390,256,155],[612,390,173,155]].map(([x,y,w,h],i)=><rect key={i} x={x} y={y} width={w} height={h} rx="8" fill="url(#paving)" stroke="#c4c9c6" strokeWidth="2"/>)}
      <rect x="-800" y="144" width="2400" height="82" fill="url(#asphalt)"/>
      {centers.map(x=><rect key={x} x={x-41} y="-800" width="82" height="2000" fill="url(#asphalt)"/>)}
      {[[-800,162],[268,512],[618,1600]].map(([a,b],i)=><g key={i}>
        <path d={`M${a} 182H${b} M${a} 188H${b}`} stroke="#dfbc65" strokeWidth="1.5"/>
        <path d={`M${a} 165H${b} M${a} 205H${b}`} stroke="#d0d5d5" strokeWidth="1.5" strokeDasharray="10 8"/>
      </g>)}
      {centers.map(x=><g key={x}>
        <path d={`M${x-3} -800V132 M${x+3} -800V132 M${x-3} 238V1200 M${x+3} 238V1200`} stroke="#dfbc65" strokeWidth="1.5"/>
        <path d={`M${x-20} -800V132 M${x+20} -800V132 M${x-20} 238V1200 M${x+20} 238V1200`} stroke="#d0d5d5" strokeWidth="1.5" strokeDasharray="10 8"/>
        {Array.from({length:9},(_,k)=><g key={k} fill="#d8ddda">
          <rect x={x-38+k*9} y="132" width="5" height="10"/><rect x={x-38+k*9} y="228" width="5" height="10"/>
          <rect x={x-53} y={147+k*9} width="10" height="5"/><rect x={x+43} y={147+k*9} width="10" height="5"/>
        </g>)}
        <path d={`M${x-40} 128H${x} M${x} 242H${x+40} M${x-57} 185V225 M${x+57} 145V185`} stroke="#e6e8e2" strokeWidth="3"/>
        {directions.map(d=>{
          const [a,b]=approach(x,d,112,19), angle={N:90,S:-90,E:180,W:0}[d]
          return <g key={d} transform={`translate(${a} ${b}) rotate(${angle})`} fill="#d6dcd9" opacity=".8">
            <path d="M-7 -1.5H2V-5L9 0 2 5V1.5H-7Z"/>
          </g>
        })}
        {heat&&directions.map(d=>{
          const density=nodes?.[centers.indexOf(x)]?.density[d]||0, p=approach(x,d,82)
          const fill=density>=80?'#ef4444':density>=50?'#f97316':density>=25?'#eab308':'#22c55e'
          return <rect key={d} x={p[0]-17} y={p[1]-17} width="34" height="34" rx="5" fill={fill} opacity=".18"/>
        })}
      </g>)}
    </g>
    {objects.map(o=><React.Fragment key={o.key}>{view==='2D'&&o.key.startsWith('b')?React.cloneElement(o.view,{flat:true}):o.view}</React.Fragment>)}
    {centers.map((x,i)=>{
      const [sx,sy]=project(x,cy,12)
      return <g key={x} data-junction="true" onClick={()=>onSelect(i)} style={{cursor:'pointer'}} role="button" tabIndex="0" aria-label={`Select junction ${i+1}`} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')onSelect(i)}}>
        <rect x={sx-48} y={sy-12} width="96" height="21" rx="10" fill={selected===i?'#2563eb':'#253c50'} stroke="#92adbf"/>
        <text x={sx} y={sy+2} textAnchor="middle" fontSize="10" fontWeight="700" fill="white">JUNCTION 0{i+1}</text>
      </g>
    })}
    </g></g>
    <g transform="translate(850 28)" fill="#d1e0e9"><path d="M0 20L7 1l7 19-7-5z"/><text x="7" y="-4" fontSize="10" textAnchor="middle">N</text></g>
  </svg></div>}</Camera>
}
