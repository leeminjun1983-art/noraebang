'use client';

import type { SkinDefinition } from '@gk/themes';
import { Dialog, Icon, cn } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useSkins } from '@/state/config';
import { usePrefs } from '@/state/prefs';

/** Small preview drawn with the skin's own token values (data only — no skin-specific code). */
function SkinPreview({ skin }: { skin: SkinDefinition }) {
  const c = skin.tokens.colors;
  return (
    <span aria-hidden="true" className="flex h-16 w-full overflow-hidden border" style={{ background: c.canvas, borderColor: c.line, borderRadius: skin.tokens.radius.md }}>
      <span className="flex flex-1 flex-col justify-center gap-1.5 px-3">
        <span className="h-2 w-3/4 rounded-full" style={{ background: c.lyricActive }} />
        <span className="h-2 w-1/2 rounded-full" style={{ background: c.lyricInactive }} />
      </span>
      <span className="flex items-center gap-1.5 pe-3">
        <span className="h-7 w-7" style={{ background: c.primary, borderRadius: skin.tokens.radius.pill }} />
        <span className="h-7 w-7" style={{ background: c.accent, borderRadius: skin.tokens.radius.pill }} />
      </span>
    </span>
  );
}

export function SkinPicker({ columns = 2 }: { columns?: 1 | 2 }) {
  const t = useT();
  const { skins, activeId } = useSkins();
  const update = usePrefs((state) => state.update);
  return (
    <div role="radiogroup" aria-label={t('settings.skin')} data-testid="skin-picker" className={cn('grid gap-3', columns === 2 ? 'grid-cols-1 xs:grid-cols-2' : 'grid-cols-1')}>
      {skins.map((skin) => {
        const active = skin.id === activeId;
        return (
          <button
            key={skin.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-testid={`skin-option-${skin.id}`}
            data-autofocus={active ? '' : undefined}
            onClick={() => update({ skin: skin.id })}
            className={cn(
              'gk-focusable flex flex-col gap-2 rounded-skin-md border p-3 text-start',
              active ? 'border-primary-text bg-surface-alt' : 'border-line hover:bg-surface-alt',
            )}
          >
            <SkinPreview skin={skin} />
            <span className="flex items-center justify-between gap-2 font-semibold">
              <span>{t.raw(`settings.skin.${skin.id}`, undefined, skin.label)}</span>
              {active ? <Icon name="check" className="text-primary-text" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SkinDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} title={t('settings.skin')} closeLabel={t('common.close')} variant="sheet" testId="skin-dialog">
      <SkinPicker />
    </Dialog>
  );
}
