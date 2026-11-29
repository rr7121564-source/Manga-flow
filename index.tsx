import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerSW } from 'virtual:pwa-register';

// Register standard Vite PWA Service Worker (Only fonts & core assets cached)
const updateSW = registerSW({
  onNeedRefresh() {
    if (confirm('New content available. Reload?')) {
      updateSW(true);
    }
  },
  onOfflineReady() {
    console.log('App is ready with offline fonts');
  },
});

// Purge any lingering model caches so AI models are strictly loaded on-demand
if (typeof caches !== 'undefined') {
  caches.delete('local-models-cache').catch(() => {});
  caches.delete('onnxruntime-web-cache').catch(() => {});
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);