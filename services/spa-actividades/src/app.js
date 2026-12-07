import { createAdditionalApp } from '../../shared/additional.js';
export function createApp(options) {
  return createAdditionalApp({ ...options, service: 'spa-actividades' });
}
