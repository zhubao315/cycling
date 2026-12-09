import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Index from './pages';
import NotFound from './pages/404';
import '@/styles/index.css';
import '@/styles/theme.css';
import '@/styles/brand-tokens.css';
import '@/styles/polish.css'; // B2: token-driven low-specificity polish layer
const routes = createBrowserRouter(
  [
    {
      path: '/',
      element: <Index />,
    },
    {
      path: '*',
      element: <NotFound />,
    },
  ],
  { basename: import.meta.env.BASE_URL }
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HelmetProvider>
      <RouterProvider router={routes} />
    </HelmetProvider>
  </React.StrictMode>
);
