import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { startAuth } from './auth/start';
import './index.css';

void startAuth(<App />).then((app) => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{app}</React.StrictMode>);
});
