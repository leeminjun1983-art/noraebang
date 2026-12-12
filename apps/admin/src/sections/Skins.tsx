'use client';

import { SKINS, SKIN_COLOR_KEYS, checkContrast, applyColorOverrides, type SkinColors } from '@gk/themes';
import { Badge, Notice, Switch } from '@gk/ui';
import { ColorInput, SelectInput } from '@/components/fields';
import { SectionHeader } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { useAdminLang, useTx } from '@/lib/tx';

const SKIN_DESCRIPTIONS_KO: Record<string, string> = {
  'premium-dark': '차콜·블랙 바탕에 절제된 보라·파랑 강조색. 기본 스킨입니다.',
  'neon-club': '어두운 바탕에 네온 블루·핑크·퍼플 강조색.',
  'minimal-light': '밝은 방에서 쓰기 좋은 깔끔한 밝은 테마.',
  'luxury-gold': '블랙과 골드, 세리프 제목 글꼴.',
};

const COLOR_LABELS: Record<keyof SkinColors, [string, string]> = {
  canvas: ['페이지 배경', 'Page background'],
  surface: ['패널 배경', 'Panel background'],
  surfaceAlt: ['입력창·강조 패널', 'Inputs / raised panels'],
  line: ['테두리', 'Borders'],
  fg: ['기본 글자', 'Text'],
  muted: ['보조 글자', 'Secondary text'],
  primary: ['주요 버튼', 'Primary button'],
  onPrimary: ['주요 버튼 글자', 'Text on primary'],
  primaryText: ['강조 글자', 'Accent text'],
  accent: ['보조 강조색', 'Secondary accent'],
  onAccent: ['보조 강조색 위 글자', 'Text on accent'],
  danger: ['위험·삭제', 'Danger'],
  onDanger: ['위험 버튼 글자', 'Text on danger'],
  success: ['성공', 'Success'],
  warning: ['경고', 'Warning'],
  focus: ['포커스 표시', 'Focus ring'],
  lyricActive: ['현재 가사', 'Current lyric line'],
  lyricInactive: ['다른 가사', 'Other lyric lines'],
};

/** §13 + §17 스킨 관리: 사용 가능한 스킨, 기본 스킨, 색상 조정(대비 자동 검사). */
export function SkinsSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  return (
    <div>
      <SectionHeader
        title={tx('디자인 스킨', 'Design skins')}
        description={tx(
          '스킨은 색상·글꼴·간격 값만 바꾸며 기능 코드는 건드리지 않습니다. 글자가 읽히지 않는 색 조합은 저장이 거부됩니다.',
          'A skin only changes colors, fonts and spacing values — never feature code. Color combinations that make text unreadable are rejected.',
        )}
      />
      <SettingCard settingKey="themes.config">
        {({ draft, patch }) => (
          <div className="flex flex-col gap-5">
            <SelectInput
              label={tx('기본 스킨', 'Default skin')}
              hint={tx('스킨을 직접 고르지 않은 사용자에게 적용됩니다.', 'Applied to users who have not picked a skin themselves.')}
              value={draft.defaultSkin}
              testId="skins-default"
              onChange={(value) => patch({ defaultSkin: value })}
              options={SKINS.filter((skin) => draft.enabled.includes(skin.id)).map((skin) => ({ value: skin.id, label: skin.label }))}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              {SKINS.map((skin) => {
                const enabled = draft.enabled.includes(skin.id);
                const overrides = draft.overrides[skin.id] ?? {};
                const effective = applyColorOverrides(skin, overrides);
                const problems = checkContrast(effective.tokens.colors);
                const setOverride = (key: keyof SkinColors, value: string | undefined) => {
                  const next = { ...overrides };
                  if (value === undefined) delete next[key];
                  else next[key] = value;
                  const all = { ...draft.overrides };
                  if (Object.keys(next).length === 0) delete all[skin.id];
                  else all[skin.id] = next;
                  patch({ overrides: all });
                };
                return (
                  <section key={skin.id} className="flex flex-col gap-3 rounded-skin-md border border-line p-3" data-testid={`skin-admin-${skin.id}`}>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-lg font-bold">{skin.label}</h3>
                      <Badge tone={skin.kind === 'base' ? 'primary' : 'neutral'}>{skin.kind === 'base' ? tx('기본 제공', 'Base') : tx('확장', 'Extended')}</Badge>
                    </div>
                    <p className="text-sm text-muted">{lang === 'ko' ? (SKIN_DESCRIPTIONS_KO[skin.id] ?? skin.description) : skin.description}</p>
                    <Switch
                      label={tx('사용자에게 제공', 'Offer to users')}
                      checked={enabled}
                      testId={`skin-enabled-${skin.id}`}
                      disabled={enabled && draft.enabled.length === 1}
                      onChange={(checked) => {
                        const next = checked ? [...draft.enabled, skin.id] : draft.enabled.filter((id) => id !== skin.id);
                        // Keep the built-in order and never leave the default pointing at a disabled skin.
                        const ordered = SKINS.map((s) => s.id).filter((id) => next.includes(id));
                        patch({ enabled: ordered, defaultSkin: ordered.includes(draft.defaultSkin) ? draft.defaultSkin : (ordered[0] ?? draft.defaultSkin) });
                      }}
                    />
                    <details className="rounded-skin-md border border-line">
                      <summary className="gk-focusable cursor-pointer rounded-skin-md px-3 py-2 font-semibold">
                        {tx('색상 조정', 'Adjust colors')} {Object.keys(overrides).length > 0 ? `(${Object.keys(overrides).length})` : ''}
                      </summary>
                      <div className="flex flex-col gap-2 p-3">
                        {SKIN_COLOR_KEYS.map((key) => (
                          <ColorInput key={key} label={tx(COLOR_LABELS[key][0], COLOR_LABELS[key][1])} value={overrides[key]} fallback={skin.tokens.colors[key]} onChange={(value) => setOverride(key, value)} testId={`skin-color-${skin.id}-${key}`} />
                        ))}
                      </div>
                    </details>
                    {problems.length > 0 ? (
                      <Notice tone="danger" title={tx('대비 부족 — 이대로는 저장되지 않습니다', 'Low contrast — this cannot be saved')} testId={`skin-contrast-${skin.id}`}>
                        <ul className="list-disc ps-5">
                          {problems.map((issue) => (
                            <li key={`${issue.fg}-${issue.bg}`}>
                              {issue.fg} / {issue.bg}: {issue.ratio}:1 ({tx('필요', 'needs')} {issue.min}:1)
                            </li>
                          ))}
                        </ul>
                      </Notice>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </SettingCard>
    </div>
  );
}
