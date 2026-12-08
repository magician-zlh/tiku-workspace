import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorToast } from './components/ErrorToast';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import 'katex/dist/katex.min.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
      <ErrorToast />
    </>
  </StrictMode>,
);
