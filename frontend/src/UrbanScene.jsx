import React, {useEffect, useRef, useState} from 'react'
import * as THREE from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

const dirs=['N','S','E','W']
function random(seed=1){
  let s=seed>>>0
  return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296}
}
function texture(type){
  const canvas=document.createElement('canvas'), size=512
  canvas.width=canvas.height=size
  const ctx=canvas.getContext('2d'), r=random(type==='road'?21:72)
  if(type==='leaf'){
    ctx.fillStyle='#b0b0b0';ctx.fillRect(0,0,size,size)
    for(let i=0;i<18000;i++){
      const v=100+Math.floor(r()*146)
      ctx.fillStyle='rgb('+v+','+v+','+v+')';ctx.beginPath()
      ctx.ellipse(r()*size,r()*size,1+r()*4,1+r()*2,r()*Math.PI,0,Math.PI*2);ctx.fill()
    }
  } else if(type==='facade'){
    ctx.fillStyle='#87939b';ctx.fillRect(0,0,size,size)
    for(let y=0;y<size;y+=64) for(let x=0;x<size;x+=64){
      const shade=55+Math.floor(r()*37)
      ctx.fillStyle='rgb('+shade+','+(shade+15)+','+(shade+23)+')'
      ctx.fillRect(x+6,y+9,52,43)
      const g=ctx.createLinearGradient(x,y+9,x+50,y+52)
      g.addColorStop(0,'rgba(169,196,209,.52)');g.addColorStop(.48,'rgba(91,124,142,.12)');g.addColorStop(1,'rgba(24,38,49,.55)')
      ctx.fillStyle=g;ctx.fillRect(x+7,y+10,50,41)
      ctx.fillStyle='#a7afb0';ctx.fillRect(x+30,y+9,2,43);ctx.fillRect(x,y+56,64,4)
      ctx.fillStyle='rgba(35,45,53,.35)';ctx.fillRect(x,y+60,64,3)
    }
  } else {
    const road=type==='road', base=road?75:155
    const img=ctx.createImageData(size,size)
    for(let i=0;i<img.data.length;i+=4){
      const n=(r()-.5)*(road?29:19), b=base+n
      img.data[i]=b;img.data[i+1]=b+(road?4:2);img.data[i+2]=b+(road?7:0);img.data[i+3]=255
    }
    ctx.putImageData(img,0,0)
    if(!road){
      ctx.strokeStyle='rgba(65,72,72,.3)';ctx.lineWidth=2
      for(let n=0;n<=size;n+=64){ctx.beginPath();ctx.moveTo(n,0);ctx.lineTo(n,size);ctx.moveTo(0,n);ctx.lineTo(size,n);ctx.stroke()}
    }else{
      for(let i=0;i<30;i++){
        ctx.fillStyle='rgba(35,40,43,.055)';ctx.beginPath()
        ctx.ellipse(r()*size,r()*size,4+r()*23,2+r()*8,r()*6,0,Math.PI*2);ctx.fill()
      }
    }
  }
  const t=new THREE.CanvasTexture(canvas)
  t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4
  return t
}
function createWorld(buildings,centers){
  const scene=new THREE.Scene(), r=random(189)
  scene.background=new THREE.Color('#b2c7d4')
  scene.add(new THREE.HemisphereLight('#d8eaff','#777368',2.1))
  const sun=new THREE.DirectionalLight('#fff0d7',2.5)
  sun.position.set(70,650,-220);sun.castShadow=true
  sun.target.position.set(385,0,185);scene.add(sun.target)
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-640,right:640,top:540,bottom:-540,near:10,far:1700})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias=-.0004;sun.shadow.normalBias=.6;scene.add(sun)
  const road=texture('road'), pave=texture('pave'), facade=texture('facade')
  const mats={}
  const material=(color,opts={})=>{
    const key=color+JSON.stringify(opts)
    return mats[key]??(mats[key]=new THREE.MeshStandardMaterial({color,...opts}))
  }
  function mesh(geo,mat,x,y,z,shadow=false){
    const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=shadow;m.receiveShadow=true;scene.add(m);return m
  }
  function box(x,z,w,d,h,y,mat,shadow=false){
    return mesh(new THREE.BoxGeometry(w,h,d),mat,x+w/2,y+h/2,z+d/2,shadow)
  }
  function ground(x,z,w,d,y,tex,repeat){
    const t=tex.clone();t.repeat.set(w/repeat,d/repeat);t.needsUpdate=true
    return mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshStandardMaterial({map:t,roughness:1}),x+w/2,y,z+d/2).rotation.x=-Math.PI/2
  }
  box(-850,-850,2600,2100,2,-4,material('#777f68'))
  const blocks=[[-200,-200,145,335],[-5,-200,173,335],[262,-200,256,335],[612,-200,173,335],[795,-5,150,140],[-200,240,145,130],[-5,240,173,130],[262,240,256,130],[612,240,173,130],[795,240,150,130],[-5,390,173,155],[262,390,256,155],[612,390,173,155]]
  blocks.forEach(([x,z,w,d])=>{
    box(x-2,z-2,w+4,d+4,1.2,-1,material('#b7b6a9'))
    ground(x,z,w,d,.25,pave,64)
  })
  ground(-850,144,2600,82,.08,road,105)
  centers.forEach(x=>ground(x-41,-850,82,2100,.12,road,105))
  const white=material('#e1ddd0'), yellow=material('#d4b264')
  function stripe(x,z,w,d,mat=white){box(x,z,w,d,.08,.22,mat)}
  ;[[-850,162],[268,512],[618,1750]].forEach(([a,b])=>{
    for(const z of [182,188])stripe(a,z,b-a,1.3,yellow)
    for(const z of [165,205])for(let x=a;x<b;x+=24)stripe(x,z,12,1.2)
  })
  centers.forEach(x=>{
    for(const [a,b] of [[-850,132],[238,1250]]){
      for(const dx of [-3,3])stripe(x+dx,a,1.3,b-a,yellow)
      for(const dx of [-20,20])for(let z=a;z<b;z+=24)stripe(x+dx,z,1.2,12)
    }
    for(let k=0;k<12;k++){
      stripe(x-39+k*6.7,132,3.6,10);stripe(x-39+k*6.7,228,3.6,10)
      stripe(x-53,146+k*6.5,10,3.6);stripe(x+43,146+k*6.5,10,3.6)
    }
    stripe(x-40,128,40,2);stripe(x,240,40,2)
    stripe(x-57,185,2,40);stripe(x+55,145,2,40)
  })
  const roof=material('#747b7d'), trim=material('#a3a4a1'), dark=material('#535e64')
  buildings.forEach(([x,z,w,d,h],i)=>{
    const height=h*(1.15+r()*1.15), f=facade.clone()
    f.repeat.set(Math.max(1,Math.round(w/32)),Math.max(1,Math.round(height/32)));f.needsUpdate=true
    const side=new THREE.MeshStandardMaterial({map:f,roughness:.73,color:['#d6d2c9','#b6c1c8','#d0c0b3'][i%3]})
    const geo=new THREE.BoxGeometry(w,height,d)
    const m=mesh(geo,[side,side,roof,roof,side,side],x+w/2,height/2+.5,z+d/2,true)
    box(x-1,z-1,w+2,d+2,1.3,height,trim)
    box(x+2,z+2,w-4,d-4,.5,height+1.3,roof)
    box(x+w*.13,z+d*.17,w*.32,d*.25,3,height+1.8,dark,true)
    box(x+w*.63,z+d*.57,w*.17,d*.18,2,height+1.8,trim,true)
    for(let k=0;k<3;k++)box(x+w*.15+k*5,z+d*.2,2,d*.17,.5,height+4.9,trim)
    m.receiveShadow=true
  })
  // Dense, irregular canopies give the streets a planted, shaded edge.
  const leafGeo=new THREE.IcosahedronGeometry(1,1), leaves=[]
  const bark=material('#685744')
  for(const x of [7,135,278,415,635,772]){
    for(const z of [105,256]){
      const tx=x+(r()-.5)*8,tz=z+(r()-.5)*5, height=10+r()*5
      mesh(new THREE.CylinderGeometry(.7,1.2,height,6),bark,tx,height/2,tz,true)
      for(let k=0;k<25;k++){
        const a=r()*Math.PI*2, rad=Math.sqrt(r())*7
        leaves.push({x:tx+Math.cos(a)*rad,z:tz+Math.sin(a)*rad,y:height+3+r()*5-rad*.2,s:2.2+r()*2.8,c:['#466a36','#5d7940','#71854b','#395a34','#849653'][Math.floor(r()*5)]})
      }
    }
  }
  const foliage=new THREE.InstancedMesh(leafGeo,new THREE.MeshStandardMaterial({color:'#ffffff',map:texture('leaf'),roughness:1}),leaves.length), dummy=new THREE.Object3D()
  leaves.forEach((l,i)=>{dummy.position.set(l.x,l.y,l.z);dummy.scale.set(l.s,l.s*.8,l.s);dummy.rotation.set(r(),r(),r());dummy.updateMatrix();foliage.setMatrixAt(i,dummy.matrix);foliage.setColorAt(i,new THREE.Color(l.c))})
  foliage.castShadow=true;foliage.receiveShadow=true;scene.add(foliage)
  const pole=material('#656d70'), fixture=material('#a7abaa')
  for(const x of [60,315,455,675])for(const z of [135,235]){
    mesh(new THREE.CylinderGeometry(.45,.7,15,7),pole,x,7.5,z,true)
    box(x-.4,z-3, .8,6,.65,14.7,pole)
    box(x-1.1,z-4,2.2,3,.8,14.6,fixture)
  }
  // Batch static road markings and building details by material.
  const groups=new Map()
  for(const item of [...scene.children]){
    if(!item.isMesh||item.geometry.type!=='BoxGeometry'||Array.isArray(item.material))continue
    const key=item.material.uuid+':'+item.castShadow
    if(!groups.has(key))groups.set(key,{material:item.material,shadow:item.castShadow,items:[]})
    groups.get(key).items.push(item)
  }
  for(const group of groups.values()){
    if(group.items.length<2)continue
    const geometries=group.items.map(item=>{
      item.updateMatrix()
      return item.geometry.clone().applyMatrix4(item.matrix)
    })
    const merged=mergeGeometries(geometries)
    geometries.forEach(g=>g.dispose())
    if(!merged)continue
    group.items.forEach(item=>{scene.remove(item);item.geometry.dispose()})
    const combined=new THREE.Mesh(merged,group.material)
    combined.castShadow=group.shadow;combined.receiveShadow=true;scene.add(combined)
  }
  const lights=[], heatSpots=[]
  centers.forEach((x,i)=>{
    dirs.forEach(d=>{
      const pos=d==='N'?[x+7,103]:d==='S'?[x-7,267]:d==='E'?[x+82,192]:[x-82,178]
      const mat=new THREE.MeshBasicMaterial({transparent:true,opacity:.19,depthWrite:false})
      const spot=mesh(new THREE.PlaneGeometry(d==='N'||d==='S'?30:52,d==='N'||d==='S'?52:30),mat,pos[0],.4,pos[1])
      spot.rotation.x=-Math.PI/2
      heatSpots.push({spot,i,d})
    })
    ;[[-47,-47,0],[47,47,0],[-47,47,1],[47,-47,1]].forEach(([dx,dz,g])=>{
      const xx=x+dx,zz=185+dz
      mesh(new THREE.CylinderGeometry(.65,.9,13,8),dark,xx,6.5,zz,true)
      box(xx-2,zz-2,4,4,7,11,material('#252c2e'),true)
      const bulb=mesh(new THREE.SphereGeometry(1.35,10,8),new THREE.MeshBasicMaterial({color:'#ed5045'}),xx,15,zz+2.1)
      lights.push({bulb,i,g})
    })
  })
  return {scene,lights,heatSpots,dispose(){
    const textures=new Set(), materials=new Set()
    scene.traverse(o=>{o.geometry?.dispose();for(const m of (Array.isArray(o.material)?o.material:[o.material]))if(m){materials.add(m);if(m.map)textures.add(m.map)}})
    materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());road.dispose();pave.dispose();facade.dispose()
  }}
}
function pedestrianBatch(scene){
  const capacity=80, dummy=new THREE.Object3D()
  const make=(geo,color)=>{const m=new THREE.InstancedMesh(geo,new THREE.MeshStandardMaterial({color}),capacity);m.frustumCulled=false;m.count=0;scene.add(m);return m}
  const torso=make(new THREE.CylinderGeometry(.75,.9,2.1,7),'#ffffff')
  const head=make(new THREE.SphereGeometry(.64,8,6),'#c39a79')
  const legs=make(new THREE.CylinderGeometry(.26,.3,1.8,6),'#35475a')
  const colors=['#597d98','#9b604c','#d3b887','#6b805d','#766881'].map(c=>new THREE.Color(c))
  const parts=[torso,head,legs]
  function put(m,i,x,y,z,tilt=0,color=null){
    dummy.position.set(x,y,z);dummy.rotation.set(tilt,0,0);dummy.scale.set(1,1,1);dummy.updateMatrix()
    m.setMatrixAt(i,dummy.matrix);if(color)m.setColorAt(i,color)
  }
  return {update(centers,nodes,t){
    let n=0
    function person(x,z,k){
      if(n>=capacity)return
      const step=Math.sin(t*5+k)*.42
      put(torso,n,x,2.75,z,0,colors[k%colors.length]);put(head,n,x,4.25,z)
      put(legs,n*2,x-.35,1,z,step);put(legs,n*2+1,x+.35,1,z,-step);n++
    }
    centers.forEach((x,i)=>{
      for(let k=0;k<8;k++){
        const xx=x+(k%2?55:-55),zz=185+(k<4?-100:55)+((t*1.5+k*11)%40)
        person(xx,zz,k+i*8)
      }
      const node=nodes?.[i]
      if(node?.stage==='green'&&node.phase<2&&node.elapsed+(t%1)<node.walkSeconds){
        const p=Math.min(1,(node.elapsed+t%1)/Math.max(1,node.walkSeconds))
        for(let side=0;side<2;side++)for(let k=0;k<2;k++){
          if(node.phase===0)person(x+(side?47:-47),146+78*p+k*3,k+side)
          else person(x-39+78*p+k*3,185+(side?47:-47),k+side)
        }
      }
    })
    torso.count=head.count=n;legs.count=n*2
    parts.forEach(m=>{m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true})
  },dispose(){parts.forEach(m=>{m.geometry.dispose();m.material.dispose()})}}
}
function vehicleBatch(scene){
  const capacity=1500, parts=[], matrix=new THREE.Object3D()
  const basic=(color,roughness=.65)=>new THREE.MeshStandardMaterial({color,roughness})
  const paint=basic('#ffffff',.3), glass=basic('#243c4b',.22), rubber=basic('#202427'), chrome=basic('#a5adb0',.35), lamp=basic('#ede6c8'), red=basic('#af3028')
  const unit=new THREE.BoxGeometry(1,1,1), rounded=new RoundedBoxGeometry(1,1,1,2,.15), wheel=new THREE.CylinderGeometry(1,1,1,10)
  function part(geo,mat){const m=new THREE.InstancedMesh(geo,mat,capacity);m.count=0;m.frustumCulled=false;m.receiveShadow=true;scene.add(m);const p={m,n:0};parts.push(p);return p}
  const body=part(rounded,paint), cabin=part(rounded,glass), roof=part(rounded,paint), cargo=part(unit,paint), tires=part(wheel,rubber), rims=part(wheel,chrome), front=part(unit,lamp), rear=part(unit,red), windows=part(unit,glass)
  const shadow=part(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({color:'#17202a',transparent:true,opacity:.27,depthWrite:false,side:THREE.DoubleSide}))
  const colors=['#d6d9d7','#ece9dc','#456b86','#737f87','#a1aeb3','#ac5540','#d5a43d','#334b5c'].map(c=>new THREE.Color(c))
  function add(p,base,angle,x,y,z,sx,sy,sz,rx=0,rz=0,col=null){
    if(p.n>=capacity)return
    const c=Math.cos(angle),s=Math.sin(angle)
    matrix.position.set(base.x+x*c-z*s,y,base.y+x*s+z*c)
    matrix.rotation.set(rx,-angle,rz,'YXZ');matrix.scale.set(sx,sy,sz);matrix.updateMatrix()
    p.m.setMatrixAt(p.n,matrix.matrix);if(col)p.m.setColorAt(p.n,col);p.n++
  }
  return {update(vehicles){
    parts.forEach(p=>p.n=0)
    for(const v of vehicles){
      if(v.x < -280 || v.x>1050 || v.y < -280 || v.y>650)continue
      const large=v.kind==='bus'||v.kind==='truck', bike=v.kind==='bike'
      const len=bike?5:large?20:10, width=bike?1.8:large?5.4:4.4
      const hash=String(v.id).split('').reduce((a,ch)=>(a*31+ch.charCodeAt(0))>>>0,0)
      const col=v.emergency?colors[0]:colors[hash%colors.length]
      const a=v.angle
      add(shadow,v,a,1,.34,0,len*1.1,width*1.4,1,-Math.PI/2)
      add(body,v,a,0,bike?1.4:1.9,0,len,bike?1.2:2.3,width,0,0,col)
      if(large){
        add(cargo,v,a,-len*.16,4,0,len*.65,4.6,width,0,0,col)
        add(cabin,v,a,len*.32,3.3,0,len*.22,2.2,width*.9)
        add(roof,v,a,len*.32,4.5,0,len*.25,.55,width,0,0,col)
        if(v.kind==='bus')for(let k=0;k<7;k++)for(const side of [-1,1]){
          add(windows,v,a,-len*.43+k*len*.105,4.25,side*width*.501,len*.085,1.7,.04)
        }
      }else if(!bike){
        add(cabin,v,a,-.5,3.3,0,len*.49,1.65,width*.84)
        add(roof,v,a,-.7,4.15,0,len*.35,.38,width*.75,0,0,col)
        for(const side of [-1,1])add(cargo,v,a,-.7,3.55,side*width*.425,.18,.95,.07,0,0,col)
      }
      if(!bike)for(const xx of [-len*.32,len*.32])for(const zz of [-width*.49,width*.49]){
        add(tires,v,a,xx,1.18,zz,1.05,.65,1.05,Math.PI/2)
        add(rims,v,a,xx,1.18,zz*1.08,.53,.7,.53,Math.PI/2)
      }
      add(front,v,a,len*.49,2.1,-width*.32,.18,.5,.9)
      add(front,v,a,len*.49,2.1,width*.32,.18,.5,.9)
      add(rear,v,a,-len*.49,2.1,0,.18,.45,width*.8)
    }
    parts.forEach(p=>{p.m.count=p.n;p.m.instanceMatrix.needsUpdate=true;if(p.m.instanceColor)p.m.instanceColor.needsUpdate=true})
  },dispose(){parts.forEach(p=>{p.m.geometry.dispose();p.m.material.dispose()})}}
}
export default function UrbanScene({camera,buildings,centers,vehicles,nodes,time,heat,selected,onSelect}){
  const host=useRef(null), latest=useRef(null), labels=useRef([]), [failed,setFailed]=useState(false)
  latest.current={camera,vehicles,nodes,selected,onSelect,time,heat}
  useEffect(()=>{
    const el=host.current
    let renderer,world,batch,pedestrians,frame,observer
    try{
      renderer=new THREE.WebGLRenderer({antialias:true,alpha:false})
      renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6))
      renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap
      renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true
      renderer.outputColorSpace=THREE.SRGBColorSpace
      renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05
      el.prepend(renderer.domElement)
      world=createWorld(buildings,centers);batch=vehicleBatch(world.scene);pedestrians=pedestrianBatch(world.scene)
      const cam=new THREE.PerspectiveCamera(40,1,1,5000)
      function resize(){
        const w=el.clientWidth,h=el.clientHeight
        if(!w||!h)return
        renderer.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix()
      }
      observer=new ResizeObserver(resize);observer.observe(el);resize()
      const projected=new THREE.Vector3(), right=new THREE.Vector3(), up=new THREE.Vector3()
      let last=0
      function draw(now){
        frame=requestAnimationFrame(draw)
        if(now-last<30)return
        last=now
        const state=latest.current, c=state.camera, target=new THREE.Vector3(c.focus==null?390:centers[c.focus],0,185)
        const angle=.48+c.rotation*Math.PI/180, dist=850/c.zoom, elevation=.82*c.tilt
        cam.position.copy(target).add(new THREE.Vector3(Math.sin(angle)*dist*Math.cos(elevation),dist*Math.sin(elevation),Math.cos(angle)*dist*Math.cos(elevation)))
        cam.lookAt(target);cam.updateMatrixWorld()
        right.setFromMatrixColumn(cam.matrixWorld,0);up.setFromMatrixColumn(cam.matrixWorld,1)
        const scale=dist*.0015
        target.addScaledVector(right,-c.x*scale).addScaledVector(up,c.y*scale)
        cam.position.addScaledVector(right,-c.x*scale).addScaledVector(up,c.y*scale);cam.lookAt(target);cam.updateMatrixWorld()
        batch.update(state.vehicles)
        pedestrians.update(centers,state.nodes,state.time)
        world.heatSpots.forEach(({spot,i,d})=>{
          const density=state.nodes?.[i]?.density[d]||0
          spot.visible=Boolean(state.heat)
          spot.material.color.set(density>=80?'#ef4444':density>=50?'#f97316':density>=25?'#eab308':'#22c55e')
        })
        world.lights.forEach(({bulb,i,g})=>{
          const n=state.nodes?.[i], active=(g===0?(n?.phase===0||n?.phase===2):(n?.phase===1||n?.phase===3))?n?.stage:'red'
          bulb.material.color.set(active==='green'?'#35df85':active==='yellow'?'#ffc34b':'#ed5045')
        })
        centers.forEach((x,i)=>{
          projected.set(x,18,185).project(cam)
          const label=labels.current[i]
          if(label){label.style.left=((projected.x+1)*50)+'%';label.style.top=((1-projected.y)*50)+'%';label.style.visibility=projected.z>1?'hidden':'visible'}
        })
        renderer.render(world.scene,cam)
      }
      frame=requestAnimationFrame(draw)
    }catch(e){setFailed(true)}
    return ()=>{
      cancelAnimationFrame(frame);observer?.disconnect();batch?.dispose();pedestrians?.dispose();world?.dispose()
      renderer?.dispose();renderer?.domElement.remove()
    }
  },[])
  return <div ref={host} className="urban-scene" role="region" aria-label="Live perspective traffic simulation">
    {failed&&<div className="urban-error">3D rendering is unavailable on this device. Select 2D to continue.</div>}
    {centers.map((_,i)=><button key={i} ref={el=>labels.current[i]=el} data-junction="true" className={'urban-label '+(selected===i?'selected':'')} onClick={()=>onSelect(i)}>Junction 0{i+1}</button>)}
    <div className="urban-compass" aria-hidden="true">N<span>▲</span></div>
  </div>
}
