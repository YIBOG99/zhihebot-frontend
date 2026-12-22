import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

/**
 * Standalone React + Vite build configuration.
 * Keep the development server port stable and build production assets to dist/.
 */
export default defineConfig({
  plugins: [
    tailwindcss(),
    TanStackRouterVite({
      autoCodeSplitting: true,
      // Avoid a second wave of small requests before the storefront can verify access.
      codeSplittingOptions: {
        splitBehavior: ({ routeId }) => routeId === '/_layout' || routeId === '/_layout/' ? [] : undefined,
      },
    }),
    viteReact(),
    tsConfigPaths(),
    {
      name: "store-route-preload",
      apply: "build",
      transformIndexHtml(_html, { bundle }) {
        // Direct visits can download just their route during app startup.
        // In-app navigation continues to use the router's lazy imports.
        const routes: Record<string, string[]> = {};
        for (const file of Object.values(bundle ?? {})) {
          if (file.type !== "chunk") continue;
          const match = /^assets\/_layout\.(product\._id|category\._slug|orders\.lookup)-[\w-]+\.js$/.exec(file.fileName);
          if (!match) continue;
          routes[match[1].split(".")[0]] = [file.fileName, ...file.imports.filter(
            name => !/^assets\/(index|framework|supabase)-/.test(name)
          )];
        }
        if (!Object.keys(routes).length) return;
        return [{
          tag: "script",
          injectTo: "head",
          children: `(function(){var key=location.pathname.split("/")[1],routes=${JSON.stringify(routes)};
if(Object.prototype.hasOwnProperty.call(routes,key))routes[key].forEach(function(file){
var link=document.createElement("link");link.rel="modulepreload";link.crossOrigin="";link.href="/"+file;document.head.appendChild(link)
})})()`,
        }];
      },
    },
  ],
  server: {
    host: "0.0.0.0",
    port: 3015,
    strictPort: true,
    allowedHosts: true,
    hmr: false,
  },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Keep stable libraries reusable across storefront releases.
        manualChunks(id) {
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
          if (/\/node_modules\/(react|react-dom|scheduler|@tanstack)\//.test(id)) return 'framework';
        },
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
