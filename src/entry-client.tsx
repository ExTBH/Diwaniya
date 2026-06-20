import { render } from 'solid-js/web';
import { RouterProvider } from '@tanstack/solid-router';
import { router } from './router';
import './styles/app.css';

const root = document.getElementById('root');

if (root) {
  render(() => <RouterProvider router={router} />, root);
}
