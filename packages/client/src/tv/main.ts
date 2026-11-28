import { mount } from 'svelte';
import '@shared/base.css';
import { noZoom } from '@shared/noZoom';
noZoom();
import App from './App.svelte';

document.documentElement.dataset.theme = 'dark';
mount(App, { target: document.getElementById('app')! });
