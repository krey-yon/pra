// The strivon theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in strivon.settings.json and the generated strivon.settings.ts;
// change them with `astryx experimental theme editor set strivon ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {strivonSettings} from './strivon.settings';

export const strivonTheme = defineTheme({
  extends: strivonSettings,
  name: 'strivon',
});
