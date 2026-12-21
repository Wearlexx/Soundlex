import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { AmbientScreensaver } from './components/AmbientScreensaver'
import { FloatingWidget } from './components/FloatingWidget'
import './index.css'

const mode = new URLSearchParams(window.location.search).get('mode')

const RootView =
  mode === 'widget' ? FloatingWidget : mode === 'screensaver' ? AmbientScreensaver : App

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootView />
  </React.StrictMode>
)
