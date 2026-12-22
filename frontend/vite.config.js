import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({plugins:[react()], optimizeDeps:{exclude:['maplibre-gl']}, server:{host:'localhost', port:5173, proxy:{'/api':'http://127.0.0.1:8001','/ws':{target:'ws://127.0.0.1:8001',ws:true}}}})
