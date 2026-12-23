import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App.js';
import { VersionTag } from './VersionTag.js';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <VersionTag />
    <App />
  </React.StrictMode>
);
