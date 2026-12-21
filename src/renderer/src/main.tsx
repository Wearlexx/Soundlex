import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { FloatingWidget } from './components/FloatingWidget'
import './index.css'

const isWidgetMode = new URLSearchParams(window.location.search).get('mode') === 'widget'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isWidgetMode ? <FloatingWidget /> : <App />}</React.StrictMode>
)
