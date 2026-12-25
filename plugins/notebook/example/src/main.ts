import { notebookUi } from '../../src/standalone'
import '@ohdsi/atlas-ui/style.css'
import { createApp } from 'vue'
import '../index.css'
import App from './App.vue'

createApp(App).use(notebookUi).mount('#root')
