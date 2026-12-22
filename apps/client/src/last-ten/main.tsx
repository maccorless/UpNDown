import React from 'react';
import ReactDOM from 'react-dom/client';
import { LastTen } from './LastTen.js';
import { webHost } from './web-host.js';
import './page.css';

const embedded = location.pathname.startsWith('/last-ten/embed');
const host = webHost(embedded ? 'embed' : 'site');
const root = document.getElementById('root')!;
if (embedded) {
  document.documentElement.classList.add('lt-embedded');
  // embed.js, on the page around this one, sets the frame's height from this.
  new ResizeObserver(() => window.parent.postMessage({ type: 'last-ten:height', height: Math.ceil(root.scrollHeight) }, '*')).observe(root);
}
ReactDOM.createRoot(root).render(<React.StrictMode><LastTen host={host} /></React.StrictMode>);
