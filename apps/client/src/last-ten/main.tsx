import React from 'react';
import ReactDOM from 'react-dom/client';
import { LastTen } from './LastTen.js';
import { VersionTag } from '../VersionTag.js';
import { webHost } from './web-host.js';
import './page.css';

const embedded = /^\/(?:daily|last-ten)\/embed/.test(location.pathname);
const host = webHost(embedded ? 'embed' : 'site');
const root = document.getElementById('root')!;
if (embedded) {
  document.documentElement.classList.add('lt-embedded');
  // embed.js, on the page around this one, sets the frame's height from this.
  new ResizeObserver(() => window.parent.postMessage({ type: 'last-ten:height', height: Math.ceil(root.scrollHeight) }, '*')).observe(root);
}
ReactDOM.createRoot(root).render(<React.StrictMode>{embedded ? null : <VersionTag />}<LastTen host={host} /></React.StrictMode>);
