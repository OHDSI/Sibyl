import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi';
import '@mdi/font/css/materialdesignicons.css';
import 'vuetify/styles';
import '@ohdsi/atlas-ui/tokens.css';
import { buildVuetifyOptions } from '@ohdsi/atlas-ui';

export const vuetify = createVuetify({
  icons: { defaultSet: 'mdi', aliases, sets: { mdi } },
  ...buildVuetifyOptions(),
});
