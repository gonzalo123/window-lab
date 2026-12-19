import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({
	plugins: [react(), tailwind()],
	server: {
		host: "127.0.0.1",
		port: 5173,
		strictPort: true,
		hmr: false,
		cors: false,
		proxy: {
			"/api/": {
				target: "http://127.0.0.1:8765",
				ws: true,
				changeOrigin: false,
			},
		},
	},
});
