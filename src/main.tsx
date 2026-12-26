import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { startAuth } from './auth/start';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import './index.css';

void startAuth(<App />).then((app) => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{app}</React.StrictMode>);
});
