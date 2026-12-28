import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/eb-garamond'
import '@fontsource-variable/eb-garamond/wght-italic.css'
import App from './App.tsx'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)
