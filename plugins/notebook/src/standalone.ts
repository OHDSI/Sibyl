// The embedded editor uses the shell's Vuetify instance and styles instead.
import { createVuetify } from 'vuetify'
import { buildVuetifyOptions } from '@ohdsi/atlas-ui'

export const notebookUi = createVuetify(buildVuetifyOptions())
