'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { isAppError } from '@gk/shared-types';
import { Button, Dialog, ErrorBoundary, Icon, Notice, Panel, Spinner, TextField, cn } from '@gk/ui';
import { APP_VERSION, adminApi, onUnauthorized } from '@/lib/api';
import { SiteMapLink, SiteMapProvider } from '@/components/SiteMap';
import { hashSection } from '@/lib/focus';
import { WindowKeeper } from '@/components/WindowKeeper';
import { passSharing, runLog } from '@/lib/learn/run-log';
import { isWorking } from '@/lib/running';
import { onMakeRoom, takeKept, type Keeper } from '@/lib/window-renewal';
import { AdminLangProvider, useAdminLang, useTx } from '@/lib/tx';
import { GROUP_TITLES, SECTIONS, type AdminSection } from '@/sections';

type AuthState = 'checking' | 'unreachable' | 'not-configured' | 'logged-out' | 'logged-in';

function LanguageToggle() {
  const { lang, setLang } = useAdminLang();
  return (
    <Button variant="ghost" icon="globe" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} data-testid="admin-lang" aria-label={lang === 'ko' ? 'Switch to English' : '한국어로 전환'}>
      {lang === 'ko' ? 'English' : '한국어'}
    </Button>
  );
}

function LoginScreen({ state, onLoggedIn, onRetry }: { state: AuthState; onLoggedIn: () => void; onRetry: () => void }) {
  const tx = useTx();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi('/login', { method: 'POST', body: { password } });
      setPassword('');
      onLoggedIn();
    } catch (cause) {
      const code = isAppError(cause) ? cause.code : '';
      if (code === 'ADMIN_LOGIN_FAILED') setError(tx('비밀번호가 올바르지 않습니다.', 'Wrong password.'));
      else if (code === 'ADMIN_LOCKED') {
        const seconds = isAppError(cause) ? Number((cause.details as { retryAfterSec?: number } | undefined)?.retryAfterSec ?? 0) : 0;
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        setError(tx(`로그인 시도가 너무 많습니다. 약 ${minutes}분 뒤에 다시 시도하세요.`, `Too many attempts. Try again in about ${minutes} minute(s).`));
      } else if (code === 'RATE_LIMITED') setError(tx('요청이 너무 많습니다. 잠시 후 다시 시도하세요.', 'Too many requests. Please wait a moment.'));
      else if (code === 'ADMIN_NOT_CONFIGURED') onRetry();
      else if (code === 'NETWORK_ERROR') setError(tx('서버에 연결할 수 없습니다.', 'The server could not be reached.'));
      else setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold">{tx('관리자 로그인', 'Admin sign-in')}</h1>
        <LanguageToggle />
      </div>
      {state === 'checking' ? <Spinner label={tx('확인 중…', 'Checking…')} /> : null}
      {state === 'unreachable' ? (
        <Notice tone="danger" title={tx('서버에 연결할 수 없습니다', 'The server could not be reached')} testId="admin-unreachable" action={<Button onClick={onRetry}>{tx('다시 시도', 'Try again')}</Button>}>
          {tx('API 서버가 실행 중인지 확인하세요.', 'Check that the API server is running.')}
        </Notice>
      ) : null}
      {state === 'not-configured' ? (
        <Notice tone="warning" title={tx('관리자 비밀번호가 설정되지 않았습니다', 'The admin password is not configured')} testId="admin-not-configured" action={<Button onClick={onRetry}>{tx('다시 확인', 'Check again')}</Button>}>
          {tx(
            '보안을 위해 기본 계정은 없습니다. 서버 환경변수 ADMIN_PASSWORD(12자 이상) 또는 ADMIN_PASSWORD_HASH를 설정한 뒤 서버를 다시 시작하세요.',
            'For security there is no default account. Set the server environment variable ADMIN_PASSWORD (12+ characters) or ADMIN_PASSWORD_HASH, then restart the server.',
          )}
        </Notice>
      ) : null}
      {state === 'logged-out' ? (
        <Panel>
          <form onSubmit={submit} className="flex flex-col gap-4 p-4" data-testid="admin-login-form">
            <TextField
              label={tx('비밀번호', 'Password')}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={error}
              data-testid="admin-password"
              data-autofocus
              autoFocus
            />
            <Button type="submit" variant="primary" size="lg" disabled={busy || !password} data-testid="admin-login">
              {busy ? tx('로그인 중…', 'Signing in…') : tx('로그인', 'Sign in')}
            </Button>
            <p className="text-sm text-muted">{tx('5회 연속 실패하면 15분 동안 잠깁니다.', 'Five failed attempts lock sign-in for 15 minutes.')}</p>
          </form>
        </Panel>
      ) : null}
    </main>
  );
}

