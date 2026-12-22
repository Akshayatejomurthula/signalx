import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import assert from 'node:assert/strict'

const server=await createServer({server:{middlewareMode:true},appType:'custom'})
try {
  const {default:CityScene}=await server.ssrLoadModule('/src/CityScene.jsx')
  let state
  for(let attempt=0;attempt<12;attempt++){
    const response=await fetch('http://127.0.0.1:8000/api/state')
    assert.equal(response.status,200)
    state=await response.json()
    if(state.smart.transit.length||state.smart.nodes.some(n=>n.crossing.length))break
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  const props={nodes:state.smart.nodes,transit:state.smart.transit,time:state.time,heat:true,selected:0,onSelect:()=>{}}
  const first=renderToStaticMarkup(React.createElement(CityScene,{...props,fraction:.1}))
  const second=renderToStaticMarkup(React.createElement(CityScene,{...props,fraction:.9}))
  const vehicles=(first.match(/data-vehicle-kind=/g)||[]).length
  const moving=state.smart.transit.length+state.smart.nodes.reduce((n,j)=>n+j.crossing.length,0)
  assert(vehicles>0,'Expected rendered vehicles from the live simulation')
  assert(moving>0,'Expected vehicles crossing or travelling between junctions')
  assert.notEqual(first,second,'Expected animated scene positions')
  console.log(`Rendered ${vehicles} vehicles; ${moving} crossing or travelling at T+${state.time}s.`)
} finally {await server.close()}
