import {defineConfig} from 'vite'
export default defineConfig({
  base:'/office/',
  build:{outDir:'../../dist/office',emptyOutDir:true},
  server:{proxy:{'/api':{target:'http://127.0.0.1:3000',ws:true}}},
})