/** D-154: the earlier dance screen is part of 댄스모션검수 now; its address still leads there. */
const MOVED: Readonly<Record<string, string>> = { 'dance-learn': 'dance' };

function sectionFromHash(): string {
  const asked = hashSection(window.location.hash);
  const id = MOVED[asked] ?? asked;
  return SECTIONS.some((section) => section.id === id) ? id : SECTIONS[0]!.id;
}

function Dashboard({ onLogout }: { onLogout: () => void }) {
  const tx = useTx();
  const [active, setActive] = useState<string>(SECTIONS[0]!.id);
  /** D-190: where the operator wants to go while this screen works: asked first, as the work stops. */
  const [leaving, setLeaving] = useState<{ go: () => void; href: string | null } | null>(null);
  const leave = (go: () => void, href: string | null = null) => (isWorking() ? setLeaving({ go, href }) : go());
  const onLink = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : null;
    if (!isWorking() || !href?.startsWith('#/') || hashSection(href) === active) return;
    event.preventDefault();
    leave(() => {
      window.location.hash = href;
    }, href);
  };

  useEffect(() => {
    const sync = () => setActive(sectionFromHash());
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  // Another screen starts at its top, however far down the one before was.
  useEffect(() => {
    // In braces: newer browsers return a promise here, which is no clean-up function.
    window.scrollTo(0, 0);
  }, [active]);

  const section = SECTIONS.find((item) => item.id === active) ?? SECTIONS[0]!;
  const tabRow = useRef<HTMLElement>(null);
  const Section = section.component;
  // Sections with a parent are tabs on the parent's page; the side menu marks the parent.
  const menuId = section.parent ?? section.id;

  // Phones: the row of menus moves so that the open one is in sight, in the middle where it can be (D-176).
  useEffect(() => {
    const row = tabRow.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !tab) return;
    const [a, b] = [row.getBoundingClientRect(), tab.getBoundingClientRect()];
    // Only the row itself: scrollIntoView would also move the page.
    row.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2);
  }, [menuId, tx]);

  const family = SECTIONS.filter((item) => item.id === menuId || (item.parent === menuId && (!item.hidden || item === section)));
  const groups = (['service', 'content', 'operations'] as const).map((group) => ({ group, items: SECTIONS.filter((item) => item.group === group && !item.parent && item.id !== 'map') })).filter((entry) => entry.items.length > 0);

  // The same link list is rendered twice (phone tab row / desktop sidebar); only one is visible.
  const link = (item: AdminSection, place: 'tab' | 'nav') => (
    <a
      key={item.id}
      href={`#/${item.id}`}
      aria-current={item.id === menuId ? 'page' : undefined}
      data-testid={`admin-${place}-${item.id}`}
      className={cn(
        'gk-focusable flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-skin-md px-3 font-semibold',
        item.id === menuId ? 'bg-primary text-on-primary' : 'text-fg hover:bg-surface-alt',
      )}
    >
      <Icon name={item.icon} />
      {tx(item.title[0], item.title[1])}
    </a>
  );

  return (
    <SiteMapProvider active={active}>
    <div className="flex min-h-screen flex-col" onClickCapture={onLink}>
      <header className="sticky top-0 z-30 border-b border-line bg-canvas">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 lg:px-5">
          <p className="me-auto font-display text-lg font-bold" data-testid="admin-title">
            {tx('노래방 관리자', 'Noraebang Admin')} <span className="ms-1 text-sm font-normal text-muted">v{APP_VERSION}</span>
          </p>
          <a href="/" target="_top" className="gk-focusable inline-flex min-h-11 items-center gap-1.5 rounded-skin-pill px-3 font-semibold hover:bg-surface-alt">
            <Icon name="external" />
            {tx('서비스 열기', 'Open the app')}
          </a>
          <LanguageToggle />
          <Button icon="lock" onClick={() => leave(onLogout)} data-testid="admin-logout">
            {tx('로그아웃', 'Sign out')}
          </Button>
        </div>
        {/* Phones / tablets: one scrolling row of sections. */}
        <nav ref={tabRow} aria-label={tx('관리 메뉴', 'Admin menu')} className="no-scrollbar flex gap-1 overflow-x-auto border-t border-line px-3 py-2 lg:hidden">
          {/* The map first. */}
          {SECTIONS.filter((item) => !item.parent).sort((a, b) => Number(b.id === 'map') - Number(a.id === 'map')).map((item) => link(item, 'tab'))}
        </nav>
      </header>
      <div className="flex flex-1">
        <nav aria-label={tx('관리 메뉴', 'Admin menu')} className="hidden w-64 shrink-0 flex-col gap-4 border-e border-line p-3 lg:flex">
          <div className="sticky top-16 z-10 -mx-1 bg-canvas p-1">
            <SiteMapLink current={section.id === 'map'} />
          </div>
          {groups.map(({ group, items }) => (
            <div key={group} className="flex flex-col gap-1">
              <p className="px-3 text-xs font-bold uppercase tracking-wide text-muted">{tx(GROUP_TITLES[group][0], GROUP_TITLES[group][1])}</p>
              {items.map((item) => link(item, 'nav'))}
            </div>
          ))}
        </nav>
        <main className="min-w-0 flex-1 p-3 lg:p-6" data-testid={`admin-section-${section.id}`}>
          {family.length > 1 ? (
            <nav aria-label={tx('이 메뉴의 화면', 'Screens of this menu')} className="mb-4 flex flex-wrap gap-2" data-testid="admin-sub">
              {family.map((item) => {
                const label = item.tab ?? item.title;
                return (
                  <a
                    key={item.id}
                    href={`#/${item.id}`}
                    aria-current={item.id === section.id ? 'page' : undefined}
                    data-testid={`admin-sub-${item.id}`}
                    className={cn(
                      'gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill border px-4 text-sm font-semibold',
                      item.id === section.id ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-fg hover:bg-surface-alt',
                    )}
                  >
                    {tx(label[0], label[1])}
                  </a>
                );
              })}
            </nav>
          ) : null}
          <ErrorBoundary
            key={section.id}
            fallback={(error, reset) => (
              <Notice tone="danger" title={tx('이 화면을 표시하는 중 문제가 발생했습니다', 'This screen ran into a problem')} action={<Button onClick={reset}>{tx('다시 시도', 'Try again')}</Button>}>
                {error.message}
              </Notice>
            )}
          >
            <Section sectionId={section.id} />
          </ErrorBoundary>
        </main>
      </div>
    </div>
    <Dialog
      open={leaving !== null}
      onClose={() => setLeaving(null)}
      title={tx('지금 작업이 멈춥니다', 'The work will stop')}
      closeLabel={tx('닫기', 'Close')}
      size="sm"
      testId="leave-work"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              leaving?.go();
              setLeaving(null);
            }}
            data-testid="leave-go"
          >
            {tx('멈추고 이동', 'Stop and go')}
          </Button>
          {leaving?.href ? (
            <Button
              variant="secondary"
              onClick={() => {
                // A window of its own, not a tab: behind another tab the player would stand still.
                window.open(leaving.href!, '_blank', 'popup,width=1000,height=800');
                setLeaving(null);
              }}
              data-testid="leave-window"
            >
              {tx('새 창으로 보기', 'Open in a new window')}
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => setLeaving(null)} data-testid="leave-stay">
            {tx('계속 작업하기', 'Keep working')}
          </Button>
        </>
      }
    >
      <p>{tx('이 화면은 열려 있는 동안만 작업합니다. 다른 메뉴로 가면 하던 작업이 멈춥니다. 지금까지 끝난 곡은 저장되어 있습니다. "새 창으로 보기"를 누르면 작업은 이어집니다. 새 창이 이 창의 영상을 가리지 않게 옆에 두세요.', 'This screen works only while it is open. Going to another one stops the work. Songs finished so far are stored. In a new window you can look while the work goes on: keep it beside the video of this one, not over it.')}</p>
    </Dialog>
    </SiteMapProvider>
  );
}

