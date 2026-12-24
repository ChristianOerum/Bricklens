import '@fontsource-variable/rubik';
import './ui/style.css';
import { App } from './ui/app.ts';

const app = new App();
app.start();
if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
