import vue from '@vitejs/plugin-vue';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  test: {environment: 'jsdom'},
  server: {host: '127.0.0.1'},
});
