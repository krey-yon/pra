// The strivon theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in strivon.settings.json and the generated strivon.settings.ts;
// change them with `astryx experimental theme editor set strivon ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {strivonSettings} from './strivon.settings';

export const strivonTheme = defineTheme({
  extends: strivonSettings,
  name: 'strivon',
  tokens: {
    '--text-display-3-size': '2.125rem',
    '--text-display-3-leading': '1.2',
    '--text-display-3-weight': '600',
    '--text-heading-2-size': '1.125rem',
    '--text-heading-2-weight': '600',
    '--text-heading-3-size': '1rem',
    '--radius-container': '1rem',
    '--radius-element': '0.625rem',
    '--shadow-low': '0 var(--spacing-1) var(--spacing-4) color-mix(in srgb, var(--color-text-primary) 5%, transparent), 0 var(--border-width) var(--spacing-1) color-mix(in srgb, var(--color-text-accent) 4%, transparent)',
  },
  adaptations: {
    rules: [{
      when: { pointer: 'coarse', width: { below: 'lg' } },
      value: { tokens: { '--text-display-3-weight': '600', '--text-heading-2-weight': '600' } },
    }],
  },
  components: {
    'layout-content': { base: { backgroundColor: 'var(--color-background-body)' } },
    heading: { base: { letterSpacing: '-0.025em' } },
    card: {
      base: {
        boxShadow: 'var(--shadow-low)',
        backgroundImage: 'linear-gradient(145deg, var(--color-background-surface), color-mix(in srgb, var(--color-background-body) 68%, var(--color-background-surface)))',
      },
    },
    'table-header-cell': {
      base: {
        backgroundColor: 'transparent',
        color: 'var(--color-text-secondary)',
        fontWeight: '500',
        paddingBlock: 'var(--spacing-3)',
      },
    },
    'side-nav': { base: { backgroundColor: 'var(--color-background-body)', backgroundImage: 'linear-gradient(180deg, var(--color-background-body), var(--color-background-surface))' } },
    'layout-header': { base: { backgroundColor: 'var(--color-background-body)' } },
    'clickable-card': { base: { backgroundColor: 'var(--color-background-surface)', boxShadow: 'var(--shadow-low)' } },
    'side-nav-item': {
      base: { paddingBlock: 'var(--spacing-3)' },
      selected: {
        '@light': { backgroundColor: 'var(--color-accent-muted)', color: 'var(--color-text-accent)', backgroundImage: 'linear-gradient(110deg, color-mix(in srgb, var(--color-accent) 10%, var(--color-background-body)), color-mix(in srgb, var(--color-accent) 5%, var(--color-background-body)))' },
        fontWeight: '600',
      },
    },
    'segmented-control-item': {
      selected: {
        backgroundColor: 'var(--color-background-surface)',
        color: 'var(--color-text-primary)',
      },
    },
    button: {
      base: { fontWeight: '500' },
      'variant:secondary': {
        backgroundColor: 'var(--color-background-surface)',
        backgroundImage: 'linear-gradient(180deg, var(--color-background-surface), var(--color-background-body))',
        border: 'var(--border-width) solid var(--color-border)',
        boxShadow: '0 var(--border-width) var(--spacing-1) color-mix(in srgb, var(--color-text-primary) 6%, transparent)',
      },
    },
    'text-input': { base: { backgroundColor: 'var(--color-background-surface)' } },
  },
});
