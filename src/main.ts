import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import App from './App.vue'
import { initHardwarePorts } from '@/services/factories'

async function bootstrap(): Promise<void> {
  await initHardwarePorts()
  const app = createApp(App)
  app.use(createPinia())
  app.mount('#app')
}

void bootstrap()
