import { notebookUi } from './standalone'
import { createApp } from 'vue'
import './index.css'
import App from './App.vue'

createApp(App).use(notebookUi).mount('#root')