function Gate() {
  const [auth, setAuth] = useState<AuthState>('checking');

  const check = useCallback(async () => {
    setAuth('checking');
    try {
      const session = await adminApi<{ configured: boolean; authenticated: boolean }>('/session');
      setAuth(!session.configured ? 'not-configured' : session.authenticated ? 'logged-in' : 'logged-out');
    } catch {
      setAuth('unreachable');
    }
  }, []);

  useEffect(() => {
    void check();
    return onUnauthorized(() => setAuth('logged-out'));
  }, [check]);

  const logout = async () => {
    try {
      await adminApi('/logout', { method: 'POST', body: {} });
    } finally {
      setAuth('logged-out');
    }
  };

  if (auth === 'logged-in') return <Dashboard onLogout={() => void logout()} />;
  return <LoginScreen state={auth} onLoggedIn={() => setAuth('logged-in')} onRetry={() => void check()} />;
}

export function AdminApp() {
  /** D-219: a newer version of the program works in a frame, and this page only keeps the shared tab. */
  const [keeper, setKeeper] = useState<Keeper | null>(null);
  useEffect(() => {
    onMakeRoom(setKeeper);
    // This page is in the frame: the work goes on here.
    const kept = takeKept();
    if (kept) {
      runLog.goOn(kept.ends);
      passSharing(kept.stream, kept.to);
    }
    return () => onMakeRoom(null);
  }, []);
  if (keeper) return <WindowKeeper keeper={keeper} />;
  return (
    <AdminLangProvider>
      <Gate />
    </AdminLangProvider>
  );
}
