import {defineConfig, loadEnv} from 'vite'
import react from '@vitejs/plugin-react'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

function installableApp() {
  return {
    name:'signalx-pwa',
    apply:'build',
    enforce:'post',
    generateBundle(_, bundle) {
      const files = [...new Set([
        ...Object.keys(bundle).filter(name=>/\.(m?js|css|woff2?|png|svg|webp)$/.test(name)),
        'offline.html','manifest.webmanifest','vizag-corridors.geojson','vizag-kommadi.geojson','icons/signalx-192.png',
        'icons/signalx-512.png','icons/signalx-maskable.png'
      ])]
      const template=readFileSync(new URL('./pwa-worker.js',import.meta.url),'utf8')
      const hash=createHash('sha256').update(JSON.stringify(files)).update(template)
      for(const file of files.filter(name=>!name.startsWith('assets/'))){
        hash.update(readFileSync(new URL('./public/'+file,import.meta.url)))
      }
      const version=hash.digest('hex').slice(0,12)
      const worker=template
        .replace('__STATIC_FILES__',JSON.stringify(files))
        .replace('__BUILD_VERSION__',version)
      this.emitFile({type:'asset',fileName:'sw.js',source:worker})
    }
  }
}

export default defineConfig(({mode})=>{
  const env=loadEnv(mode,process.cwd(),'')
  const backend=env.VITE_DEV_PROXY_TARGET || 'http://127.0.0.1:8001'
  return {
    plugins:[react(),installableApp()],
    optimizeDeps:{exclude:['maplibre-gl']},
    preview:{host:'0.0.0.0',port:4173,proxy:{
      '/api':backend, '/ws':{target:backend,ws:true}
    }},
    server:{host:'localhost',port:5173,proxy:{
      '/api':backend,
      '/ws':{target:backend,ws:true}
    }}
  }
})
