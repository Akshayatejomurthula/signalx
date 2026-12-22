import * as THREE from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {MercatorCoordinate} from 'maplibre-gl'

const origin=MercatorCoordinate.fromLngLat([83.35582,17.8249],0)
const unit=origin.meterInMercatorCoordinateUnits()

export function TrafficModels(){
  const scene=new THREE.Scene(), camera=new THREE.Camera()
  const materials=new Map(), boxes=new Map(), templates=new Map(), pool=[]
  const city=new THREE.Group()
  scene.add(city)
  let renderer, map, features=[], previous=new Map(), targets=new Map(), lastTime
  scene.add(new THREE.AmbientLight(0xffffff,1.7))
  const sun=new THREE.DirectionalLight(0xfff4db,2.2)
  sun.position.set(-30,70,25);scene.add(sun)
  function material(color){
    if(!materials.has(color))materials.set(color,new THREE.MeshStandardMaterial({color,roughness:.75}))
    return materials.get(color)
  }
  function box(parent,color,x,y,z,w,h,l){
    const key=[w,h,l].join(',')
    if(!boxes.has(key))boxes.set(key,new THREE.BoxGeometry(w,h,l))
    const mesh=new THREE.Mesh(boxes.get(key),material(color))
    mesh.position.set(x,y,z);parent.add(mesh)
    return mesh
  }
  function rounded(parent,color,x,y,z,w,h,l,r=.15){
    const key='round:'+ [w,h,l,r].join(',')
    if(!boxes.has(key))boxes.set(key,new RoundedBoxGeometry(w,h,l,2,r))
    const mesh=new THREE.Mesh(boxes.get(key),material(color))
    mesh.position.set(x,y,z);parent.add(mesh)
    return mesh
  }
  const wheelGeometry=new THREE.CylinderGeometry(.32,.32,.2,10)
  function model(kind,id=0){
    const variant=kind==='car'?Math.abs(Number(id)||0)%6:0, key=kind+':'+variant
    if(templates.has(key))return templates.get(key).clone()
    const g=new THREE.Group()
    if(kind==='pedestrian'){
      const skin=0xb98966
      box(g,0x537ca1,0,1.12,0,.42,.57,.24)
      const head=new THREE.Mesh(new THREE.SphereGeometry(.17,8,6),material(skin))
      head.position.y=1.57;g.add(head)
      for(const side of [-1,1]){
        const leg=new THREE.Group();leg.name='leg'+side;leg.position.set(side*.11,.78,0)
        box(leg,0x39465b,0,-.38,0,.16,.76,.18);g.add(leg)
        const arm=new THREE.Group();arm.name='arm'+side;arm.position.set(side*.29,1.27,0)
        box(arm,skin,0,-.25,0,.13,.5,.15);g.add(arm)
      }
    }else if(kind.startsWith('signal-')){
      box(g,0x59636b,0,1.6,0,.13,3.2,.13)
      box(g,0x1f2932,0,3.1,0,.56,1.1,.42)
      const colors={red:0xf04444,yellow:0xfac644,green:0x25d482}
      for(const [i,c] of ['red','yellow','green'].entries()){
        box(g,c===kind.slice(7)?colors[c]:0x39414a,0,3.43-i*.33,.24,.32,.25,.1)
      }
    }else{
      const long=kind==='bus'||kind==='truck', bike=kind==='bike', rickshaw=kind==='rickshaw', van=kind==='van'
      const w=bike ? .55 : rickshaw ? 1.25 : long ? 2.35 : 1.75
      const l=bike?1.9:rickshaw?2.5:van?4.8:kind==='bus'?9:kind==='truck'?6:4
      const carPaint=[0xe4e6e5,0x467caa,0x9ba6af,0xc66a3a,0x45515d,0x70a6a0]
      const color=kind==='car'?carPaint[variant]:({bus:0xe3aa3d,truck:0x9caab3,van:0xe3e7e8,bike:0x407c99,rickshaw:0xe1b52d,ambulance:0xf0f1f2,fire:0xc63430,police:0x334b70}[kind]||0xc8d5df)
      box(g,0x293038,0,.16,0,w*1.12,.025,l*1.05)
      rounded(g,color,0,.65,0,w,.65,l,bike?.08:.19)
      if(!bike){
        const roof=long||van?1.65:rickshaw?1.35:1.12
        rounded(g,kind==='rickshaw'?0x37674d:color,0,roof,kind==='truck'?l*.18:0,w*.94,.55,l*((long||van) ? .86 : .52),.14)
        const wind=box(g,0x38586a,0,roof+.03,-l*(long ? .43 : .26),w*.8,.35,.06)
        if(!long)wind.rotation.x=-.35
        if(!long)for(const side of [-1,1])
          box(g,0x456779,side*w*.475,roof+.03,0,.045,.32,l*.4)
        if(kind==='bus')for(let z=-l*.35;z<l*.35;z+=1.1){
          box(g,0x527787,-w*.475,roof,z,.04,.42,.8)
          box(g,0x527787,w*.475,roof,z,.04,.42,.8)
        }
        if(kind==='car'){
          const glass=box(g,0x294958,0,roof+.12,-l*.245,w*.79,.34,.1)
          glass.rotation.x=-.48
          for(const side of [-1,1]){
            rounded(g,color,side*w*.55,.91,-l*.18,.23,.14,.3,.06)
            box(g,0xd75c48,side*w*.31,.69,l/2,w*.22,.17,.06)
            box(g,0xc4d0d5,side*w*.48,.86,l*.12,.05,.06,.27)
          }
        }
        if(kind==='ambulance'){
          box(g,0xd94848,0,1.97,0,.22,.04,.85)
          box(g,0xd94848,0,1.97,0,.85,.04,.22)
        }
        if(kind==='fire'||kind==='police'){
          box(g,0xe44747,-.28,roof+.34,0,.28,.18,.35)
          box(g,0x3479ea,.28,roof+.34,0,.28,.18,.35)
        }
      }else{
        box(g,0x37465b,0,1.02,.1,.42,.55,.32)
        const helmet=new THREE.Mesh(new THREE.SphereGeometry(.19,8,6),material(0xd7dce0))
        helmet.position.set(0,1.43,-.05);g.add(helmet)
      }
      for(const x of bike?[0]:[-w*.48,w*.48])for(const z of [-l*.31,l*.31]){
        const wheel=new THREE.Mesh(wheelGeometry,material(0x26303a))
        wheel.position.set(x,.35,z);wheel.rotation.z=Math.PI/2;g.add(wheel)
      }
      box(g,0xffe6a8,0,.67,-l/2,w*.75,.16,.06)
    }
    templates.set(key,g)
    return g.clone()
  }
  return {
    id:'smartflow-models',type:'custom',renderingMode:'3d',
    setBuildings(data){
      city.clear()
      const windows=[], trim=[], trunks=[], foliage=[], lamps=[]
      const palette=[0xc3b6a2,0xb5b8b3,0xc8bca9,0xadbac1,0xc4ac9b]
      const local=p=>{
        const m=MercatorCoordinate.fromLngLat(p,0)
        return [(m.x-origin.x)/unit,(m.y-origin.y)/unit]
      }
      function matrixAt(x,y,z,angle,w,h,l){
        const o=new THREE.Object3D()
        o.position.set(x,y,z);o.rotation.y=angle;o.scale.set(w,h,l);o.updateMatrix()
        return o.matrix.clone()
      }
      let index=0
      for(const f of data.features){
        if(!f.properties.building||f.geometry.type!=='Polygon')continue
        const ring=f.geometry.coordinates[0].map(local)
        if(ring.length<4)continue
        const height=Math.max(3,Math.min(45,Number.parseFloat(f.properties.height)||
          (Number.parseFloat(f.properties['building:levels'])||2+(index%3))*3.1))
        const shape=new THREE.Shape()
        ring.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z))
        const geometry=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false,steps:1})
        geometry.rotateX(-Math.PI/2)
        const body=new THREE.Mesh(geometry,material(palette[index%palette.length]))
        city.add(body)
        const shadowGeo=new THREE.ShapeGeometry(shape)
        shadowGeo.rotateX(-Math.PI/2)
        const shadow=new THREE.Mesh(shadowGeo,new THREE.MeshBasicMaterial({color:0x27333b,transparent:true,opacity:.24,depthWrite:false}))
        shadow.position.set(-height*.24,.08,height*.14);city.add(shadow)
        const area=ring.slice(1).reduce((s,p,i)=>s+ring[i][0]*p[1]-p[0]*ring[i][1],0)
        for(let i=1;i<ring.length;i++){
          const [ax,az]=ring[i-1], [bx,bz]=ring[i], dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
          if(len<2)continue
          const angle=-Math.atan2(dz,dx), sign=area>0?1:-1
          const nx=sign*dz/len,nz=-sign*dx/len
          trim.push(matrixAt((ax+bx)/2,height+.18,(az+bz)/2,angle,len,.36,.25))
          const count=Math.floor(len/2.5)
          for(let floor=0;floor<Math.floor(height/3.1);floor++){
            for(let k=0;k<count;k++){
              const t=(k+.5)/count, x=ax+dx*t+nx*.06,z=az+dz*t+nz*.06
              windows.push(matrixAt(x,1.7+floor*3.1,z,angle,1.25,1.35,.13))
              if(floor>0&&index%3===0)trim.push(matrixAt(x+nx*.25,1+floor*3.1,z+nz*.25,angle,1.7,.14,.65))
            }
          }
        }
        index++
      }
      // Place roadside planting and lights beside mapped roads, avoiding mapped footprints.
      const footprints=data.features.filter(f=>f.properties.building&&f.geometry.type==='Polygon')
        .map(f=>f.geometry.coordinates[0].map(local))
      function inside(x,z,ring){
        let result=false
        for(let i=0,j=ring.length-1;i<ring.length;j=i++){
          const [a,b]=ring[i], [c,d]=ring[j]
          if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)result=!result
        }
        return result
      }
      for(const f of data.features){
        if(!['primary','secondary','tertiary','residential'].includes(f.properties.highway)||f.geometry.type!=='LineString')continue
        const path=f.geometry.coordinates.map(local)
        for(let i=1;i<path.length;i++){
          const [ax,az]=path[i-1], [bx,bz]=path[i], dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
          if(len<14)continue
          for(let t=8;t<len-4&&trunks.length<110;t+=22){
            const side=(Math.floor(t/22)%2?1:-1), offset=f.properties.highway==='primary'?11:7
            const x=ax+dx*t/len-side*dz/len*offset,z=az+dz*t/len+side*dx/len*offset
            if(footprints.some(r=>inside(x,z,r)))continue
            trunks.push(matrixAt(x,1.1,z,0,.26,2.2,.26))
            foliage.push(matrixAt(x,3.1,z,0,1.7,2.2,1.7))
            const lx=x+dx/len*4,lz=z+dz/len*4
            if(!footprints.some(r=>inside(lx,lz,r)))lamps.push(matrixAt(lx,2.4,lz,0,.12,4.8,.12))
          }
        }
      }
      function instances(matrices,color,geometry=new THREE.BoxGeometry(1,1,1)){
        if(!matrices.length)return
        const mesh=new THREE.InstancedMesh(geometry,material(color),matrices.length)
        matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));city.add(mesh)
      }
      instances(windows,0x456777);instances(trim,0xc9c2b6)
      instances(trunks,0x75634d);instances(foliage,0x527c46,new THREE.IcosahedronGeometry(1,1))
      instances(lamps,0x69747a)
    },
    onAdd(m,gl){
      map=m
      renderer=new THREE.WebGLRenderer({canvas:m.getCanvas(),context:gl,antialias:true})
      renderer.autoClear=false
    },
    update(data,time,fraction){
      const items=data.features.filter(f=>['vehicle','pedestrian','signal'].includes(f.properties.type))
      if(time!==lastTime){previous=targets;targets=new Map();lastTime=time}
      features=items.map(f=>{
        const p=f.properties
        if(!p.queued||p.id===undefined)return f
        const target=f.geometry.coordinates
        targets.set(p.id,target)
        const start=previous.get(p.id)
        if(!start)return f
        const t=Math.max(0,Math.min(1,fraction))
        return {...f,geometry:{...f.geometry,coordinates:[start[0]+(target[0]-start[0])*t,start[1]+(target[1]-start[1])*t]}}
      })
    },
    render(gl,args){
      if(!renderer||map.getZoom()<16.5)return
      city.visible=map.getZoom()>=17.5
      while(pool.length<features.length){const slot=new THREE.Group();pool.push(slot);scene.add(slot)}
      pool.forEach((slot,i)=>{
        const f=features[i]
        slot.visible=Boolean(f)
        if(!f)return
        const p=f.properties
        const kind=p.type==='signal'?'signal-'+(p.color==='#22c55e'?'green':p.color==='#facc15'?'yellow':'red'):
          p.type==='pedestrian'?'pedestrian':p.emergency?(p.kind||'ambulance'):p.kind||'car'
        const modelKey=kind+':'+(kind==='car'?Math.abs(Number(p.id)||0)%6:0)
        if(slot.userData.kind!==modelKey){slot.clear();slot.add(model(kind,p.id));slot.userData.kind=modelKey}
        const merc=MercatorCoordinate.fromLngLat(f.geometry.coordinates,0)
        slot.position.set((merc.x-origin.x)/unit,0,(merc.y-origin.y)/unit)
        slot.rotation.y=-(Number(p.angle)||0)*Math.PI/180
        if(kind==='pedestrian'){
          const stride=Math.sin((Number(p.step)||0)*Math.PI*2)*.45
          for(const side of [-1,1]){
            const leg=slot.children[0].getObjectByName('leg'+side)
            const arm=slot.children[0].getObjectByName('arm'+side)
            if(leg)leg.rotation.x=side*stride
            if(arm)arm.rotation.x=-side*stride
          }
        }
      })
      const local=new THREE.Matrix4().set(unit,0,0,origin.x, 0,0,unit,origin.y, 0,unit,0,0, 0,0,0,1)
      camera.projectionMatrix.fromArray(args.defaultProjectionData.mainMatrix).multiply(local)
      renderer.resetState();renderer.render(scene,camera)
    },
    onRemove(){
      renderer?.dispose()
      boxes.forEach(g=>g.dispose());materials.forEach(m=>m.dispose())
      scene.clear()
    }
  }
}
