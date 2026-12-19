import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({define:{__GPOINT_BUILD_SHA__:JSON.stringify(process.env.GPOINT_BUILD_SHA ?? 'web-local'),__GPOINT_BUILD_TIME__:JSON.stringify(process.env.GPOINT_BUILD_TIME ?? 'local')},plugins:[react()],build:{cssCodeSplit:false,outDir:'dist-web',emptyOutDir:true,rollupOptions:{input:'src/web-entry.tsx',output:{entryFileNames:'assets/web.js',chunkFileNames:'assets/web-[name]-[hash].js',assetFileNames:asset=>asset.name?.endsWith('.css')?'assets/web.css':'assets/[name][extname]'}}}});
