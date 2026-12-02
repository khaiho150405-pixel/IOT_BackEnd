import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './app/App';
import { ServicesProvider, createServices } from './api/services';
import { registerPwa } from './pwa';
import { ToastProvider } from './ui';

const services = createServices();
registerPwa();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ServicesProvider services={services}>
      <ToastProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <App />
        </BrowserRouter>
      </ToastProvider>
    </ServicesProvider>
  </StrictMode>,
);
